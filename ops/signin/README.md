# Sign in with Microsoft 365 and with an e-mail code (SI-1, OGC-ADR-086)

For schools on Office 365 (no Google accounts) and for parents with any mailbox. Invite first, as
for Google: a person signs in only with the e-mail the school invited (Members page). Secrets go in
with hidden prompts — never paste them in chat. Back up an env file before editing it.

## 1. Microsoft 365 (owner, once for OGC)

1. https://entra.microsoft.com → **App registrations → New registration**
   - Name: `OGC Learning`
   - Supported account types: **Accounts in any organizational directory (Multitenant)** —
     not personal Microsoft accounts.
   - Redirect URI: platform **Web**, `https://app.ogc.eduos.vn/login/microsoft`
2. Copy the **Application (client) ID** (public).
3. **Certificates & secrets → New client secret** (24 months). Copy the *Value* once — it goes into
   IIOS's env only (step 3 below). Put a reminder to renew it before it expires.
4. **API permissions**: keep only Microsoft Graph `User.Read` (delegated) — OGC asks only for
   `openid profile email`.

## 2. E-mail codes: OGC's sending service (owner, once)

Resend (or Brevo). Example with Resend:
1. Sign up, **Domains → Add** `ogc.eduos.vn`, add the DNS records it shows (SPF/DKIM TXT, the MX of
   the bounce subdomain) at the DNS of `eduos.vn`, wait for "Verified".
2. **API Keys → Create** with *Sending access* only, for that domain. Copy it once.
Sender: `OGC <no-reply@ogc.eduos.vn>`.

### Or: a Google Workspace mailbox with an app password (SI-1b)

For `ogc@eduos.vn` on Google Workspace: turn on 2-Step Verification for that account, then
https://myaccount.google.com/apppasswords → name "OGC sign-in" → copy the 16 letters once.
(If the page is missing, the Workspace admin must allow app passwords / 2-Step Verification.)
The app password opens the whole mailbox: it lives only in IIOS's env; change the account's
password and it stops working (make a new one). Gmail caps a Workspace account at about 2,000
mails a day — far above sign-in codes.
```
sudo cp -a /etc/ogc/iios-mock.env /root/iios-mock.env.bak-$(date +%s); read -rsp "App password (16 letters): " AP; echo; printf 'OGC_MAIL_PROVIDER=smtp\nOGC_SMTP_PASSWORD=%s\nOGC_MAIL_FROM="OGC <ogc@eduos.vn>"\n' "$AP" | sudo tee -a /etc/ogc/iios-mock.env >/dev/null; unset AP
```
(`OGC_SMTP_HOST` defaults to smtp.gmail.com, `OGC_SMTP_PORT` to 465, `OGC_SMTP_USER` to the
address in `OGC_MAIL_FROM`.)

## 3. VM2 env (owner)

IIOS (`/etc/ogc/iios-mock.env`) — back up, then add with hidden prompts:
```
sudo cp -a /etc/ogc/iios-mock.env /root/iios-mock.env.bak-$(date +%s)
read -rp "MS client id: " ID; read -rsp "MS client secret: " SEC; echo; read -rsp "Resend API key: " MK; echo; printf 'OGC_MS_CLIENT_ID=%s\nOGC_MS_CLIENT_SECRET=%s\nOGC_MS_REDIRECT_URI=https://app.ogc.eduos.vn/login/microsoft\nOGC_MAIL_PROVIDER=resend\nOGC_MAIL_API_KEY=%s\nOGC_MAIL_FROM="OGC <no-reply@ogc.eduos.vn>"\n' "$ID" "$SEC" "$MK" | sudo tee -a /etc/ogc/iios-mock.env >/dev/null; unset SEC MK
```
API (`/etc/ogc/api.env`) — the client id (public) and the e-mail switch:
```
sudo cp -a /etc/ogc/api.env /root/api.env.bak-$(date +%s); printf 'OGC_MS_CLIENT_ID=%s\nOGC_SIGNIN_EMAIL=1\n' "$ID" | sudo tee -a /etc/ogc/api.env >/dev/null
```
Then `sudo systemctl restart ogc-iios ogc-api` and check the IIOS log lines
`Microsoft sign-in on` and `e-mail code sign-in on (resend)`:
`sudo journalctl -u ogc-iios -n 30 --no-pager | grep -i "sign-in"`.

The env files are read by systemd and also sourced by bash (`set -a; . /etc/ogc/iios-mock.env`)
in ops commands: keep any value with spaces or `<` `>` in double quotes (systemd drops them).

## 4. Per school (the school's org admin, on OGC)

**Members → Sign in with Microsoft 365**: add the school's domain (e.g. `sna.edu.vn`). OGC asks
Microsoft which organization (tenant) uses it. Only accounts of that tenant may sign in with
Microsoft there. If the school's Microsoft admin does not let users approve apps themselves, the
admin approves OGC once at
`https://login.microsoftonline.com/<domain>/adminconsent?client_id=<client id>`.

## What is kept
- Microsoft: the link (tenant id + object id ↔ person). No token is stored.
- E-mail codes: an HMAC of the code for 10 minutes, a send counter per address. At most one mail a
  minute and 5 an hour per address; 300 an hour in all.
