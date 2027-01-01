#!/usr/bin/env bash
# WS-4 — HTTPS for a school's own domain on VM2 (nginx + Let's Encrypt, HTTP-01 webroot).
#
#   sudo ogc-add-domain [--email you@school.vn] [--staging] [--dry-run] <host> [<host> …]
#   sudo ogc-add-domain --remove <host>
#
# Run it after the school has (1) proved the domain on the Website › Settings page (TXT record) and
# (2) pointed the domain to this server (A record, or CNAME for www). Then make the domain primary
# on the same page. Give all the school's names in one run (sna.edu.vn www.sna.edu.vn): one
# certificate covers them; the first name names the files.
#
# What it does, refusing at the first problem (nothing half-done stays in nginx):
#   1. checks each name: a plain domain name, verified for a school in OGC (the API answers
#      /.well-known/ogc-site for it), and pointing to this server in the DNS;
#   2. writes /etc/nginx/sites-available/ogc-site-<host>.conf for port 80 (ACME challenge + the
#      site), tests nginx, reloads;
#   3. certbot certonly --webroot (no nginx plugin: it never edits other files); renewals run from
#      certbot's own timer and reload nginx (deploy hook);
#   4. rewrites the file with the HTTPS server (port 80 → 301 to https), tests, reloads, and checks
#      https://<host>/.well-known/ogc-site through this server.
# A file that already exists is backed up to /root/nginx-ogc-site-<host>.bak-<time> first; if
# `nginx -t` fails the previous file is put back.
#
# nginx sends everything to the API as /_host/<path> with the Host header; the API serves the
# school's site for a verified name only. /v1/public/site/ (forms) and /v1/public/showcase/ (logo)
# go to the API as they are.
#
# Install once (and again after a change of this file), as the user who deploys (git reaches
# GitHub with that user's SSH settings; only writing the file needs sudo):
#   git -C /opt/ogc/src fetch -q origin main && git -C /opt/ogc/src show origin/main:ops/site/add-domain.sh | sudo tee /usr/local/sbin/ogc-add-domain >/dev/null && sudo chmod 755 /usr/local/sbin/ogc-add-domain
#
# Env (tests, other layouts): OGC_NGINX (/etc/nginx), OGC_LE (/etc/letsencrypt), OGC_ACME_ROOT
# (/var/www/ogc-acme), OGC_API_UPSTREAM (read from the ogc-platform site), OGC_SITE_IPS (this
# server's public addresses, comma-separated; default: from the GCP metadata server),
# OGC_SKIP_LIVE_CHECK=1 (do not fetch https://<host> at the end).
set -euo pipefail

NGINX="${OGC_NGINX:-/etc/nginx}"
LE="${OGC_LE:-/etc/letsencrypt}"
ACME="${OGC_ACME_ROOT:-/var/www/ogc-acme}"
PLATFORM_SITE="$NGINX/sites-available/ogc-platform"

die() { echo "ogc-add-domain: $*" >&2; exit 1; }
say() { echo "== $*"; }

EMAIL="" STAGING=0 DRY=0 REMOVE=0
HOSTS=()
while (($#)); do
  case "$1" in
    --email) EMAIL="${2:-}"; shift 2 ;;
    --staging) STAGING=1; shift ;;
    --dry-run) DRY=1; shift ;;
    --remove) REMOVE=1; shift ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) HOSTS+=("$(printf '%s' "$1" | tr 'A-Z' 'a-z' | sed 's/\.$//')"); shift ;;
  esac
done
((${#HOSTS[@]})) || die "name at least one domain, e.g. sna.edu.vn www.sna.edu.vn"
((${#HOSTS[@]} <= 3)) || die "at most 3 names per school"
[[ $(id -u) -eq 0 || $DRY -eq 1 ]] || die "run with sudo"
if [[ -n "$EMAIL" && ! "$EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  die "--email does not look like an e-mail address"
fi

# a plain public domain name only: the name goes into nginx's config and certbot's arguments
HOST_RE='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$'
for h in "${HOSTS[@]}"; do
  [[ ${#h} -le 253 && "$h" =~ $HOST_RE ]] || die "'$h' is not a domain name"
  [[ ! "$h" =~ (^|\.)eduos\.vn$ ]] || die "'$h' is one of OGC's own names"
done
NAME="ogc-site-${HOSTS[0]}"
CONF="$NGINX/sites-available/$NAME.conf"
LINK="$NGINX/sites-enabled/$NAME.conf"
CERT="$LE/live/$NAME"

reload() { nginx -t -q && systemctl reload nginx; }

if ((REMOVE)); then
  ((${#HOSTS[@]} == 1)) || die "--remove takes the first name the domain was added with"
  [[ -e "$CONF" || -e "$LINK" ]] || die "no $CONF"
  if ((DRY)); then echo "would remove $LINK $CONF and certificate $NAME"; exit 0; fi
  cp "$CONF" "/root/nginx-$NAME.bak-$(date +%s)" 2>/dev/null || true
  rm -f "$LINK" "$CONF"
  reload || die "nginx -t failed after removing $NAME (the backup is in /root)"
  if [[ -d "$CERT" ]]; then certbot delete --cert-name "$NAME" --non-interactive || true; fi
  say "removed $NAME. The school's domain no longer answers here; take it off on the Website page too."
  exit 0
fi

# ── the API, as the ogc-platform site reaches it ─────────────────────────────────────────────
UP="${OGC_API_UPSTREAM:-}"
if [[ -z "$UP" ]]; then
  [[ -r "$PLATFORM_SITE" ]] || die "cannot read $PLATFORM_SITE (set OGC_API_UPSTREAM)"
  UP="$(python3 - "$PLATFORM_SITE" <<'PY'
import re, sys
s = open(sys.argv[1]).read()
m = re.search(r"location \^~ /v1/media/images \{(.*?)\n\s*\}", s, re.S) or re.search(r"location \^~ /v1/ \{(.*?)\n\s*\}", s, re.S)
p = re.search(r"proxy_pass\s+(http://[^;\s]+)\s*;", m.group(1) if m else s)
print(p.group(1) if p else "")
PY
)"
fi
UP="${UP%/}"
UP="${UP%/v1/media/images}"
[[ "$UP" =~ ^http://(127\.0\.0\.1|\[::1\]|localhost|[a-z_][a-z0-9_]*)(:[0-9]{2,5})?$ ]] ||
  die "API upstream '$UP' is not http://127.0.0.1:<port> or an upstream name (set OGC_API_UPSTREAM)"
UP_LOCAL="${UP/#http:\/\/localhost/http://127.0.0.1}"

# ── 1. the names: verified in OGC, pointing here ─────────────────────────────────────────────
if [[ -n "${OGC_SITE_IPS:-}" ]]; then
  MINE="${OGC_SITE_IPS//,/ }"
else
  MINE="$(curl -fsS --max-time 3 -H 'Metadata-Flavor: Google' \
    'http://169.254.169.254/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip' 2>/dev/null || true)"
  [[ -n "$MINE" ]] || die "cannot tell this server's public address: set OGC_SITE_IPS=<ip>"
fi
for h in "${HOSTS[@]}"; do
  if [[ "$UP_LOCAL" =~ ^http://(127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]]; then
    got="$(curl -fsS --max-time 5 -H "Host: $h" "$UP_LOCAL/_host/.well-known/ogc-site" 2>/dev/null || true)"
    [[ "$got" == "ogc-site "* ]] ||
      die "$h is not verified for a school in OGC yet: add the TXT record and press Check DNS on the Website › Settings page"
    say "$h → OGC website '${got#ogc-site }'"
  fi
  addrs="$(getent ahosts "$h" | awk '{print $1}' | sort -u | tr '\n' ' ' || true)"
  [[ -n "$addrs" ]] || die "$h has no address in the DNS yet"
  for a in $addrs; do
    ok=0
    for m in $MINE; do [[ "$a" == "$m" ]] && ok=1; done
    ((ok)) || die "$h points to $a, not to this server ($MINE): fix the A / AAAA / CNAME record first (old records too)"
  done
  say "$h points here ($addrs)"
done

SERVER_NAMES="${HOSTS[*]}"
proxy_headers='        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;'
site_locations="    # the enquiry / registration forms and the logo, as on app.ogc.eduos.vn
    location ^~ /v1/public/site/ {
        proxy_pass $UP;
$proxy_headers
    }
    location ^~ /v1/public/showcase/ {
        proxy_pass $UP;
$proxy_headers
    }
    # everything else is the school's site (the API answers for verified names only)
    location / {
        proxy_pass $UP/_host\$request_uri;
$proxy_headers
    }"
acme="    location ^~ /.well-known/acme-challenge/ {
        root $ACME;
        default_type text/plain;
    }"
head="# Managed by ogc-add-domain (ops/site/add-domain.sh) for: $SERVER_NAMES
# Do not edit by hand: run the command again (it backs this file up first)."

http_only() {
  cat <<EOF
$head
server {
    listen 80;
    listen [::]:80;
    server_name $SERVER_NAMES;
    client_max_body_size 64k;
$acme
$site_locations
}
EOF
}
with_https() {
  cat <<EOF
$head
server {
    listen 80;
    listen [::]:80;
    server_name $SERVER_NAMES;
$acme
    location / {
        return 301 https://\$host\$request_uri;
    }
}
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name $SERVER_NAMES;
    ssl_certificate $CERT/fullchain.pem;
    ssl_certificate_key $CERT/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_timeout 1d;
    ssl_session_tickets off;
    client_max_body_size 64k;
$site_locations
}
EOF
}

if ((DRY)); then
  say "upstream $UP; would write $CONF:"
  if [[ -s "$CERT/fullchain.pem" ]]; then with_https; else http_only; fi
  exit 0
fi

command -v certbot >/dev/null || die "certbot is not installed: sudo apt-get install -y certbot"
mkdir -p "$ACME"
BAK=""
if [[ -e "$CONF" ]]; then
  BAK="/root/nginx-$NAME.bak-$(date +%s)"
  cp "$CONF" "$BAK"
  say "backup $BAK"
fi
put() {
  "$1" > "$CONF.tmp"
  mv "$CONF.tmp" "$CONF"
  ln -sfn "$CONF" "$LINK"
  if ! reload; then
    if [[ -n "$BAK" ]]; then cp "$BAK" "$CONF"; else rm -f "$CONF" "$LINK"; fi
    nginx -t -q && systemctl reload nginx || true
    die "nginx -t failed; the previous state is back"
  fi
}

# ── 2–3. port 80, then the certificate ───────────────────────────────────────────────────────
if [[ ! -s "$CERT/fullchain.pem" ]]; then
  put http_only
  say "port 80 ready for $SERVER_NAMES"
fi
args=(certonly --webroot -w "$ACME" --cert-name "$NAME" --non-interactive --agree-tos
  --keep-until-expiring --expand --deploy-hook "systemctl reload nginx")
for h in "${HOSTS[@]}"; do args+=(-d "$h"); done
if [[ -n "$EMAIL" ]]; then args+=(--email "$EMAIL"); else args+=(--register-unsafely-without-email); fi
((STAGING)) && args+=(--staging)
certbot "${args[@]}" || die "certbot could not get the certificate (DNS not pointing here yet, or port 80 blocked?). Port 80 serves the site meanwhile."
[[ -s "$CERT/fullchain.pem" ]] || die "no certificate at $CERT"

# ── 4. HTTPS ─────────────────────────────────────────────────────────────────────────────────
put with_https
say "https ready for $SERVER_NAMES (certificate $NAME; renewals reload nginx)"
if [[ "${OGC_SKIP_LIVE_CHECK:-0}" != 1 ]]; then
  # `systemctl reload` returns before nginx's new workers take the new file: ask a few times
  for h in "${HOSTS[@]}"; do
    got=""
    for _ in 1 2 3 4 5 6; do
      got="$(curl -fsS --max-time 8 --resolve "$h:443:127.0.0.1" "https://$h/.well-known/ogc-site" 2>/dev/null || true)"
      [[ "$got" == "ogc-site "* ]] && break
      sleep 2
    done
    [[ "$got" == "ogc-site "* ]] && say "https://$h answers ($got)" || echo "!! https://$h did not answer as an OGC site: check 'sudo nginx -T' and the API log" >&2
  done
fi
say "next: Website › Settings › $SERVER_NAMES → Make primary"
