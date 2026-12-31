/*
 * AR-2 (owner 27/12, design doc OGC_Vai_tro_bo_phan_va_phan_quyen §2.2, approved): department roles.
 * A staff member holds any number of roles; their access is the union of the roles' actions. OGC
 * computes the rules and asks IIOS to attach them (AR-1); IIOS decides who may, and stores them.
 *  - no role at all: "Basic" (no staff action) — where a new staff member starts;
 *  - School Admin: the staff role's full access (the policy is lifted);
 *  - no row (a staff member from before AR-2): full access until the administrator assigns roles.
 * Roles of departments without a module yet (events, CCA coaching, library) give no action for now.
 */
import { BASIC_POLICY, type PolicyAction, type PolicyRule } from "./accessPolicy.js";

export interface StaffRole {
  key: string;
  label: string;
  department: string;
  actions: PolicyAction[];
  /** the role is limited to the campuses (centers) it is given */
  scoped?: boolean;
}

export const STAFF_ROLES: StaffRole[] = [
  { key: "school_admin", label: "School Admin", department: "Leadership / IT", actions: [] },
  {
    key: "admissions_manager",
    label: "Admissions Manager",
    department: "Admissions",
    actions: ["admissions:manage", "students:view", "forecast:view", "growth:manage"],
  },
  {
    key: "admissions_counselor",
    label: "Admissions Counselor",
    department: "Admissions",
    actions: ["admissions:manage"],
  },
  {
    key: "finance_manager",
    label: "Finance Manager",
    department: "Finance",
    actions: ["billing:manage", "forecast:view", "forecast:manage", "students:view"],
  },
  {
    key: "front_desk",
    label: "Front Desk",
    department: "Front office",
    actions: ["students:view", "makeup:manage"],
  },
  {
    key: "operations_manager",
    label: "Operations Manager",
    department: "Operations",
    actions: ["center:setup", "schedule:manage", "makeup:manage", "students:view", "engine:manage"],
  },
  {
    key: "campus_coordinator",
    label: "Campus Coordinator",
    department: "Operations",
    actions: ["schedule:manage", "makeup:manage", "students:view"],
    scoped: true,
  },
  { key: "event_coordinator", label: "Event Coordinator", department: "Events", actions: [] },
  {
    key: "marketing_manager",
    label: "Marketing Manager",
    department: "Marketing",
    actions: [
      "growth:manage",
      "brand:manage",
      "site:publish",
      "partners:manage",
      "admissions:manage",
    ],
  },
  {
    key: "marketing_content",
    label: "Marketing Content",
    department: "Marketing",
    actions: ["brand:manage"],
  },
  { key: "hr_manager", label: "HR Manager", department: "HR", actions: ["workforce:manage"] },
  {
    key: "cca_manager",
    label: "CCA Manager",
    department: "CCA (co-curricular)",
    actions: ["students:view", "rewards:manage"],
  },
  { key: "cca_coach", label: "CCA Coach", department: "CCA (co-curricular)", actions: [] },
  { key: "librarian", label: "Librarian", department: "Library", actions: [] },
  {
    key: "course_admin",
    label: "Curriculum / Course admin",
    department: "Academic",
    actions: ["courses:author", "courses:link"],
  },
];

const byKey = new Map(STAFF_ROLES.map((r) => [r.key, r]));
export const isStaffRole = (k: string) => byKey.has(k);

/**
 * The policy for a set of roles: null rules = the staff role's full access (School Admin).
 * An action given unscoped by one role is unscoped; given only by scoped roles, it is limited to
 * `centers`. Roles are sorted, so the same set always gives the same policy (shared in IIOS).
 */
export function rolesPolicy(
  roles: string[],
  centers: string[] = [],
): { name: string; rules: PolicyRule[] | null } {
  const keys = [...new Set(roles.filter(isStaffRole))].sort();
  if (keys.includes("school_admin")) return { name: "Roles: School Admin", rules: null };
  if (!keys.length) return { name: BASIC_POLICY.name, rules: [] };
  const open = new Set<PolicyAction>();
  const scoped = new Set<PolicyAction>();
  for (const k of keys) {
    const r = byKey.get(k)!;
    for (const a of r.actions) (r.scoped && centers.length ? scoped : open).add(a);
  }
  const rules: PolicyRule[] = [];
  for (const a of [...open].sort()) rules.push({ action: a });
  for (const a of [...scoped].sort())
    if (!open.has(a)) rules.push({ action: a, criteria: { centerId: [...centers].sort() } });
  const labels = keys.map((k) => byKey.get(k)!.label).join(" + ");
  const where = scoped.size ? ` @ ${[...centers].sort().join(",")}` : "";
  let name = `Roles: ${labels}${where}`;
  if (name.length > 100) {
    // a short, stable name for a long set (the same set, the same name)
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    name = `${name.slice(0, 88)} #${h.toString(36)}`;
  }
  return { name, rules };
}

/** A staff member's access as the Members page shows it. */
export interface StaffAccessRow {
  principalId: string;
  name: string;
  /** admin: an org admin (never narrowed); legacy: from before roles (full access);
   *  basic: no role; roles: their roles; school_admin: full access by role */
  state: "admin" | "legacy" | "basic" | "roles" | "school_admin";
  roles: string[];
  centers: string[];
  updatedBy: string | null;
  updatedAt: string | null;
}
export interface StaffAccessView {
  roles: StaffRole[];
  centers: { id: string; name: string }[];
  staff: StaffAccessRow[];
}
