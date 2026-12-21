# OGC-ADR-060 — The OGC Zalo Mini App

Status: accepted (owner, 21/12/2026). Built in steps M-1 … M-4.

## Context

Parents and learners live in Zalo. Sign-in with Zalo works on the web (ADR-059), and a link
opened inside Zalo signs in without a password. A Mini App goes further: it opens inside Zalo
with the account already signed in. The owner already has a verified Official Account, which is
the verification path Zalo recommends; it takes about 3 working days.

The owner chose:

- **Users:** parents, learners, teachers and center staff.
- **Features:** schedule and notifications; courses and homework; tuition and payment;
  admissions and trial sign-up.
- **Approach:** reuse the existing OGC web app rather than build a separate interface.
- **Tooling:** enable package installs for Claude, so it can add `zmp-sdk` and `zmp-cli`.

## Decision

1. **One Mini App for every school.** It belongs to the Zalo App "OGC Learning"
   (2526114013426001270), so Zalo user ids are the same as on the web, and an account linked on
   the web opens straight into the Mini App. A person who belongs to several schools gets the
   organization chooser, as on the web.
2. **Sign-in.** The Mini App gets a Zalo access token from `zmp-sdk` and sends it to
   `POST /v1/auth/zalo {accessToken}`. IIOS asks Zalo `/me` through the Vietnamese relay to learn
   whose token it is; the token is never trusted on its own. After that, linking codes, directory
   checks, consent checks and the grant work exactly as in ADR-059.
3. **Same web build, a Mini App target.** Zalo's guide to converting a web app sets the rules:
   - Zalo serves its own `index.html`, and `app-config.json` lists our built CSS and JS files.
   - React mounts at `#app`.
   - Vite's `base` is `./`.
   - The router base is `/zapps/<mini app id>`.
   - `localStorage`, `sessionStorage` and cookies are not available, so the session and settings
     move behind a storage adapter (zmp native storage in the Mini App, `localStorage` on the
     web).
   - The API is called across origins from `https://h5.zdn.vn`. M-1 allows this through
     `OGC_CORS_ORIGINS`; credentials travel in headers only.
4. **Payments.** Zalo requires every Mini App with payment features to use the Checkout SDK. Its
   bank transfer method is in beta. Until Checkout SDK is set up, the Mini App shows tuition
   status but takes no payment. Paying by VietQR stays on the web and in Zalo chat links.
   Checkout SDK is step M-4, after reading its terms with the owner.

## Steps

- **M-1** (server only, no new dependency):
  - `accessToken` sign-in in IIOS and the API;
  - CORS for listed origins;
  - this ADR.
- **M-2** (needs `zmp-sdk` and `zmp-cli`):
  - a Mini App build of the web app;
  - the storage adapter;
  - Zalo sign-in on open;
  - `zmp deploy` steps for the owner.
- **M-3:** mobile polish, and the Mini App link in invitations and the Share button.
- **M-4:** payments through Checkout SDK; admissions and trial lessons from the Mini App.

## Owner setup

- On mini.zalo.me/developers, under "OGC Learning", create the Mini App. Check its name, logo
  and category before saving: changing them later needs a support ticket.
- Request verification through the verified OA.
- In API env, set `OGC_CORS_ORIGINS=https://h5.zdn.vn`.
