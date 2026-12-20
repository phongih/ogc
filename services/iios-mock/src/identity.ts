/*
 * IIOS — identity links (OGC-ADR-047 §3): which external sign-in belongs to which principal.
 *
 * Invite first: an org admin (CLI for the pilot) invites an e-mail for a principal of an org.
 * The first Google sign-in whose VERIFIED e-mail matches an open invite binds Google's `sub` to
 * that principal and closes the invite; from then on only `sub` counts — a later e-mail change on
 * the Google side does not move the account, and a new account with the old e-mail gets nothing.
 * No invite, no link: there is no self-registration. Membership and role still come from the
 * directory (kernel or seed); a link only says WHO is signing in.
 */
import type pg from "pg";

export interface IdentityLink {
  provider: "google";
  subject: string;
  orgId: string;
  principalId: string;
  email: string;
}

export interface InviteInput {
  orgId: string;
  principalId: string;
  email: string;
  invitedBy: string; // who invited (an operator label or a principal id)
}

export interface IdentityStore {
  invite(i: InviteInput): Promise<{ ok: true } | { ok: false; reason: "already_linked" }>;
  /**
   * The principal for this Google account in this org: the existing link, or — when an open
   * invite matches the verified e-mail — a new link (the invite is consumed in the same step).
   */
  signIn(orgId: string, sub: string, email: string): Promise<IdentityLink | null>;
  /** Linked accounts and open invites of an org (members view, OGC-ADR-049). */
  states(orgId: string): Promise<{ principal: string; email: string; state: "linked" | "invited" }[]>;
  /**
   * The organizations this Google account may sign in to (OGC-ADR-052): a link by its subject, or
   * an open invite to its e-mail. Membership is still checked at sign-in, per organization.
   */
  orgsFor?(sub: string, email: string): Promise<string[]>;
  /** Is this principal linked to a Google account in this org? (Deactivation deletes the link.) */
  linked?(orgId: string, principalId: string): Promise<boolean>;
}

const norm = (e: string) => e.trim().toLowerCase();

export function memoryIdentityStore(): IdentityStore & {
  links: IdentityLink[];
  invites: (InviteInput & { consumed: boolean })[];
} {
  const links: IdentityLink[] = [];
  const invites: (InviteInput & { consumed: boolean })[] = [];
  return {
    links,
    invites,
    async invite(i) {
      if (links.some((l) => l.orgId === i.orgId && l.principalId === i.principalId))
        return { ok: false, reason: "already_linked" };
      for (const v of invites)
        if (!v.consumed && v.orgId === i.orgId && v.principalId === i.principalId) v.consumed = true;
      invites.push({ ...i, email: norm(i.email), consumed: false });
      return { ok: true };
    },
    async linked(orgId, principalId) {
      return links.some((l) => l.orgId === orgId && l.principalId === principalId);
    },
    async orgsFor(sub, email) {
      const out = new Set<string>();
      for (const l of links) if (l.subject === sub) out.add(l.orgId);
      for (const v of invites) if (!v.consumed && v.email === norm(email)) out.add(v.orgId);
      return [...out];
    },
    async states(orgId) {
      return [
        ...links.filter((l) => l.orgId === orgId).map((l) => ({ principal: l.principalId, email: l.email, state: "linked" as const })),
        ...invites
          .filter((v) => v.orgId === orgId && !v.consumed)
          .map((v) => ({ principal: v.principalId, email: v.email, state: "invited" as const })),
      ];
    },
    async signIn(orgId, sub, email) {
      const l = links.find((x) => x.orgId === orgId && x.subject === sub);
      if (l) return l;
      const v = invites.find((x) => !x.consumed && x.orgId === orgId && x.email === norm(email));
      if (!v) return null;
      if (links.some((x) => x.orgId === orgId && x.principalId === v.principalId)) return null;
      v.consumed = true;
      const n: IdentityLink = {
        provider: "google",
        subject: sub,
        orgId,
        principalId: v.principalId,
        email: norm(email),
      };
      links.push(n);
      return n;
    },
  };
}

/** PostgreSQL store (migration 0002_identity.sql in the iios_mock database). */
export function pgIdentityStore(pool: pg.Pool): IdentityStore {
  return {
    async linked(orgId, principalId) {
      const r = await pool.query("select 1 from iios_identity_link where org_id = $1 and principal_id = $2", [orgId, principalId]);
      return (r.rowCount ?? 0) > 0;
    },
    async orgsFor(sub, email) {
      const r = await pool.query<{ org_id: string }>(
        `select org_id from iios_identity_link where provider = 'google' and subject = $1
         union
         select org_id from iios_identity_invite where email = $2 and consumed_at is null`,
        [sub, norm(email)],
      );
      return r.rows.map((x) => x.org_id);
    },
    async states(orgId) {
      const r = await pool.query<{ principal: string; email: string; state: "linked" | "invited" }>(
        `select principal_id as principal, email, 'linked' as state from iios_identity_link where org_id = $1
         union all
         select principal_id, email, 'invited' from iios_identity_invite where org_id = $1 and consumed_at is null`,
        [orgId],
      );
      return r.rows;
    },
    async invite(i) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const linked = await c.query(
          "select 1 from iios_identity_link where org_id = $1 and principal_id = $2",
          [i.orgId, i.principalId],
        );
        if (linked.rowCount) {
          await c.query("rollback");
          return { ok: false, reason: "already_linked" };
        }
        // A new invite for the same principal replaces any open one.
        await c.query(
          `update iios_identity_invite set consumed_at = now()
             where org_id = $1 and principal_id = $2 and consumed_at is null`,
          [i.orgId, i.principalId],
        );
        await c.query(
          `insert into iios_identity_invite (org_id, principal_id, email, invited_by)
           values ($1, $2, $3, $4)`,
          [i.orgId, i.principalId, norm(i.email), i.invitedBy],
        );
        await c.query("commit");
        return { ok: true };
      } catch (e) {
        await c.query("rollback").catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    },
    async signIn(orgId, sub, email) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const l = await c.query<{ principal_id: string; email: string }>(
          `select principal_id, email from iios_identity_link
             where provider = 'google' and subject = $1 and org_id = $2`,
          [sub, orgId],
        );
        if (l.rows[0]) {
          await c.query("commit");
          return { provider: "google", subject: sub, orgId, principalId: l.rows[0].principal_id, email: l.rows[0].email };
        }
        const v = await c.query<{ id: string; principal_id: string }>(
          `select id, principal_id from iios_identity_invite
             where org_id = $1 and email = $2 and consumed_at is null
             order by invited_at desc limit 1 for update`,
          [orgId, norm(email)],
        );
        const inv = v.rows[0];
        if (!inv) {
          await c.query("rollback");
          return null;
        }
        const ins = await c.query(
          `insert into iios_identity_link (provider, subject, org_id, principal_id, email)
           values ('google', $1, $2, $3, $4) on conflict do nothing`,
          [sub, orgId, inv.principal_id, norm(email)],
        );
        if (!ins.rowCount) {
          await c.query("rollback");
          return null; // the principal is already linked to another account
        }
        await c.query("update iios_identity_invite set consumed_at = now() where id = $1", [inv.id]);
        await c.query("commit");
        return { provider: "google", subject: sub, orgId, principalId: inv.principal_id, email: norm(email) };
      } catch (e) {
        await c.query("rollback").catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    },
  };
}
