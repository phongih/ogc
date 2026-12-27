import { describe, expect, it } from "vitest";
import { PolicyRule, POLICY_CATALOG } from "@ogc/contracts";
import { STAFF_ROLES, rolesPolicy } from "@ogc/contracts";

describe("AR-2 staff roles", () => {
  it("every role names catalogue actions; a scoped role's actions take a center", () => {
    for (const r of STAFF_ROLES)
      for (const a of r.actions) {
        const c = POLICY_CATALOG.find((x) => x.action === a);
        expect(c, `${r.key}: ${a}`).toBeTruthy();
        if (r.scoped) expect(c!.criteria).toContain("centerId");
      }
  });
  it("no role = Basic; School Admin lifts; roles give the union, the same set the same name", () => {
    expect(rolesPolicy([])).toEqual({ name: "Basic (no staff access)", rules: [] });
    expect(rolesPolicy(["front_desk", "school_admin"]).rules).toBeNull();
    const a = rolesPolicy(["front_desk", "finance_manager"]);
    expect(a).toEqual(rolesPolicy(["finance_manager", "front_desk", "front_desk"]));
    expect(a.rules!.map((r) => r.action)).toEqual([
      "billing:manage",
      "forecast:manage",
      "forecast:view",
      "makeup:manage",
      "students:view",
    ]);
    for (const r of a.rules!) expect(PolicyRule.safeParse(r).success).toBe(true);
    const c = rolesPolicy(["campus_coordinator", "front_desk"], ["c2", "c1"]);
    expect(c.rules!.find((r) => r.action === "schedule:manage")?.criteria).toEqual({
      centerId: ["c1", "c2"],
    });
    expect(c.rules!.find((r) => r.action === "students:view")?.criteria).toBeUndefined();
    expect(
      rolesPolicy(
        STAFF_ROLES.filter((r) => r.key !== "school_admin").map((r) => r.key),
        ["c1"],
      ).name.length,
    ).toBeLessThanOrEqual(100);
  });
});
