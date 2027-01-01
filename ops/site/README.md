# OGC Website (WS-1) — VM2 setup

The school website is rendered by the API at `/s/<school>/…` (HTML, its own CSP). nginx must send
`/s/` to the API instead of the web app.

## nginx (once)

Add a block next to the existing `location ^~ /v1/media/images` block in
`/etc/nginx/sites-available/ogc-platform`, with the same `proxy_pass` / `proxy_set_header` lines,
no `client_max_body_size` (visitors only read):

```nginx
location ^~ /s/ {
    # … same proxy_pass / proxy_set_header lines as /v1/media/images …
}
```

One line that copies that block (backup first, then `nginx -t`):

```sh
sudo cp /etc/nginx/sites-available/ogc-platform /root/nginx-ogc-platform.bak-$(date +%s) && sudo python3 -c 'import re;p="/etc/nginx/sites-available/ogc-platform";s=open(p).read();m=re.search(r"location \^~ /v1/media/images \{.*?\n\s*\}",s,re.S);assert m and "location ^~ /s/ {" not in s;b=m.group(0).replace("location ^~ /v1/media/images {","location ^~ /s/ {");b=re.sub(r"\n\s*client_max_body_size[^;]*;","",b);open(p,"w").write(s[:m.start()]+b+"\n    "+s[m.start():])' && sudo nginx -t && sudo systemctl reload nginx
```

Check: `curl -sI https://app.ogc.eduos.vn/s/<school>` answers from the API (`content-security-policy`
with `nonce-`), 404 until the site is set live on the Website page.

## WS-4 — a school's own domain (sna.edu.vn)

How a domain goes live (the school does 1, 2, 4 on Website › Settings; 3 is on VM2):

1. **Add** the domain (and `www.` if wanted). OGC shows a TXT record `_ogc.<domain>` with a token
   for the school.
2. **Prove** it: the school adds the TXT record at its DNS provider and presses *Check DNS*. Nothing
   changes for visitors yet — the old website keeps running. Many DNS panels (PA Vietnam…) add
   the domain themselves: the Name is then only the part before it (`_ogc.new` for
   new.sna.edu.vn); a full name becomes `_ogc.new.sna.edu.vn.sna.edu.vn`, and *Check DNS* says so. A domain is one school's once proved;
   another school that typed the same name cannot take it.
3. **Move**: the school points the names to VM2 (A record to the address shown on the page — VM2's
   address — and removes the old A / AAAA records; `www` may be a CNAME to `app.ogc.eduos.vn`; with
   Cloudflare, *DNS only*). Then, on VM2:

   ```sh
   sudo ogc-add-domain --email it@school.vn sna.edu.vn www.sna.edu.vn
   ```

   It refuses names that are not proved in OGC or do not point to VM2 yet, writes
   `/etc/nginx/sites-available/ogc-site-<first name>.conf` (port 80 for the ACME challenge, then
   HTTPS), gets one Let's Encrypt certificate for all the names (`certbot certonly --webroot`, the
   nginx plugin is not used, so no other file is touched), tests nginx before every reload and puts
   the previous state back if the test fails. Renewal: certbot's timer; the deploy hook reloads
   nginx. `--staging` tries Let's Encrypt's test service first; `--dry-run` prints the file;
   `--remove <first name>` takes the site and the certificate off.
4. **Make primary**: OGC checks the TXT, that every address of the name is VM2's, and that
   `https://<domain>/.well-known/ogc-site` answers as this school. Then canonical links, Open Graph,
   the sitemap and RSS use the domain, `app.ogc.eduos.vn/s/<school>/…` answers 301 to it, the other
   proved names (www) 301 to it, and the WordPress redirect table (WS-9) works on the domain.

### Once on VM2 (as the user who deploys: git uses that user's SSH settings)

```sh
sudo apt-get install -y certbot
git -C /opt/ogc/src fetch -q origin main && git -C /opt/ogc/src show origin/main:ops/site/add-domain.sh | sudo tee /usr/local/sbin/ogc-add-domain >/dev/null && sudo chmod 755 /usr/local/sbin/ogc-add-domain
```

The script reads the API address from the `/v1/media/images` block of
`/etc/nginx/sites-available/ogc-platform` and VM2's public address from the GCP metadata server
(or `OGC_SITE_IPS=<ip>`). Ports 80 and 443 must be open (they are, for app.ogc.eduos.vn). The
default server (`ops/nginx/ogc-default-deny.conf`) keeps refusing names that have no file.

API env (optional): `OGC_SITE_TARGET` (default `app.ogc.eduos.vn`: the name a CNAME points to and
whose addresses an A record must use), `OGC_SITE_IPS` (VM2's public addresses, comma-separated,
instead of looking up `OGC_SITE_TARGET`).

Check: `curl -s https://sna.edu.vn/.well-known/ogc-site` → `ogc-site <school>`;
`sudo certbot renew --dry-run`.
