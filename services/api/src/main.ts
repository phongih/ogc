/* OGC Platform API process entry (ADR-040). Configuration comes from the environment only. */
import { parseSecretsKey } from "./secretBox.js";
import { connect } from "./db.js";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { startMbSync } from "./domains/mbSync.js";
import { unsplashClient } from "./unsplash.js";
import { driveFromEnv } from "./gdrive.js";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`api: ${name} is required`);
  return v;
}

const devLogin = process.env.OGC_DEV_LOGIN === "1";
if (devLogin && process.env.NODE_ENV === "production")
  throw new Error("api: OGC_DEV_LOGIN is a staging tool — refused with NODE_ENV=production");
const db = connect(need("DATABASE_URL")); // the ogc_app role — never the owner role
// ADR-060: origins allowed across origins, e.g. the Zalo Mini App (OGC_CORS_ORIGINS=https://h5.zdn.vn)
const corsOrigins = (process.env.OGC_CORS_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
for (const o of corsOrigins)
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(o))
    throw new Error(`OGC_CORS_ORIGINS: not an https origin: ${o}`);

const iios = httpIiosClient({
  baseUrl: need("IIOS_URL"),
  clientSecret: need("IIOS_CLIENT_SECRET"),
  timeoutMs: Number(process.env.IIOS_TIMEOUT_MS ?? 2000),
});
const app = buildApi({
  db,
  ...(corsOrigins.length ? { corsOrigins } : {}),
  // C-1: course covers from Unsplash (the access key stays here; OGC_UNSPLASH_APP_NAME for credits)
  ...(process.env.OGC_UNSPLASH_ACCESS_KEY
    ? (() => {
        const accessKey = process.env.OGC_UNSPLASH_ACCESS_KEY;
        if (!/^[A-Za-z0-9_-]{20,100}$/.test(accessKey))
          throw new Error("OGC_UNSPLASH_ACCESS_KEY does not look like an Unsplash access key");
        return {
          unsplash: unsplashClient({
            accessKey,
            appName: process.env.OGC_UNSPLASH_APP_NAME || "ogc_learning",
          }),
        };
      })()
    : {}),
  // WS-4: where schools point their own domains (default app.ogc.eduos.vn and its addresses)
  ...(process.env.OGC_SITE_TARGET || process.env.OGC_SITE_IPS
    ? {
        siteDomains: {
          ...(process.env.OGC_SITE_TARGET ? { target: process.env.OGC_SITE_TARGET } : {}),
          ips: (process.env.OGC_SITE_IPS ?? "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
        },
      }
    : {}),
  iios,
  logger: true,
  devLogin,
  // Observability only (surfaced at /v1/iios/status): which IIOS this deploy is bound to. Default
  // mock; set IIOS_BACKEND=kernel on the deploy that points IIOS_URL at the real kernel surface.
  iiosBackend: process.env.IIOS_BACKEND === "kernel" ? "kernel" : "mock",
  environment: process.env.NODE_ENV === "production" ? "production" : "staging",
  // P-1: the Credly register is a staging mock; production offers only checked certificates
  ...(process.env.NODE_ENV === "production" ? { credentials: [] } : {}),
  // OGC-ADR-054: both or neither.
  ...(process.env.OGC_SEPAY_SECRET
    ? (() => {
        const orgId = need("OGC_SEPAY_ORG_ID");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(orgId))
          throw new Error("OGC_SEPAY_ORG_ID must be a uuid");
        if (process.env.OGC_SEPAY_SECRET.length < 16)
          throw new Error("OGC_SEPAY_SECRET is too short");
        return { sepay: { secret: process.env.OGC_SEPAY_SECRET, orgId } };
      })()
    : {}),
  secretsKey: parseSecretsKey(process.env.OGC_SECRETS_KEY),
  // SP-5a: portfolio files on the school's Shared Drive (OGC_PORTFOLIO_DRIVE_ID + the key file)
  drive: (() => {
    const d = driveFromEnv(process.env);
    if (!d && process.env.OGC_PORTFOLIO_DRIVE_ID)
      console.error(
        "portfolio: OGC_PORTFOLIO_DRIVE_ID is set but the Drive key file cannot be read",
      );
    return d;
  })(),
  // OGC-ADR-056: both or neither.
  ...(process.env.OGC_PLATFORM_ORG_ID
    ? (() => {
        const orgId = need("OGC_PLATFORM_ORG_ID");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(orgId))
          throw new Error("OGC_PLATFORM_ORG_ID must be a uuid");
        return { platform: { orgId, orgName: need("OGC_PLATFORM_ORG_NAME") } };
      })()
    : {}),
  platformAdmins: (process.env.OGC_PLATFORM_ADMINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(s)),
  // Real sign-in (OGC-ADR-047): all three or none.
  ...(process.env.OGC_GOOGLE_CLIENT_ID
    ? {
        signIn: {
          googleClientId: process.env.OGC_GOOGLE_CLIENT_ID,
          orgId: need("OGC_SIGNIN_ORG_ID"),
          orgName: need("OGC_SIGNIN_ORG_NAME"),
          // OGC-ADR-059: the Zalo app id (public); its secret is set for IIOS only
          ...(/^[0-9]{5,30}$/.test(process.env.OGC_ZALO_APP_ID ?? "")
            ? { zaloAppId: process.env.OGC_ZALO_APP_ID }
            : {}),
          // SI-1 (OGC-ADR-086): the Microsoft app's client id (public; its secret is IIOS's) and the
          // e-mail code sign-in (IIOS sends the mail) — the login page shows what is on
          ...(/^[0-9a-f-]{36}$/i.test(process.env.OGC_MS_CLIENT_ID ?? "")
            ? { microsoftClientId: process.env.OGC_MS_CLIENT_ID }
            : {}),
          ...(process.env.OGC_SIGNIN_EMAIL === "1" ? { emailCode: true } : {}),
        },
      }
    : {}),
});
const port = Number(process.env.PORT ?? 8788);
await app.listen({ host: process.env.HOST ?? "127.0.0.1", port });
// K12-MB-sync: the nightly ManageBac sync of the schools that turned it on (02:00–04:00 VN)
if (process.env.OGC_PLATFORM_ORG_ID)
  startMbSync({
    app,
    db,
    iios,
    platformOrgId: process.env.OGC_PLATFORM_ORG_ID,
    log: (m) => app.log.warn(m),
  });
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.once(sig, () => void app.close().then(() => db.destroy()));
