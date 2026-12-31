import { z } from "zod";
import type { IiosGrantedContext } from "./iiosContext.js";

/*
 * Access policy — ADDITIVE, SYNTHETIC, mock only. Pattern taken from HealthcareOS HCOS-F2.
 * Since OGC-ADR-039 step 2 the policies live in IIOS (mock); these are the shared shapes.
 *
 * Owner decisions (22/11):
 *  - OGC does NOT create, lock or delete accounts: people and their memberships come from the
 *    organization (EduOS / IIOS, mock here). OGC only lists them read-only and lets an Org Admin
 *    attach an access policy to a membership;
 *  - a policy ONLY NARROWS what the role already allows, never grants more:
 *      effective = role permissions ∩ policy;
 *      no policy → the role's normal access (unchanged behaviour);
 *      with a policy → an action is allowed only if some rule for that action has every
 *      condition matching;
 *  - fail-closed: a policy that is missing or retired leaves that membership with NO access;
 *  - only the Org Admin manages policies, and never their own: an admin cannot attach / detach a
 *    policy on their own membership, nor revise / retire a policy that restricts themselves;
 *  - the action catalog is CLOSED: unknown actions, conditions or fields are refused on save.
 * Every create / revise / retire appends a version (who, when, which rules) — never edited.
 */

export const PolicyAction = z.enum([
  "schedule:manage",
  "makeup:manage",
  "center:setup",
  "engine:manage",
  "attendance:mark",
  "rewards:manage",
  "growth:manage",
  "billing:manage",
  "admissions:manage",
  "students:view",
  "workforce:manage",
  "forecast:view",
  "forecast:manage",
  "partners:manage",
  "courses:link",
  "courses:author",
  "brand:manage",
  "site:publish",
  "school:manage",
]);
export type PolicyAction = z.infer<typeof PolicyAction>;

export const CriterionKey = z.enum(["centerId", "sessionRole"]);
export type CriterionKey = z.infer<typeof CriterionKey>;

export const SessionRole = z.enum(["owner", "substitute"]);
export type SessionRole = z.infer<typeof SessionRole>;

export const ReadonlyField = z.enum(["classTeacher", "substitute", "actions"]);
export type ReadonlyField = z.infer<typeof ReadonlyField>;

export interface CatalogEntry {
  action: PolicyAction;
  description: string;
  roles: ("staff" | "teacher")[]; // which roles hold this permission to begin with
  criteria: CriterionKey[];
  readonlyFields: ReadonlyField[];
}

export const POLICY_CATALOG: CatalogEntry[] = [
  {
    action: "schedule:manage",
    description:
      "Reschedule, cancel (with a replacement) and add sessions; assign class teachers and substitutes",
    roles: ["staff"],
    criteria: ["centerId"],
    readonlyFields: ["classTeacher", "substitute"],
  },
  {
    action: "makeup:manage",
    description: "Arrange make-ups: join another class, open a make-up session, assign self-study",
    roles: ["staff"],
    criteria: ["centerId"],
    readonlyFields: [],
  },
  {
    action: "center:setup",
    description: "Set up a new center in the organization (wizard)",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "engine:manage",
    description: "Enable / pause Decision Engine rules and tune them",
    roles: ["staff"],
    criteria: [],
    readonlyFields: ["actions"],
  },
  {
    action: "rewards:manage",
    description: "Tune gamification: reward XP, badge thresholds, the class leaderboard",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "growth:manage",
    description:
      "Referral program: move leads through the funnel, confirm rewards, tune the program",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "billing:manage",
    description:
      "Billing: propose fee lines, issue invoices, record payments, void unpaid invoices (an Org Admin approves fee lines)",
    roles: ["staff"],
    criteria: ["centerId"],
    readonlyFields: [],
  },
  {
    action: "admissions:manage",
    description:
      "Admissions: add leads, assign counselors, move stages, log activities, tune the lead score",
    roles: ["staff"],
    criteria: ["centerId"],
    readonlyFields: [],
  },
  {
    action: "students:view",
    description:
      "Current Students: see enrolled learners' care level with its evidence (teachers: own classes only)",
    roles: ["staff", "teacher"],
    criteria: ["centerId"],
    readonlyFields: [],
  },
  {
    action: "workforce:manage",
    description: "Workforce: set each teacher's target hours and the load thresholds",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "forecast:view",
    description:
      "Business forecast: 3 / 6 / 9 / 12 months vs last year (money figures need billing access too)",
    roles: ["staff"],
    criteria: ["centerId"],
    readonlyFields: [],
  },
  {
    action: "forecast:manage",
    description:
      "Business forecast: save the cost figures and the three scenarios (conservative / base / optimistic)",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "partners:manage",
    description:
      "Partner commissions: refer leads to partner centers, record enrolments, rejections and payments (an Org Admin approves)",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "courses:link",
    description:
      "Class courses: link a course to a class (or reject a teacher's proposal), unlink, set weekly prep hours",
    roles: ["staff"],
    criteria: ["centerId"],
    readonlyFields: [],
  },
  {
    action: "courses:author",
    description:
      "Course Studio: write courses (a teacher their own, staff every course of the org); staff also approve another person's course for publication",
    roles: ["staff", "teacher"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "brand:manage",
    description:
      "Brand profile: edit the organization's public profile, claim its badges, verify or withdraw badges claimed by someone else",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "site:publish",
    description:
      "Website: publish pages, news and events another person sent for review, or ask for changes; hide pages; change the menu, footer, settings and news categories",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "school:manage",
    description:
      "K-12 school: programmes and grades, school years, subjects, enrolment, homerooms and advisors, subject classes, year-end promotion",
    roles: ["staff"],
    criteria: [],
    readonlyFields: [],
  },
  {
    action: "attendance:mark",
    description: "Mark attendance for a session (as the class teacher or as its substitute)",
    roles: ["teacher"],
    criteria: ["sessionRole"],
    readonlyFields: [],
  },
];

export const CRITERION_LABEL: Record<CriterionKey, string> = {
  centerId: "center",
  sessionRole: "as",
};
export const READONLY_LABEL: Record<ReadonlyField, string> = {
  classTeacher: "class teacher",
  substitute: "substitute",
  actions: "rule actions",
};

export const PolicyRule = z.object({
  action: PolicyAction,
  criteria: z
    .object({
      centerId: z.array(z.string()).min(1).optional(),
      sessionRole: z.array(SessionRole).min(1).optional(),
    })
    .strict()
    .optional(),
  readonlyFields: z.array(ReadonlyField).optional(),
});
export type PolicyRule = z.infer<typeof PolicyRule>;

export const PolicyStatus = z.enum(["active", "retired"]);
export type PolicyStatus = z.infer<typeof PolicyStatus>;

export const PolicyVersion = z.object({
  version: z.number().int().min(1),
  status: PolicyStatus,
  description: z.string().nullable(),
  rules: z.array(PolicyRule),
  changedBy: z.string(), // display name of the admin
  changedAt: z.string(),
  change: z.enum(["created", "revised", "retired"]),
});
export type PolicyVersion = z.infer<typeof PolicyVersion>;

export const AccessPolicy = z.object({
  id: z.string(),
  orgId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  status: PolicyStatus,
  rules: z.array(PolicyRule),
  version: z.number().int().min(1),
  updatedAt: z.string(),
  inUse: z.number().int(), // memberships using it
  restrictsYou: z.boolean(),
  history: z.array(PolicyVersion),
});
export type AccessPolicy = z.infer<typeof AccessPolicy>;

export const MembershipRole = z.enum(["admin", "staff", "teacher", "learner", "guardian"]);
export type MembershipRole = z.infer<typeof MembershipRole>;

export const Membership = z.object({
  principalId: z.string(), // IIOS principal (OGC-ADR-039: members are identified by IIOS)
  displayName: z.string(),
  role: MembershipRole.nullable(), // null: in the organization but no OGC role — can use nothing
  policyId: z.string().nullable(),
  policyName: z.string().nullable(),
  canHavePolicy: z.boolean(), // admin / staff / teacher
  isYou: z.boolean(),
});
export type Membership = z.infer<typeof Membership>;

export interface AccessStats {
  members: number;
  staffAndTeachers: number;
  privileged: number; // Org Admins
  restricted: number; // memberships with a policy
  noRole: number;
}

export interface AccessAdminView {
  orgId: string;
  orgName: string;
  stats: AccessStats;
  policies: AccessPolicy[];
  memberships: Membership[];
  centers: { id: string; name: string }[]; // values for the centerId condition
}

export const PolicyRefusal = z.enum([
  "not_admin",
  "not_found",
  "invalid", // see `detail` (+ `path`)
  "name_taken",
  "stale", // expectedVersion is not the current version
  "retired", // a retired policy is final
  "in_use", // cannot retire while memberships use it
  "self", // cannot change your own membership, or a policy that restricts you
  "not_applicable", // learners / guardians / no-role memberships take no policy
]);
export type PolicyRefusal = z.infer<typeof PolicyRefusal>;

export type PolicyResult =
  | { ok: true; view: AccessAdminView }
  | { ok: false; reason: PolicyRefusal; detail?: string; path?: string };

export interface PolicyInput {
  name: string;
  description?: string | null;
  rules: PolicyRule[];
}

/** What the signed-in persona's own policy leaves them (UI hints; adapters enforce). */
export interface MyAccess {
  policyName: string | null; // null: not restricted
  failedClosed: boolean; // policy missing / retired → nothing allowed
  allowed: Record<PolicyAction, boolean>; // at least one matching rule could apply
  centers: Partial<Record<PolicyAction, string[] | "any">>; // centerId scope per action
  readonly: Partial<Record<PolicyAction, ReadonlyField[]>>;
}

/*
 * OGC-ADR-039 step 2: policies are stored and decided by IIOS (`IiosPolicyAdminPort` in
 * iiosContext.ts). OGC keeps only this read: what the signed-in persona's GRANTED narrowing leaves
 * them, as UI hints. Adapters enforce through `authorize()`.
 */
export interface MyAccessPort {
  myAccess(viewer: IiosGrantedContext): Promise<MyAccess>;
}

/*
 * AR-1 (owner 27/12): role policies — OGC computes a staff member's rules from their department
 * roles and asks IIOS to attach them (IIOS decides who may, and stores them). "Basic" is the policy
 * with no rule: a new staff member starts there until a role is given.
 */
export const BASIC_POLICY = { name: "Basic (no staff access)", rules: [] as PolicyRule[] } as const;
export type RolePolicyResult =
  | { ok: true; policyRef: string | null; version: number | null }
  | {
      ok: false;
      reason: "not_admin" | "not_found" | "self" | "not_applicable" | "invalid";
      detail?: string;
    };
