/*
 * IIOS process entry (ADR-040; production mode A2b-1b, OGC-ADR-046/047). Staging by default. With
 * NODE_ENV=production it runs in production mode: the kernel directory, Google sign-in and the
 * IIOS database are required; no seed policies are loaded; the synthetic surfaces answer 404.
 */
import pg from "pg";
import { migrate, pgStore, seedIfMissing } from "./pgStore.js";
import { seedPolicies } from "./seed.js";
import { buildIiosMock } from "./server.js";
import { kernelFromEnv } from "./kernel/config.js";
import { watchKernelOrgs } from "./kernel/dynamic.js";
import { googleVerifier } from "./google.js";
import { httpZaloVerifier, memoryZaloLinks, pgZaloLinks } from "./zalo.js";
import { relayFetch } from "./relay.js";
import { httpMicrosoftVerifier, memoryMsTenants, pgMsTenants } from "./microsoft.js";
import { httpMailer, memoryEmailCodes, pgEmailCodes } from "./emailCode.js";
import { smtpMailer } from "./smtpMail.js";
import { memoryIdentityStore, pgIdentityStore, type IdentityStore } from "./identity.js";
import { pgRevocationStore } from "./revocations.js";
import { pgCenterConsents, pgConsentTexts, type CenterConsentStore, type ConsentTextStore } from "./consent.js";
import { pgDirectoryQueue, type DirectoryQueue } from "./directoryQueue.js";
import type { RevocationStore } from "./server.js";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`iios-mock: ${name} is required`);
  return v;
}

const production = process.env.NODE_ENV === "production";
if (production) {
  if (!process.env.IIOS_MOCK_DATABASE_URL)
    throw new Error("iios: production mode needs IIOS_MOCK_DATABASE_URL (identity links, revocations)");
  if (!process.env.OGC_IIOS_KERNEL_HOST)
    throw new Error("iios: production mode needs the kernel directory (OGC_IIOS_KERNEL_HOST)");
  if (!process.env.OGC_GOOGLE_CLIENT_ID)
    throw new Error("iios: production mode needs Google sign-in (OGC_GOOGLE_CLIENT_ID)");
}

const key = Buffer.from(need("IIOS_MOCK_KEY"), "base64");

// Access policies: in the mock IIOS's own database when IIOS_MOCK_DATABASE_URL is set (VM 2), so
// they survive restarts; otherwise in memory (local dev), reset on every start.
const dbUrl = process.env.IIOS_MOCK_DATABASE_URL;
let store;
let identities: IdentityStore | undefined;
let revocations: RevocationStore | undefined;
let consentTexts: ConsentTextStore | undefined;
let centerConsents: CenterConsentStore | undefined;
let directoryQueue: DirectoryQueue | undefined;
let pool: pg.Pool | undefined;
if (dbUrl) {
  pool = new pg.Pool({ connectionString: dbUrl, max: 4 });
  identities = pgIdentityStore(pool);
  revocations = pgRevocationStore(pool);
  consentTexts = pgConsentTexts(pool);
  centerConsents = pgCenterConsents(pool);
  directoryQueue = pgDirectoryQueue(pool);
  const applied = await migrate(pool);
  // Production never receives the synthetic seed policies (ADR-046 F2).
  const added = production ? 0 : await seedIfMissing(pool, seedPolicies());
  console.log(
    `iios-mock: policies in PostgreSQL (migrations applied: ${applied.join(", ") || "none"}; seed policies added: ${added})`,
  );
  store = pgStore(pool);
} else
  console.log("iios-mock: policies in memory (IIOS_MOCK_DATABASE_URL not set) — lost on restart");

// When the IIOS kernel is configured (OGC-ADR-043), role + orgAdmin in resolve come from it.
const kernel = kernelFromEnv(process.env);
console.log(
  kernel
    ? "iios-mock: resolve role/orgAdmin from the IIOS kernel (OGC_IIOS_KERNEL_HOST set)"
    : "iios-mock: resolve role/orgAdmin from the seed directory (kernel not configured)",
);

// Real sign-in (OGC-ADR-047): on when OGC_GOOGLE_CLIENT_ID is set. Identity links live in the
// IIOS database; without one (local dev) they are in memory and lost on restart.
const googleClientId = process.env.OGC_GOOGLE_CLIENT_ID;
const google = googleClientId ? googleVerifier({ clientId: googleClientId }) : undefined;
if (google && !identities) identities = memoryIdentityStore();
console.log(
  google
    ? "iios-mock: Google sign-in on (OGC_GOOGLE_CLIENT_ID set)"
    : "iios-mock: Google sign-in off (OGC_GOOGLE_CLIENT_ID not set)",
);

// Sign-in with Zalo (OGC-ADR-059): on when both the Zalo app id and its secret key are set. The
// secret stays here: IIOS exchanges Zalo's code itself. Links live in the IIOS database.
const zaloAppId = process.env.OGC_ZALO_APP_ID;
const zaloSecret = process.env.OGC_ZALO_APP_SECRET;
if (zaloAppId && !/^[0-9]{5,30}$/.test(zaloAppId)) throw new Error("iios: OGC_ZALO_APP_ID must be the numeric Zalo app id");
// Zalo answers personal details only to Vietnamese IPs: OGC_ZALO_RELAY (http://ogc:<pw>@<host>:<port>)
// sends IIOS's Zalo calls through a CONNECT relay in Viet Nam (ops/zalo-relay); TLS end to end.
const zaloRelay = process.env.OGC_ZALO_RELAY;
const zaloFetch = zaloRelay ? relayFetch(zaloRelay) : fetch;
const zalo =
  zaloAppId && zaloSecret ? { verifier: httpZaloVerifier(zaloAppId, zaloSecret, zaloFetch), links: pool ? pgZaloLinks(pool) : memoryZaloLinks() } : undefined;
console.log(
  zalo
    ? `iios-mock: Zalo sign-in on (OGC_ZALO_APP_ID set${zaloRelay ? `; through the relay at ${new URL(zaloRelay).host}` : "; direct, no relay"})`
    : "iios-mock: Zalo sign-in off (OGC_ZALO_APP_ID / OGC_ZALO_APP_SECRET not set)",
);

// SI-1 (OGC-ADR-086): sign in with Microsoft 365 — on when the app (client id, secret, redirect URI)
// is set. The secret stays here; IIOS redeems the code. Tenants are registered per organization.
const msClientId = process.env.OGC_MS_CLIENT_ID;
const msSecret = process.env.OGC_MS_CLIENT_SECRET;
const msRedirect = process.env.OGC_MS_REDIRECT_URI;
if (msClientId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(msClientId))
  throw new Error("iios: OGC_MS_CLIENT_ID must be the application (client) id, a UUID");
if (msRedirect && !/^https:\/\/[^/]+\/login\/microsoft$/.test(msRedirect))
  throw new Error("iios: OGC_MS_REDIRECT_URI must be https://<host>/login/microsoft");
const microsoft =
  msClientId && msSecret && msRedirect
    ? {
        verifier: httpMicrosoftVerifier({ clientId: msClientId, clientSecret: msSecret, redirectUri: msRedirect }),
        tenants: pool ? pgMsTenants(pool) : memoryMsTenants(),
      }
    : undefined;
console.log(microsoft ? "iios-mock: Microsoft sign-in on" : "iios-mock: Microsoft sign-in off (OGC_MS_CLIENT_ID / _SECRET / _REDIRECT_URI not set)");

// SI-1: sign in with a code by e-mail — on when OGC's sending service is set: resend | brevo (an
// API key), or smtp (SI-1b: a mailbox such as ogc@eduos.vn on Google Workspace with an app
// password; implicit TLS, 465 by default).
const mailProvider = process.env.OGC_MAIL_PROVIDER;
const mailKey = process.env.OGC_MAIL_API_KEY;
const mailFrom = process.env.OGC_MAIL_FROM;
if (mailProvider && mailProvider !== "resend" && mailProvider !== "brevo" && mailProvider !== "smtp")
  throw new Error("iios: OGC_MAIL_PROVIDER must be resend, brevo or smtp");
const smtpPass = process.env.OGC_SMTP_PASSWORD;
const smtpPort = Number(process.env.OGC_SMTP_PORT ?? 465);
if (mailProvider === "smtp" && !(smtpPort > 0 && smtpPort < 65536)) throw new Error("iios: OGC_SMTP_PORT must be a port");
const mailer =
  (mailProvider === "resend" || mailProvider === "brevo") && mailKey && mailFrom
    ? httpMailer(mailProvider, mailKey, mailFrom)
    : mailProvider === "smtp" && smtpPass && mailFrom
      ? smtpMailer({
          host: process.env.OGC_SMTP_HOST ?? "smtp.gmail.com",
          port: smtpPort,
          user: process.env.OGC_SMTP_USER ?? (/<([^>]+)>/.exec(mailFrom)?.[1] ?? mailFrom).trim(),
          pass: smtpPass.replace(/\s+/g, ""), // Google shows app passwords in groups of four
          from: mailFrom,
        })
      : undefined;
const emailCode = mailer ? { store: pool ? pgEmailCodes(pool) : memoryEmailCodes(), mailer } : undefined;
console.log(emailCode ? `iios-mock: e-mail code sign-in on (${mailProvider})` : "iios-mock: e-mail code sign-in off (OGC_MAIL_* not set)");
if ((microsoft || emailCode) && !identities) identities = memoryIdentityStore();

const { app } = buildIiosMock({
  key,
  clientId: process.env.IIOS_MOCK_CLIENT_ID ?? "ogc",
  clientSecret: need("IIOS_MOCK_CLIENT_SECRET"),
  ...(store ? { store } : {}),
  ...(kernel ? { kernel } : {}),
  ...(google && identities ? { google, identities } : {}),
  ...(zalo ? { zalo } : {}),
  ...(identities ? { identities } : {}),
  ...(microsoft ? { microsoft } : {}),
  ...(emailCode ? { emailCode } : {}),
  ...(revocations ? { revocations } : {}),
  // Guardian consent (A2b-3): needs the kernel (decides, stores) and the IIOS database (texts).
  ...(kernel && consentTexts
    ? { consent: { kernel, texts: consentTexts, ...(centerConsents ? { center: centerConsents } : {}) } }
    : {}),
  // User management (OGC-ADR-049): queue in the IIOS database; guardian verification in the kernel.
  ...(directoryQueue ? { directory: { queue: directoryQueue, ...(kernel ? { verifier: kernel } : {}) } } : {}),
  production,
});
// ADR-057: organizations provisioned from trial sign-ups join without a restart.
if (kernel && pool) watchKernelOrgs(pool, kernel);
// …and only the OGC Platform organization's admins may ask for one (kind provision_org).
const port = Number(process.env.PORT ?? 8790);
await app.listen({ host: process.env.HOST ?? "127.0.0.1", port });
console.log(
  `iios listening on ${process.env.HOST ?? "127.0.0.1"}:${port} (${production ? "PRODUCTION mode: kernel + Google only" : "staging"})`,
);
