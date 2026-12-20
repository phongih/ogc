/* OGC Platform API process entry (ADR-040). Configuration comes from the environment only. */
import { connect } from "./db.js";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`api: ${name} is required`);
  return v;
}

const devLogin = process.env.OGC_DEV_LOGIN === "1";
if (devLogin && process.env.NODE_ENV === "production")
  throw new Error("api: OGC_DEV_LOGIN is a staging tool — refused with NODE_ENV=production");
const db = connect(need("DATABASE_URL")); // the ogc_app role — never the owner role
const app = buildApi({
  db,
  iios: httpIiosClient({
    baseUrl: need("IIOS_URL"),
    clientSecret: need("IIOS_CLIENT_SECRET"),
    timeoutMs: Number(process.env.IIOS_TIMEOUT_MS ?? 2000),
  }),
  logger: true,
  devLogin,
  // Observability only (surfaced at /v1/iios/status): which IIOS this deploy is bound to. Default
  // mock; set IIOS_BACKEND=kernel on the deploy that points IIOS_URL at the real kernel surface.
  iiosBackend: process.env.IIOS_BACKEND === "kernel" ? "kernel" : "mock",
  environment: process.env.NODE_ENV === "production" ? "production" : "staging",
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
        },
      }
    : {}),
});
const port = Number(process.env.PORT ?? 8788);
await app.listen({ host: process.env.HOST ?? "127.0.0.1", port });
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.once(sig, () => void app.close().then(() => db.destroy()));
