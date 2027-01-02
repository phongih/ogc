/*
 * AR-0 (owner 27/12, design doc OGC_Vai_tro_bo_phan_va_phan_quyen §4): what each secured route asks
 * of a staff member whose access IIOS narrows (a department role, or "Basic" — no rule at all).
 *
 * Many routes check only `role === "staff"`; a narrowing policy would not reach them. This table
 * gives every route a requirement, and the secured wrapper enforces it for narrowed staff, before
 * the handler runs. A route the table does not know is refused (fail-closed), and a test makes sure
 * every secured route has an entry. Staff without a policy (state "none") keep their access as
 * before; teachers, guardians and learners are not touched (their routes keep their own checks).
 *
 * Requirements:
 *  - "basic":    any staff member (own profile, own appearance, avatars, the school's branding);
 *  - "self":     the handler alone decides with a check that is not the staff role (platform
 *                administrators, IIOS org admins, a person's own records);
 *  - "academic": the school's administrators (school:manage) or an academic position (academic
 *                manager, coordinator, QA); the handler narrows further (academicScope);
 *  - actions:    one of these catalog actions (the policy has a rule for it; centers are checked
 *                by the handler as before).
 */
import type { PolicyAction } from "@ogc/contracts";

export type RouteNeed = "basic" | "self" | "academic" | PolicyAction[];

/** First match wins; `m` is a method regex, `p` a path regex over the route as registered. */
const RULES: { m?: RegExp; p: RegExp; need: RouteNeed }[] = [
  // ── the person's own ─────────────────────────────────────────────────────────────────────
  { m: /^POST$/, p: /^\/v1\/me\/subscription\/checkout$/, need: ["school:manage"] },
  { p: /^\/v1\/me(\/|$)/, need: "basic" },
  { p: /^\/v1\/iios\/status$/, need: "basic" },
  { p: /^\/v1\/(avatars|branding)(\/|$)/, need: "basic" },
  { m: /^GET$/, p: /^\/v1\/mascot$/, need: "basic" },
  { p: /^\/v1\/mascot$/, need: ["brand:manage"] },
  { p: /^\/v1\/appearance\/org$/, need: ["brand:manage"] },
  { p: /^\/v1\/appearance(\/|$)/, need: "basic" },
  { p: /^\/v1\/identity\//, need: "self" },
  // ── decided elsewhere (platform administrators, IIOS org admins) ──────────────────────────
  { p: /^\/v1\/(platform|business)(\/|$)/, need: "self" },
  { p: /^\/v1\/access(\/|$)/, need: "self" },
  // ── members, consent, guardians ───────────────────────────────────────────────────────────
  { m: /^GET$/, p: /^\/v1\/admin\/members$/, need: ["students:view"] },
  { p: /^\/v1\/admin\//, need: ["center:setup"] },
  { p: /^\/v1\/consent$/, need: ["students:view"] },
  // ── operations ────────────────────────────────────────────────────────────────────────────
  { p: /^\/v1\/setup(\/|$)/, need: ["center:setup"] },
  { p: /^\/v1\/schedule$/, need: ["schedule:manage"] },
  { m: /^GET$/, p: /^\/v1\/sessions\/:id\/attendance$/, need: ["students:view"] },
  { p: /^\/v1\/sessions\//, need: ["schedule:manage"] },
  {
    m: /^GET$/,
    p: /^\/v1\/classes\/:id\/(info|sessions|attendance-summary|attendance-grid|period-attendance|units|tasks)$/,
    need: ["students:view"],
  },
  { p: /^\/v1\/classes\/:id\/course$/, need: "academic" },
  // K12-3a: a class's gradebook (personal data; the API checks teachers and academic roles)
  { m: /^GET$/, p: /^\/v1\/classes\/:id\/gradebook$/, need: "academic" },
  // K12-3c: a class's term grades (the API checks teachers and academic roles)
  { p: /^\/v1\/classes\/:id\/term-grades$/, need: "academic" },
  { p: /^\/v1\/classes\/:id\/gdpt-(marks|mode)$/, need: "academic" },
  { p: /^\/v1\/classes\/:id\/report-atl$/, need: "academic" },
  // CP-3: linking a class's tasks to units and criteria (the class's teachers, coordinators, Subject Leads)
  { m: /^POST$/, p: /^\/v1\/classes\/:id\/tasks(\/|$)/, need: "academic" },
  { p: /^\/v1\/classes\//, need: ["schedule:manage"] },
  { p: /^\/v1\/makeups(\/|$)/, need: ["makeup:manage"] },
  { p: /^\/v1\/excuses(\/|$)/, need: ["makeup:manage"] },
  { p: /^\/v1\/(attendance|dashboard|students|learners|teaching)(\/|$)/, need: ["students:view"] },
  { p: /^\/v1\/(letters|notify)(\/|$)/, need: ["students:view"] },
  // K12-4a: the contact book (the handler narrows to the learners the caller reaches)
  { p: /^\/v1\/contact-book(\/|$)/, need: ["students:view"] },
  // CH-1: staff chat — every staff member (membership decides what they read)
  { p: /^\/v1\/chat(\/|$)/, need: "basic" },
  // CH-1b: chat file chunks ride under the Portfolio's nginx block (the handler checks the author)
  { p: /^\/v1\/portfolio\/files\/chat\//, need: "basic" },
  // PTC-1: parent–teacher conferences (the handler decides: manager, front desk, teacher, family)
  { p: /^\/v1\/conferences(\/|$)/, need: ["students:view"] },
  // K12-4b: conduct (the handler narrows to the learners the caller reaches)
  { p: /^\/v1\/conduct(\/|$)/, need: ["students:view"] },
  // K12-4c: awards (titles, achievements, house points; the handler narrows further)
  { p: /^\/v1\/awards(\/|$)/, need: ["students:view"] },
  // SP-1: a learner's profile (the handler decides the side: school or family)
  { p: /^\/v1\/student-profile(\/|$)/, need: ["students:view"] },
  { p: /^\/v1\/portfolio\/settings$/, need: "academic" },
  { p: /^\/v1\/ib-manager(\/|$)/, need: "academic" },
  { p: /^\/v1\/ib-core(\/|$)/, need: ["students:view"] },
  { p: /^\/v1\/ib-projects(\/|$)/, need: ["students:view"] },
  { p: /^\/v1\/portfolio(\/|$)/, need: ["students:view"] },
  // K12-4d: school fees (billing:manage proposes; an org admin decides)
  { p: /^\/v1\/school-fees(\/|$)/, need: ["billing:manage"] },
  { p: /^\/v1\/live(\/|$)/, need: ["students:view"] },
  { p: /^\/v1\/(mission-reviews|speaking-reviews)(\/|$)/, need: ["students:view"] },
  // ── departments ───────────────────────────────────────────────────────────────────────────
  { p: /^\/v1\/admissions(\/|$)/, need: ["admissions:manage"] },
  { p: /^\/v1\/billing(\/|$)/, need: ["billing:manage"] },
  { p: /^\/v1\/growth(\/|$)/, need: ["growth:manage"] },
  { p: /^\/v1\/partners(\/|$)/, need: ["partners:manage"] },
  { p: /^\/v1\/brand(\/|$)/, need: ["brand:manage"] },
  // WS-3: event registrations are admissions data too (design doc §6)
  {
    p: /^\/v1\/site\/(events\/[^/]+\/registrations|registrations\/[^/]+)$/,
    need: ["brand:manage", "admissions:manage"],
  },
  // WS-5: writers (brand:manage) and publishers (site:publish); the handlers tell them apart
  { p: /^\/v1\/site(\/|$)/, need: ["brand:manage", "site:publish"] },
  { p: /^\/v1\/catalog(\/|$)/, need: ["brand:manage"] },
  { p: /^\/v1\/workforce(\/|$)/, need: ["workforce:manage"] },
  { p: /^\/v1\/engine(\/|$)/, need: ["engine:manage"] },
  { p: /^\/v1\/rewards(\/|$)/, need: ["rewards:manage"] },
  // ── courses ───────────────────────────────────────────────────────────────────────────────
  { p: /^\/v1\/courses\/:ref\/showcase$/, need: ["brand:manage"] },
  { p: /^\/v1\/courses\/:ref\/assignments(\/|$)/, need: ["courses:link"] },
  { p: /^\/v1\/courses\/:ref\/units\/:id\/comments$/, need: "academic" },
  // reading the library: authors, and those who link courses to classes
  { m: /^GET$/, p: /^\/v1\/courses(\/:ref)?$/, need: ["courses:author", "courses:link"] },
  { p: /^\/v1\/courses(\/|$)/, need: ["courses:author"] },
  { m: /^GET$/, p: /^\/v1\/class-courses\/:id\/progress$/, need: ["students:view"] },
  { p: /^\/v1\/class-courses(\/|$)/, need: ["courses:link"] },
  { m: /^GET$/, p: /^\/v1\/media(\/|$)/, need: ["courses:author", "brand:manage"] },
  { p: /^\/v1\/media(\/|$)/, need: ["brand:manage"] },
  // ── the K-12 school ───────────────────────────────────────────────────────────────────────
  { p: /^\/v1\/school\/managebac(\/|$)/, need: ["school:manage"] },
  { p: /^\/v1\/school\/(students\/:id\/photo|guardians\/:id\/phone)$/, need: ["students:view"] },
  { p: /^\/v1\/school(\/|$)/, need: "academic" },
  // routes the pipeline tests register (none in production): their handlers decide
  { p: /^\/v1\/test\//, need: "self" },
];

/** The requirement of a route ("METHOD /url" as registered), or null when the table has none. */
export function routeNeed(method: string, url: string): RouteNeed | null {
  for (const r of RULES) if ((!r.m || r.m.test(method)) && r.p.test(url)) return r.need;
  return null;
}
