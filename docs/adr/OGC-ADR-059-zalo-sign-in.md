# OGC-ADR-059 — Sign in with Zalo

Status: accepted (owner, 21/12/2026). This is phase 1; phase 2 is a Zalo Mini App, which will use
the same Zalo App and the same links.

## Context

In Viet Nam, most parents (and many learners and teachers) use Zalo, and many have no Google
account. Zalo's Social API is OAuth v4 with PKCE:

- authorize at `oauth.zaloapp.com/v4/permission`;
- exchange the code at `oauth.zaloapp.com/v4/access_token`, sending the app's `secret_key`;
- read the person at `graph.zalo.me/v2.0/me`, with the headers `access_token` and
  `appsecret_proof` (HMAC-SHA256 of the access token, keyed with the app secret).

Zalo gives an id per app and a name. It gives **no e-mail**, so OGC's e-mail invite (ADR-047)
cannot link a Zalo account.

## Decision

1. **The browser** does PKCE. It keeps the verifier and a state in `sessionStorage`, then sends
   the person to Zalo; Zalo comes back to `/login/zalo` with a code. The web sends the code and
   the verifier to `POST /v1/auth/zalo` (OGC API), which passes them to IIOS
   (`POST /v1/signin/zalo`).
2. **IIOS holds the Zalo app secret** (`OGC_ZALO_APP_SECRET`, in IIOS's env file only). It
   exchanges the code and calls `/me` with `appsecret_proof`. The API knows only the public app
   id (`OGC_ZALO_APP_ID`), which `/v1/health` publishes so the web can show the button.
3. **Linking by a one-time code.**
   - Staff or the org admin create a code for anyone in the directory; anyone can create one for
     themselves. They do it on the Members page (`POST /v1/identity/zalo-code`), and IIOS checks
     who may.
   - The center sends the link `…/login/zalo?invite=<code>`, usually by Zalo.
   - The first sign-in through the link links that Zalo account to the person. From then on,
     "Sign in with Zalo" is enough.
   - Each code is random (18 bytes), works once, and lasts 7 days. Only its SHA-256 is kept
     (table `iios_zalo_code`). A new code for the same person replaces the old one.
   - Each person has one Zalo account per organization, and a Zalo account is one person per
     organization (`iios_zalo_link`). A person may keep a Google link as well.
4. **Every sign-in goes through the same checks as Google.** The person must be in the directory
   (the kernel); a learner needs a guardian's consent (ADR-047 §6, ADR-050); and the grant is the
   same sealed IIOS grant.
5. **Several organizations.** A Zalo account linked in several organizations gets the chooser. A
   Zalo code works only once, so IIOS returns a ticket sealed with its key and valid 5 minutes;
   the web sends it back with the organization picked.
6. **Deactivating a person** deletes their Zalo link and spends their open codes, as for Google.

## Consequences

- **Owner setup:**
  - Create the Zalo App "OGC Learning" (2526114013426001270) and activate it.
  - Verify the domain `app.ogc.eduos.vn` and register the callback
    `https://app.ogc.eduos.vn/login/zalo`.
  - Set `OGC_ZALO_APP_ID` for the API and IIOS.
  - Set `OGC_ZALO_APP_SECRET` for IIOS only, typed on the VM and never pasted in chat.
- **Not yet:**
  - Linking by phone number, which needs a Zalo permission; to be checked when registering.
  - Zalo notifications (ZNS / OA).
  - The Mini App, which is phase 2.

## Addendum (21/12): Zalo answers only to IP addresses in Viet Nam

In the first real test, Zalo's `/me` answered error -501 ("Personal information is limited due
to IP address not inside Vietnam"). This happened even when OGC asked for the id alone, because
VM2 is in Singapore.

IIOS therefore sends its Zalo calls through a **CONNECT relay in Viet Nam**:

- The relay is `tinyproxy` on the owner's Vietnamese server, set up by
  `ops/zalo-relay/setup-tinyproxy.sh`. It accepts only VM2's IP, requires a password, and opens
  tunnels only to `graph.zalo.me` and `oauth.zaloapp.com` on port 443.
- TLS runs from IIOS to Zalo end to end: IIOS checks Zalo's certificate. The relay sees neither
  tokens nor the app secret, and it cannot alter Zalo's answer.
- IIOS uses the relay when `OGC_ZALO_RELAY=http://ogc:<password>@<host>:<port>` is set in its
  env file.
- If the relay is down, only Zalo sign-in fails.
- A later Zalo Mini App, and Zalo notifications, need the same relay or hosting in Viet Nam.
