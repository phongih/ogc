/*
 * IIOS — invite CLI (OGC-ADR-047 §4). The owner runs it on the VM to invite a person by e-mail for
 * a principal of an organization; the first Google sign-in with that verified e-mail binds the
 * account. Writes only the IIOS database. When the kernel is configured, the principal must
 * already be a member there (membership is the kernel's, not this CLI's).
 *
 *   IIOS_MOCK_DATABASE_URL=… node dist/invite.mjs --org <uuid> --principal <id> --email <addr> \
 *     [--by <operator label>]
 */
import pg from "pg";
import { migrate } from "./pgStore.js";
import { pgIdentityStore } from "./identity.js";
import { kernelFromEnv } from "./kernel/config.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const fail = (m: string): never => {
  console.error(`invite: ${m}`);
  process.exit(1);
};

const url = process.env.IIOS_MOCK_DATABASE_URL ?? fail("IIOS_MOCK_DATABASE_URL is required");
const orgId = arg("org") ?? fail("--org <uuid> is required");
const principalId = arg("principal") ?? fail("--principal <id> is required");
const email = (arg("email") ?? fail("--email <address> is required")).trim().toLowerCase();
const invitedBy = arg("by") ?? `cli:${process.env.SUDO_USER ?? process.env.USER ?? "unknown"}`;
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId))
  fail("--org must be a UUID");
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail("--email is not an e-mail address");

const kernel = kernelFromEnv(process.env);
if (kernel) {
  const m = await kernel.resolve(orgId, principalId);
  if (!m) fail(`${principalId} is not a member of ${orgId} in the IIOS kernel`);
  console.log(`invite: kernel member ${principalId}: role ${m?.role}${m?.orgAdmin ? " (org admin)" : ""}`);
} else console.log("invite: kernel not configured — membership is checked at sign-in only");

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await migrate(pool);
  const r = await pgIdentityStore(pool).invite({ orgId, principalId, email, invitedBy });
  if (!r.ok) fail(`${principalId} is already linked to a Google account in ${orgId}`);
  console.log(`invite: ${email} may sign in as ${principalId} in ${orgId} (open until first sign-in)`);
} finally {
  await pool.end();
}
// The kernel directory keeps a pool open; nothing else is pending.
process.exit(0);
