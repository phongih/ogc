# Deploying the OGC Zalo Mini App (OGC-ADR-060)

The Mini App is the Platform web app built with `apps/web/vite.miniapp.config.ts`. It calls the
production API at `https://app.ogc.eduos.vn` across origins.

## Once

1. Create the Mini App on mini.zalo.me/developers, under the Zalo App "OGC Learning". Check its
   name, logo and category first: changing them later needs a support ticket. Note the
   **Mini App ID**.
2. Request verification through the verified Official Account (about 3 working days).
3. On VM2, let the API accept calls from Zalo's host, then restart the API:

   ```bash
   echo 'OGC_CORS_ORIGINS=https://h5.zdn.vn' | sudo tee -a /etc/ogc/api.env
   sudo systemctl restart ogc-api
   ```

## Each release

zmp-cli reads `app-config.json` from the folder it runs in, or else from `www/`. It does not
look in the dist folder you name. So the build writes to `www/`, and no `app-config.json` may
be left in `apps/web/` itself.

The Mini App can be built from a release snapshot. The snapshot already has the dependencies
from `vm2-build.sh`.

```bash
cd ~/ogc-stage/work/<SHA>/apps/web
ZALO_MINIAPP_ID=<mini app id> pnpm build:miniapp     # → www/ with app-config.json
npx zmp-cli@4.0.7 login                               # scan the QR with the Zalo account that owns the Mini App
npx zmp-cli@4.0.7 deploy                              # "Deploy your existing project", folder: www
```

`zmp deploy` prints a QR code for testing in Zalo. Submit the version for review, then publish
it, on mini.zalo.me.

## Links to send

- A person already linked opens `https://zalo.me/s/<mini app id>/` and is signed in at once.
- A new person gets `https://zalo.me/s/<mini app id>/?invite=<code>`, using the code from
  Members → "Zalo sign-in link". The first opening links their Zalo account.
