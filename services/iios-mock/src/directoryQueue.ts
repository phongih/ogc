/*
 * IIOS — directory change queue (OGC-ADR-049). The web side enqueues; the worker applies.
 */
import type pg from "pg";

export const KINDS = [
  "add_person",
  "claim_guardian", // GU-1: an existing parent claims more children (verified as usual, D-14)
  "add_class",
  "set_class_teacher",
  "add_to_class",
  "add_to_class_many", // K12-MB-3b: one class, many learners (ManageBac memberships)
  "remove_from_class",
  "deactivate_person",
  "reactivate_person", // owner 30/12: "Restore access"
  "link_guardian_ogc",
  "open_center",
  "provision_org", // ADR-057: platform admins only
] as const;
export type RequestKind = (typeof KINDS)[number];

export interface DirectoryRequest {
  id: string;
  orgId: string;
  kind: RequestKind;
  payload: Record<string, unknown>;
  requestedBy: string;
  state: "pending" | "applied" | "rejected";
  error: string | null;
  createdAt: string;
  doneAt: string | null;
}
export interface GuardianClaim {
  guardian: string;
  learner: string;
  claimedBy: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  /** the parent's name given when they were added (shown before the link is verified) */
  guardianName?: string;
}

export interface DirectoryQueue {
  enqueue(orgId: string, kind: RequestKind, payload: Record<string, unknown>, by: string): Promise<string>;
  list(orgId: string, limit: number): Promise<DirectoryRequest[]>;
  claims(orgId: string): Promise<GuardianClaim[]>;
  markClaimVerified(orgId: string, guardian: string, learner: string, by: string): Promise<boolean>;
}

/** Who can sign in as whom (identity links and open invites), for the members view. */
export interface SignInState {
  principal: string;
  email: string;
  state: "linked" | "invited";
}

const row = (r: Record<string, unknown>): DirectoryRequest => ({
  id: String(r.id),
  orgId: String(r.org_id),
  kind: r.kind as RequestKind,
  payload: r.payload as Record<string, unknown>,
  requestedBy: String(r.requested_by),
  state: r.state as DirectoryRequest["state"],
  error: (r.error as string | null) ?? null,
  createdAt: new Date(r.created_at as string).toISOString(),
  doneAt: r.done_at ? new Date(r.done_at as string).toISOString() : null,
});

export function pgDirectoryQueue(pool: pg.Pool): DirectoryQueue {
  return {
    async enqueue(orgId, kind, payload, by) {
      const r = await pool.query<{ id: string }>(
        "insert into iios_directory_request (org_id, kind, payload, requested_by) values ($1, $2, $3, $4) returning id",
        [orgId, kind, JSON.stringify(payload), by],
      );
      return String(r.rows[0]!.id);
    },
    async list(orgId, limit) {
      const r = await pool.query(
        "select * from iios_directory_request where org_id = $1 order by id desc limit $2",
        [orgId, Math.min(Math.max(limit, 1), 200)],
      );
      return r.rows.map(row);
    },
    async claims(orgId) {
      const r = await pool.query(
        "select guardian, learner, claimed_by, verified_at, verified_by, guardian_name from iios_guardian_claim where org_id = $1 order by claimed_at",
        [orgId],
      );
      return r.rows.map((x) => ({
        guardian: x.guardian,
        learner: x.learner,
        claimedBy: x.claimed_by,
        verifiedAt: x.verified_at ? new Date(x.verified_at).toISOString() : null,
        verifiedBy: x.verified_by ?? null,
        ...(x.guardian_name ? { guardianName: x.guardian_name } : {}),
      }));
    },
    async markClaimVerified(orgId, guardian, learner, by) {
      const r = await pool.query(
        "update iios_guardian_claim set verified_at = now(), verified_by = $4 where org_id = $1 and guardian = $2 and learner = $3 and verified_at is null",
        [orgId, guardian, learner, by],
      );
      return (r.rowCount ?? 0) > 0;
    },
  };
}

/** In-memory queue (tests, local dev). Nothing applies it: there is no worker without a database. */
export function memoryDirectoryQueue(): DirectoryQueue & { items: DirectoryRequest[]; claimRows: (GuardianClaim & { orgId: string })[] } {
  const items: DirectoryRequest[] = [];
  const claimRows: (GuardianClaim & { orgId: string })[] = [];
  return {
    items,
    claimRows,
    async enqueue(orgId, kind, payload, by) {
      const id = String(items.length + 1);
      items.push({ id, orgId, kind, payload, requestedBy: by, state: "pending", error: null, createdAt: new Date().toISOString(), doneAt: null });
      return id;
    },
    async list(orgId, limit) {
      return items.filter((r) => r.orgId === orgId).slice(-limit).reverse();
    },
    async claims(orgId) {
      return claimRows.filter((c) => c.orgId === orgId).map(({ orgId: _o, ...c }) => c);
    },
    async markClaimVerified(orgId, guardian, learner, by) {
      const c = claimRows.find((x) => x.orgId === orgId && x.guardian === guardian && x.learner === learner && !x.verifiedAt);
      if (!c) return false;
      c.verifiedAt = new Date().toISOString();
      c.verifiedBy = by;
      return true;
    },
  };
}
