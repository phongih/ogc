/*
 * PK-0 (owner 23/12, OGC-ADR-083): which education packages a school has. OGC's commercial record,
 * kept in the OGC Platform organization's scope (org_package.customer_org = the school):
 *  - a school reads its own packages (GET /v1/me/packages); none set = Language School;
 *  - a super admin sets them (PUT /v1/platform/orgs/:id/packages), audited.
 * `packagesOf` is cached for a minute for the API's own checks (K-12 sections, later).
 */
import { z } from "zod";
import { DEFAULT_PACKAGES, EDU_PACKAGES, type EduPackage, type MyPackages } from "@ogc/contracts";
import { withTenant, type Db } from "../db.js";
import type { Api, Caller } from "../server.js";

export function registerPackages(
  app: Api,
  db: Db,
  platform: { orgId: string; orgName: string } | undefined,
  isPlatformAdmin: (ctx: Caller["ctx"]) => boolean,
): { packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]> } {
  const cache = new Map<string, { at: number; packages: EduPackage[]; maxLearners: number | null }>();
  async function load(orgId: string, requestId: string) {
    if (!platform) return { packages: DEFAULT_PACKAGES, maxLearners: null };
    const hit = cache.get(orgId);
    if (hit && Date.now() - hit.at < 60_000) return hit;
    const row = await withTenant(
      db,
      { orgId: platform.orgId, principalId: "packages", requestId },
      (tx) =>
        tx
          .selectFrom("org_package")
          .select(["packages", "max_learners"])
          .where("customer_org", "=", orgId)
          .executeTakeFirst(),
    );
    const v = {
      at: Date.now(),
      packages: (row?.packages?.length ? row.packages : DEFAULT_PACKAGES) as EduPackage[],
      // K12-MB-3a: the school's own learner limit (null = its package's)
      maxLearners: row?.max_learners ?? null,
    };
    cache.set(orgId, v);
    return v;
  }
  const packagesOf = async (orgId: string, requestId: string) => (await load(orgId, requestId)).packages;

  app.secured("GET", "/v1/me/packages", async (caller): Promise<MyPackages> => {
    const v = await load(caller.ctx.orgId, caller.requestId);
    return { packages: v.packages, maxLearners: v.maxLearners };
  });

  app.secured("PUT", "/v1/platform/orgs/:id/packages", async (caller, req) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const b = z
      .object({
        packages: z.array(z.enum(EDU_PACKAGES as [EduPackage, ...EduPackage[]])).min(1).max(4),
        // K12-MB-3a: the school's own learner limit (null = the package's; left out = unchanged)
        maxLearners: z.number().int().min(1).max(5000).nullable().optional(),
      })
      .strict()
      .safeParse(req.body ?? null);
    type R = { ok: true; packages: EduPackage[]; maxLearners?: number | null } | { ok: false; reason: string };
    await caller.write<R>("PUT /v1/platform/orgs/:id/packages", { id, body: req.body ?? null }, async (tx) => {
      const deny = (status: number, reason: string) => ({
        status,
        body: { ok: false as const, reason },
        audit: { action: "platform:packages", resource: { org: id }, outcome: "denied" as const, reason },
      });
      if (!platform || caller.ctx.orgId !== platform.orgId || !isPlatformAdmin(caller.ctx))
        return deny(403, "not_platform_admin");
      if (!z.string().uuid().safeParse(id).success || id === platform.orgId) return deny(422, "invalid");
      if (!b.success) return deny(422, "invalid");
      const packages = [...new Set(b.data.packages)];
      const own = b.data.maxLearners;
      const now = new Date(caller.now());
      await tx
        .insertInto("org_package")
        .values({
          org_id: caller.ctx.orgId,
          customer_org: id,
          packages,
          max_learners: own ?? null,
          updated_by: caller.ctx.principalId,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc.columns(["org_id", "customer_org"]).doUpdateSet({
            packages,
            ...(own !== undefined ? { max_learners: own } : {}),
            updated_by: caller.ctx.principalId,
            updated_at: now,
          }),
        )
        .execute();
      cache.delete(id);
      return {
        status: 200,
        body: { ok: true as const, packages, ...(own !== undefined ? { maxLearners: own } : {}) },
        audit: {
          action: "platform:packages",
          resource: { org: id },
          outcome: "allowed" as const,
          after: { packages, ...(own !== undefined ? { maxLearners: own } : {}) },
        },
      };
    });
  });

  return { packagesOf };
}
