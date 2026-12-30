/*
 * K12-MB-1 (OGC-ADR-090): ManageBac API v2p3, read-only. GET only, /v2p3/ paths only, the token in
 * the `auth-token` header, paced, 429 back-off. Shapes as the probe found them on a real school
 * (ops/managebac/probe.mjs): lists may come grouped by programme code; years do not carry their
 * programme; a calendar gives the school days and the weekdays off, holidays are the gaps.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export const MB_HOSTS = [
  "api.managebac.com",
  "api.managebac.cn",
  "api.us.managebac.com",
  "api.managebac.us",
] as const;
export type MbHost = (typeof MB_HOSTS)[number];

export class MbError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface MbClient {
  get(path: string): Promise<any>;
}

export function mbClient(
  host: MbHost,
  token: string,
  fetchFn: typeof fetch = fetch,
  pauseMs = 250,
  /** a time (ms since epoch) no call may run past: the caller's answer must beat the proxy */
  deadline?: number,
): MbClient {
  let calls = 0;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const left = () => (deadline === undefined ? 20_000 : Math.min(20_000, deadline - Date.now()));
  return {
    async get(path: string) {
      if (!path.startsWith("/v2p3/")) throw new Error(`refused path ${path}`);
      for (let attempt = 0; attempt < 5; attempt++) {
        if (calls++ && pauseMs) await sleep(pauseMs);
        if (left() < 500) throw new MbError(0, `${path.split("?")[0]} → out of time`);
        const res = await fetchFn(`https://${host}${path}`, {
          method: "GET",
          headers: { "auth-token": token, accept: "application/json" },
          signal: AbortSignal.timeout(left()),
        });
        if (res.status === 429) {
          const wait = Number(res.headers.get("retry-after")) * 1000 || 1000 * 2 ** attempt;
          if (wait > left()) throw new MbError(429, `${path.split("?")[0]} → rate limited`);
          await sleep(Math.min(wait, 20_000));
          continue;
        }
        if (res.status === 404) return null;
        if (!res.ok) throw new MbError(res.status, `${path.split("?")[0]} → HTTP ${res.status}`);
        return res.json();
      }
      throw new MbError(429, `${path.split("?")[0]} → still rate limited`);
    },
  };
}

/** A list however ManageBac shapes it: an array, or an object of arrays / items. */
export function listOf(v: any): any[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object")
    return Object.values(v).flatMap((x: any) =>
      Array.isArray(x) ? x : x && typeof x === "object" && !("id" in x) ? listOf(x) : [x],
    );
  return [];
}
/** A list grouped by programme code (`{ myp: [...], diploma: {academic_years: [...]} }`), flat, each with its code. */
export function groupedOf(v: any, inner: string): any[] {
  if (Array.isArray(v)) return v;
  if (!v || typeof v !== "object") return [];
  return Object.entries(v).flatMap(([code, x]: [string, any]) => {
    const list = Array.isArray(x)
      ? x
      : x?.[inner]
        ? listOf(x[inner])
        : x && typeof x === "object" && "id" in x
          ? [x]
          : listOf(x);
    return list.map((y: any) => ({ ...y, program_code: y.program_code ?? y.program ?? code }));
  });
}

async function pages(c: MbClient, path: string, key: string, max = 20): Promise<any[]> {
  const out: any[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= max; page++) {
    const d = await c.get(`${path}${sep}per_page=100&page=${page}`);
    if (!d) break;
    out.push(...listOf(d[key]));
    if (page >= (d.meta?.total_pages ?? 1)) break;
  }
  return out;
}

const DAY = 86_400_000;
/** Holiday runs of a calendar: school weekdays with no school date (a run crosses weekends). */
export function holidaysOf(cal: any): { from: string; to: string }[] {
  // no school date at all = a calendar not set up, not a year of holidays
  if (!cal?.start_date || !Array.isArray(cal.dates) || !cal.dates.length) return [];
  const taught = new Set<string>(cal.dates.map((d: any) => d.date));
  const off: Set<number> =
    Array.isArray(cal.days_off) &&
    cal.days_off.length &&
    cal.days_off.every((x: any) => Number.isInteger(x) && x >= 0 && x <= 6)
      ? new Set(cal.days_off)
      : new Set([0, 6]);
  const runs: { from: string; to: string }[] = [];
  let open: { from: string; to: string } | null = null;
  for (
    let t = Date.parse(`${cal.start_date}T00:00:00Z`);
    t <= Date.parse(`${cal.end_date}T00:00:00Z`);
    t += DAY
  ) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (off.has(new Date(t).getUTCDay())) continue;
    if (!taught.has(d)) {
      if (open) open.to = d;
      else runs.push((open = { from: d, to: d }));
    } else open = null;
  }
  return runs;
}

/** ManageBac programme code → OGC programme preset (owner 24/12: ps / ms / hs are MOET subjects). */
export const MB_PRESET: Record<string, string> = {
  ibpyp: "ib_pyp",
  pyp: "ib_pyp",
  ib_pyp: "ib_pyp",
  myp: "ib_myp",
  diploma: "ib_dp",
  ps: "gdpt_primary",
  ms: "gdpt_lower",
  hs: "gdpt_upper",
  // owner 24/12: AP is a programme of its own; ManageBac lists this year's AP courses under hs
  ap: "us_ap",
  cb_ap: "us_ap",
};

export const AP_COURSE = /(^|[\s(])AP([\s):]|$)/;
/**
 * The AP courses ManageBac keeps under "hs" become a programme "ap" with the same years, terms and
 * holidays as hs (ids prefixed "ap:"), so they can be imported into the school's AP programme.
 */
export function withAp(mb: MbStructure): MbStructure {
  const ap = mb.subjects.filter((x) => x.code === "hs" && AP_COURSE.test(x.name));
  if (!ap.length || mb.years.some((y) => y.code === "ap")) return mb;
  return {
    ...mb,
    programmes: [...mb.programmes, { code: "ap", name: "Advanced Placement" }],
    years: [
      ...mb.years,
      ...mb.years
        .filter((y) => y.code === "hs")
        .map((y) => ({
          ...y,
          id: `ap:${y.id}`,
          code: "ap",
          terms: y.terms.map((t) => ({ ...t, id: `ap:${t.id}` })),
        })),
    ],
    subjects: mb.subjects.map((x) => (ap.includes(x) ? { ...x, code: "ap" } : x)),
  };
}
const ALIAS: Record<string, string[]> = {
  ibpyp: ["ibpyp", "ib_pyp", "pyp"],
  pyp: ["pyp", "ibpyp", "ib_pyp"],
};

export interface MbStructure {
  school: string | null;
  programmes: { code: string; name: string }[];
  years: {
    id: string;
    code: string;
    name: string;
    startsOn: string;
    endsOn: string;
    terms: { id: string; name: string; startsOn: string; endsOn: string }[];
    holidays: { from: string; to: string }[];
  }[];
  subjects: { id: string; code: string; name: string; group: string }[];
}

/** The structure of the current and coming years (no person is read). */
export async function fetchStructure(c: MbClient, today: string): Promise<MbStructure> {
  const school = (await c.get("/v2p3/school"))?.school ?? {};
  const g0 = (await c.get("/v2p3/school/grades")) ?? {};
  const programmes = listOf(g0.school?.programs ?? g0.programs ?? g0.grades).map((p: any) => ({
    code: String(p.code ?? p.program_code ?? p.name),
    name: String(p.name ?? p.code),
  }));
  const y0 = (await c.get("/v2p3/school/academic-years?per_page=100&page=1")) ?? {};
  const years: MbStructure["years"] = [];
  for (const y of groupedOf(y0.academic_years, "academic_years")) {
    const endsOn = y.ends_on ?? y.end_date;
    const code = String(y.program_code);
    if (!endsOn || endsOn < today || !MB_PRESET[code]) continue;
    const cal = await c.get(
      `/v2p3/school/programs/${encodeURIComponent(code)}/academic-years/${y.id}/calendar`,
    );
    years.push({
      id: String(y.id),
      code,
      name: String(y.name).trim(),
      startsOn: y.starts_on ?? y.start_date,
      endsOn,
      terms: listOf(y.academic_terms).map((t: any) => ({
        id: String(t.id),
        name: String(t.name).replace(/\s+/g, " ").trim(),
        startsOn: t.starts_on,
        endsOn: t.ends_on,
      })),
      holidays: holidaysOf(cal?.calendar ?? cal),
    });
  }
  const subjects: MbStructure["subjects"] = [];
  for (const code of [...new Set(years.map((y) => y.code))]) {
    let list: any[] = [];
    let groups = new Map<string, string>();
    for (const alias of ALIAS[code] ?? [code]) {
      list = await pages(
        c,
        `/v2p3/school/programs/${encodeURIComponent(alias)}/subjects`,
        "subjects",
      );
      if (!list.length) continue;
      const g = await pages(
        c,
        `/v2p3/school/programs/${encodeURIComponent(alias)}/subject-groups`,
        "subject_groups",
      );
      groups = new Map(g.map((x: any) => [String(x.id), String(x.name)]));
      break;
    }
    for (const s of list) {
      if (s.enabled === false) continue;
      subjects.push({
        id: String(s.id),
        code,
        name: String(s.name ?? s.title ?? "")
          .replace(/\s+/g, " ")
          .trim(),
        group: groups.get(String(s.subject_group_id)) ?? "",
      });
    }
  }
  return { school: school.name ?? null, programmes, years, subjects };
}

/** What a token may do: the count of permissions, and how many of them write. */
export async function tokenCheck(c: MbClient) {
  const perms = await c.get("/v2p3/auth/permissions");
  const P = perms?.permissions ?? perms ?? {};
  const acts = (a: any): string[] =>
    Array.isArray(a)
      ? a.map((x) => (typeof x === "string" ? x : String(x?.action ?? x?.name ?? "?")))
      : a && typeof a === "object"
        ? Object.entries(a)
            .filter(([, v]) => v !== false)
            .map(([k]) => k)
        : typeof a === "string"
          ? [a]
          : [];
  const grants: string[] = Array.isArray(P)
    ? P.map((x: any) => (typeof x === "string" ? x : `${x?.resource ?? "?"}.${x?.action ?? "*"}`))
    : Object.entries(P).flatMap(([res, a]) => acts(a).map((x) => `${res}.${x}`));
  const writes = grants.filter((g) =>
    /\.(create|update|destroy|archive|unarchive|add|remove|bulk|upsert|set|send)/.test(g),
  );
  const school = (await c.get("/v2p3/school"))?.school?.name ?? null;
  return { grants: grants.length, writes: writes.length, school: school as string | null };
}

// ── K12-MB-2a: teachers, classes, year groups ─────────────────────────────────────────────────
export interface MbPeople {
  /** active teachers, without ManageBac's own service accounts */
  teachers: { id: string; email: string; name: string }[];
  classes: {
    id: string;
    name: string;
    code: string;
    gradeNumber: number | null;
    subjectId: string | null;
    startTerm: string | null;
    endTerm: string | null;
    /** the teacher on reports first */
    teachers: string[];
  }[];
  yearGroups: {
    id: string;
    name: string;
    code: string;
    gradeNumber: number | null;
    gradeLabel: string;
    homeroom: string[];
  }[];
  /** every subject of the school (id → name), to match classes whose subject id the per-programme lists lack */
  subjects: { id: string; name: string; code: string }[];
}

const num = (v: any) =>
  v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const idOf = (v: any) => (v === null || v === undefined || v === "" ? null : String(v));

/** Active teachers (ManageBac's staff list), without ManageBac's own service accounts. */
export async function fetchTeachers(c: MbClient): Promise<MbPeople["teachers"]> {
  return (await pages(c, "/v2p3/teachers?archived=0", "teachers"))
    .map((t: any) => ({
      id: String(t.id),
      email: String(t.email ?? "")
        .trim()
        .toLowerCase(),
      name: [t.first_name, t.last_name].filter(Boolean).join(" ").replace(/\s+/g, " ").trim(),
    }))
    .filter((t) => t.email && !t.email.endsWith("@managebac.com"));
}

export async function fetchPeople(c: MbClient): Promise<MbPeople> {
  const teachers = await fetchTeachers(c);
  const classes = (await pages(c, "/v2p3/classes?archived=false", "classes")).map((k: any) => {
    const ts = listOf(k.teachers).filter((t: any) => !t.teacher_archived);
    ts.sort((a: any, b: any) => Number(!!b.show_on_reports) - Number(!!a.show_on_reports));
    return {
      id: String(k.id),
      name: String(k.name ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      code: String(k.program_code ?? k.program ?? ""),
      gradeNumber: num(k.grade_number),
      subjectId: idOf(k.subject_id),
      startTerm: idOf(k.start_term_id),
      endTerm: idOf(k.end_term_id),
      teachers: ts.map((t: any) => String(t.teacher_id ?? t.id)),
    };
  });
  const yearGroups: MbPeople["yearGroups"] = [];
  for (const g of await pages(c, "/v2p3/year-groups", "year_groups")) {
    const a = await c.get(`/v2p3/year-groups/${g.id}/advisors`);
    const homeroom = listOf(a?.advisors ?? a?.year_group?.advisors ?? a)
      .filter((x: any) =>
        []
          .concat(x?.roles ?? x?.role ?? x?.abbreviation ?? [])
          .some((r: any) => /^(homeroom|hr)$/i.test(String(r))),
      )
      .map((x: any) => String(x.teacher_id ?? x.advisor_id ?? x.id));
    yearGroups.push({
      id: String(g.id),
      name: String(g.name ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      code: String(g.program_code ?? g.program ?? ""),
      gradeNumber: num(g.grade_number),
      gradeLabel: String(g.grade ?? g.grade_label ?? "").trim(),
      homeroom,
    });
  }
  const s0 = await c.get("/v2p3/school/subjects?per_page=500&page=1");
  const subjects = groupedOf(s0?.subjects, "subjects").map((x: any) => ({
    id: String(x.id),
    name: String(x.name ?? x.title ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    code: String(x.program_code ?? ""),
  }));
  return { teachers, classes, yearGroups, subjects };
}

// ── K12-MB-2b: a class's timetable ────────────────────────────────────────────────────────────
/** The enabled slots of the ManageBac year block that overlaps [from, to]. */
export function slotsOf(
  tt: any,
  from: string,
  to: string,
): { day: number; period: number; room: string | null }[] {
  const blocks = listOf(tt?.timetable?.academic_years ?? tt?.academic_years);
  const b =
    blocks.find((y: any) => (y.start_date ?? "") <= to && from <= (y.end_date ?? "9999")) ?? null;
  const out = new Map<string, { day: number; period: number; room: string | null }>();
  for (const s of listOf(b?.slots)) {
    if (s.enabled === false) continue;
    const day = Number(s.day);
    const period = Number(s.period);
    if (
      !Number.isInteger(day) ||
      !Number.isInteger(period) ||
      day < 1 ||
      day > 7 ||
      period < 1 ||
      period > 20
    )
      continue;
    const room =
      typeof s.location === "string" && s.location.trim() ? s.location.trim().slice(0, 40) : null;
    out.set(`${day}|${period}`, { day, period, room });
  }
  return [...out.values()];
}

/** The number of an OGC period's label ("Tiết 3", "Period 3", "P3", "3"), if any. */
export function periodNumber(label: string): number | null {
  const m = /(\d{1,2})\s*$/.exec(label.trim()) ?? /^\D*(\d{1,2})\b/.exec(label.trim());
  return m ? Number(m[1]) : null;
}

/** Placeholder periods from…to: 45 minutes from 07:30, 5 minutes apart (to be corrected by the school). */
export function placeholderPeriods(
  from: number,
  to: number,
): { label: string; startsAt: string; endsAt: string }[] {
  const hhmm = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const n = Math.min(Math.max(to - from + 1, 0), 16);
  return Array.from({ length: n }, (_, i) => {
    const start = 7 * 60 + 30 + i * 50;
    return { label: `Tiết ${from + i}`, startsAt: hhmm(start), endsAt: hhmm(start + 45) };
  });
}

/**
 * ManageBac's API numbers periods from 1; a programme set to "start period count from 0" shows
 * them one lower on screen (EduOS, class_attendance.js). The class attendance of a day says so in
 * `timetable.period_offset`; without it: 0 for the PYP, -1 for the others.
 */
export async function periodOffset(
  c: MbClient,
  classId: string,
  day: string,
  preset: string,
): Promise<number> {
  const fallback = preset === "ib_pyp" ? 0 : -1;
  try {
    const d = await c.get(`/v2p3/classes/${encodeURIComponent(classId)}/attendance/date/${day}`);
    const off = d?.timetable?.period_offset;
    return Number.isInteger(off) && off >= -1 && off <= 1 ? off : fallback;
  } catch {
    return fallback;
  }
}

// ── K12-MB-3b: students, parents and class memberships, one page at a time ─────────────────────
export type StageKind = "student" | "parent" | "membership";
export const STAGE_KINDS: StageKind[] = ["student", "parent", "membership"];
export interface MbStudent {
  id: string;
  name: string;
  email: string;
  birthday: string | null;
  gender: "male" | "female" | null;
  studentNo: string | null;
  code: string;
  gradeNumber: number | null;
  /** K12-MB-3c: the ManageBac avatar number (only the api.managebac.com/v2/avatars/<n> form) */
  photo?: string | null;
  /** IB-1: the advisors ManageBac holds per student (its teacher ids): homeroom, CAS, PP */
  advisors?: { homeroom?: string; cas?: string; pp?: string };
}
export interface MbParent {
  id: string;
  name: string;
  email: string;
  /** K12-MB-3c: the mobile number, digits (and a leading +) only */
  phone?: string | null;
  children: { id: string; relationship: string | null }[];
}
export interface MbMembership {
  classId: string;
  userId: string;
}
const cut = (v: any, n: number) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
/** Vietnamese order, as on the school's EduOS: last, middle, first. */
const fullName = (x: any) =>
  cut([x.last_name, x.middle_name, x.first_name].filter(Boolean).join(" "), 120);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** K12-MB-3c: only ManageBac's own avatar links (never a URL of any kind: no SSRF) */
export const MB_AVATAR = /^https:\/\/api\.managebac\.com\/v2\/avatars\/([0-9]{1,12})(?:[/?#]|$)/i;
/** a phone number kept as digits, with a leading + if it had one; 8–15 digits or nothing */
export function phoneOf(v: unknown): string | null {
  const s = String(v ?? "").trim();
  const digits = s.replace(/[^0-9]/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return (s.startsWith("+") ? "+" : "") + digits;
}

/** One page of a kind (200 rows): the rows kept (active only), and how many pages there are. */
export async function stagePage(
  c: MbClient,
  kind: StageKind,
  page: number,
): Promise<{ rows: { extId: string; data: unknown }[]; totalPages: number }> {
  const path =
    kind === "student"
      ? "/v2p3/students?status=active"
      : kind === "parent"
        ? "/v2p3/parents?archived=0"
        : "/v2p3/memberships?users=active";
  const d = await c.get(`${path}&per_page=200&page=${page}`);
  const totalPages = Math.max(1, Number(d?.meta?.total_pages ?? 1) || 1);
  const key = kind === "student" ? "students" : kind === "parent" ? "parents" : "memberships";
  const list = listOf(d?.[key]);
  const rows: { extId: string; data: unknown }[] = [];
  for (const x of list) {
    if (kind === "student") {
      if (x.archived) continue;
      const g = String(x.gender ?? "").toLowerCase();
      const s: MbStudent = {
        id: String(x.id),
        name: fullName(x),
        email: cut(x.email, 254).toLowerCase(),
        birthday: DATE.test(String(x.birthday ?? "")) ? String(x.birthday) : null,
        gender: g === "male" ? "male" : g === "female" ? "female" : null,
        studentNo: cut(x.student_id ?? x.identifier, 40) || null,
        code: String(x.program_code ?? x.program ?? ""),
        gradeNumber: num(x.class_grade_number ?? x.grade_number),
        photo: MB_AVATAR.exec(String(x.photo_url ?? "").trim())?.[1] ?? null,
        advisors: Object.fromEntries(
          (
            [
              ["homeroom", x.homeroom_advisor_id],
              ["cas", x.cas_advisor_id],
              ["pp", x.pp_advisor_id],
            ] as const
          ).flatMap(([k, v]) => (/^[0-9]{1,12}$/.test(String(v ?? "")) ? [[k, String(v)]] : [])),
        ),
      };
      if (s.name) rows.push({ extId: s.id, data: s });
    } else if (kind === "parent") {
      if (x.archived) continue;
      const p: MbParent = {
        id: String(x.id),
        name: fullName(x),
        email: cut(x.email, 254).toLowerCase(),
        phone: phoneOf(x.mobile_phone_number ?? x.phone_number),
        children: listOf(x.children).map((k: any) => ({
          id: String(k.id ?? k.student_id),
          relationship: cut(k.relationship?.name ?? k.relationship, 40) || null,
        })),
      };
      if (p.name && p.children.length) rows.push({ extId: p.id, data: p });
    } else {
      if (String(x.role ?? "").toLowerCase() !== "student") continue;
      const m: MbMembership = { classId: String(x.class_id), userId: String(x.user_id) };
      if (m.classId && m.userId) rows.push({ extId: `${m.classId}:${m.userId}`, data: m });
    }
  }
  return { rows, totalPages };
}

// ── K12-MB-3c: a student's photo, fetched from ManageBac when a staff member opens it ───────────
const PHOTO_TTL = 3_600_000;
const PHOTO_MAX = 400;
const PHOTO_BYTES = 10 * 1024 * 1024;
const photoCache = new Map<string, { at: number; v: { type: string; data: Buffer } | null }>();
// a page of 30 students opens 30 photos at once: ManageBac sees 4 at a time
let photoBusy = 0;
const photoWaiting: (() => void)[] = [];
const photoSlot = async () => {
  if (photoBusy >= 4) await new Promise<void>((ok) => photoWaiting.push(ok));
  photoBusy++;
};
const photoDone = () => {
  photoBusy--;
  photoWaiting.shift()?.();
};
/**
 * The picture of ManageBac avatar `n` (null: none). Only api.managebac.com/v2/avatars/<n>/v5 with
 * the school's token; kept in memory an hour at most (never on disk), for one school.
 */
export async function mbPhoto(
  token: string,
  org: string,
  n: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ type: string; data: Buffer } | null> {
  if (!/^[0-9]{1,12}$/.test(n)) return null;
  const key = `${org}:${n}`;
  const hit = photoCache.get(key);
  if (hit && Date.now() - hit.at < PHOTO_TTL) return hit.v;
  let v: { type: string; data: Buffer } | null = null;
  await photoSlot();
  let res: Response;
  try {
    res = await fetchFn(`https://api.managebac.com/v2/avatars/${n}/v5`, {
      headers: { "auth-token": token },
      redirect: "follow",
      signal: AbortSignal.timeout(8_000),
    });
  } finally {
    photoDone();
  }
  if (res.ok) {
    const type = String(res.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    const len = Number(res.headers.get("content-length") ?? 0);
    if (/^image\/(jpeg|png|gif|webp)$/.test(type) && len <= PHOTO_BYTES) {
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length <= PHOTO_BYTES) v = { type, data };
    }
  } else if (res.status !== 404 && res.status !== 403) throw new MbError(res.status, "avatar");
  if (photoCache.size >= PHOTO_MAX) photoCache.delete(photoCache.keys().next().value!);
  photoCache.set(key, { at: Date.now(), v });
  return v;
}

// ── K12-MB-4: units (with their planner) and coursework, read only ──────────────────────────────
export interface MbUnit {
  id: string;
  title: string;
  description: string;
  subjectId: string | null;
  gradeNumber: number | null;
  classIds: string[];
  startsOn: string | null;
  weeks: number | null;
  updatedAt: string;
}
/** One page (100) of the school's active units, and how many pages there are. */
export async function unitsPage(
  c: MbClient,
  page: number,
): Promise<{ units: MbUnit[]; totalPages: number; total: number }> {
  const d = await c.get(`/v2p3/units?per_page=100&page=${page}`);
  const totalPages = Math.max(1, Number(d?.meta?.total_pages ?? 1) || 1);
  const total = Number(d?.meta?.total_count ?? 0) || 0;
  const units: MbUnit[] = [];
  for (const x of listOf(d?.units)) {
    if (!x || x.archived === true || x.id === undefined) continue;
    const w = num(x.duration_in_weeks);
    units.push({
      id: String(x.id),
      title: cut(x.title, 200) || `Unit ${x.id}`,
      description: plannerText(x.description).slice(0, 8000),
      subjectId: x.subject?.id !== undefined ? String(x.subject.id) : null,
      gradeNumber: num(x.grade_number),
      classIds: listOf(x.class_ids).map((k: any) => String(k)),
      startsOn: DATE.test(String(x.start_date ?? "").slice(0, 10))
        ? String(x.start_date).slice(0, 10)
        : null,
      weeks: w !== null && w >= 1 && w <= 52 ? Math.round(w) : null,
      updatedAt: String(x.updated_at ?? ""),
    });
  }
  return { units, totalPages, total };
}
/** The planner fields OGC reads from a unit (nothing else of the payload is kept). */
export const MB_PLANNER_FIELDS = [
  "statement_of_inquiry",
  "guiding_questions",
  "objectives",
  "aims",
  "criteria",
  "specified_concepts",
  "global_contexts",
  "contextual_lens",
  "approaches_to_learning",
  "learner_profiles",
  "differentiation",
  "community_engagement",
] as const;
export type MbPlannerField = (typeof MB_PLANNER_FIELDS)[number];
export async function unitPlanner(
  c: MbClient,
  id: string,
): Promise<Partial<Record<MbPlannerField, unknown>> | null> {
  if (!/^[0-9]{1,12}$/.test(id)) return null;
  const d = await c.get(`/v2p3/units/${id}`);
  const u = d?.unit ?? d;
  if (!u || String(u.id) !== id) return null;
  const out: Partial<Record<MbPlannerField, unknown>> = {};
  for (const k of MB_PLANNER_FIELDS) if (u[k] !== undefined && u[k] !== null) out[k] = u[k];
  return out;
}

const ENTITY: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};
/** Plain text of ManageBac rich text: tags out, entities read, one line per paragraph or item. */
export function richText(s: unknown): string {
  return String(s ?? "")
    .replace(/<\s*(br|\/p|\/li|\/div|\/h[1-6])\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&[a-z#0-9]+;/gi, (m) => ENTITY[m.toLowerCase()] ?? " ")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}
const TEXT_KEYS = new Set([
  "name",
  "question",
  "text",
  "local",
  "global",
  "individual",
  "atl_details",
  "exploration_to_develop",
  "description",
  "comment",
]);
/** The human text of a planner value, in order: strings, and inside objects only the text keys. */
export function plannerLines(v: unknown, inObject = false, out: string[] = []): string[] {
  if (v === null || v === undefined) return out;
  if (typeof v === "string") {
    if (!inObject) for (const l of richText(v).split("\n")) if (l) out.push(l);
    return out;
  }
  if (Array.isArray(v)) {
    for (const x of v) plannerLines(x, false, out);
    return out;
  }
  if (typeof v === "object")
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (TEXT_KEYS.has(k)) plannerLines(x, false, out);
      else if (x && typeof x === "object") plannerLines(x, true, out);
    }
  return out;
}
export const plannerText = (v: unknown) => [...new Set(plannerLines(v))].join("\n");
/** The names in a planner list (concepts, contexts, ATL, learner profile) */
export function plannerNames(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) plannerNames(x, out);
  else if (typeof v === "string") {
    const t = richText(v);
    if (t && t.length <= 80) out.push(t);
  } else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.name === "string" && o.name.trim()) out.push(richText(o.name));
    for (const [k, x] of Object.entries(o))
      if (k !== "name" && x && typeof x === "object") plannerNames(x, out);
  }
  return [...new Set(out.filter(Boolean))];
}

export interface MbTask {
  id: string;
  title: string;
  kind: "formative" | "summative" | "other";
  category: string | null;
  dueAt: string | null;
  notes: string | null;
  /** SP-3: the task takes an online hand-in */
  dropbox: boolean;
}
/** A class's published tasks (drafts are left out). */
export async function classTasks(c: MbClient, classId: string): Promise<MbTask[]> {
  if (!/^[0-9]{1,12}$/.test(classId)) return [];
  const out: MbTask[] = [];
  for (const x of await pages(c, `/v2p3/classes/${classId}/tasks`, "tasks", 10)) {
    if (!x || x.id === undefined || x.draft === true) continue;
    const k = String(x.assessment_type?.kind ?? x.task_type ?? "").toLowerCase();
    const due = String(x.due_date ?? "");
    out.push({
      id: String(x.id),
      title: cut(x.name ?? x.title, 300) || `Task ${x.id}`,
      kind: k === "summative" ? "summative" : k === "formative" ? "formative" : "other",
      category: cut(x.category?.name ?? x.task_category?.name, 80) || null,
      dueAt:
        /^\d{4}-\d{2}-\d{2}/.test(due) && !Number.isNaN(Date.parse(due))
          ? new Date(due).toISOString()
          : null,
      notes: richText(x.notes ?? x.description).slice(0, 8000) || null,
      dropbox: x.enable_dropbox === true,
    });
  }
  return out;
}

/** K12-3a: one learner's result on one task, as ManageBac's term gradebook gives it. */
export interface MbGradeCell {
  task: string;
  points: number | null;
  maxPoints: number | null;
  mark: string | null;
  levels: { code: string; score: number }[];
  status: "graded" | "na" | "exempt" | "complete" | "incomplete" | "submitted";
  comment: string | null;
  at: string | null;
}
const numOf = (v: unknown) =>
  v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
/** a criterion's code from ManageBac's label ("A", "Criterion A", "A: Analysing") */
export function criterionCode(label: unknown): string | null {
  const s = String(label ?? "").trim();
  const m = /^(?:criterion\s+)?([A-H])(?:\b|:|\.|$)/i.exec(s);
  return m ? m[1]!.toUpperCase() : s ? s.slice(0, 12) : null;
}
export function gradeCell(a: any): MbGradeCell | null {
  const task = String(a?.id ?? a?.task_id ?? "");
  if (!/^[0-9]{1,12}$/.test(task)) return null;
  const levels: MbGradeCell["levels"] = [];
  for (const c of Array.isArray(a.criterion_grades) ? a.criterion_grades : []) {
    const score = numOf(c?.score);
    const code = criterionCode(c?.label ?? c?.criterion ?? c?.name);
    if (score !== null && code) levels.push({ code, score });
  }
  const rawMark = a.group_mark ?? a.grade;
  const mark =
    rawMark !== null &&
    rawMark !== undefined &&
    String(rawMark).trim() &&
    !/^n\/?a$/i.test(String(rawMark).trim())
      ? String(rawMark).trim().slice(0, 20)
      : null;
  const points = numOf(a.score);
  const comment =
    typeof a.comment === "string" && a.comment.trim() ? richText(a.comment).slice(0, 8000) : null;
  const at =
    typeof (a.updated_at ?? a.created_at) === "string"
      ? String(a.updated_at ?? a.created_at)
      : null;
  const naMark = /^n\/?a$/i.test(String(rawMark ?? a.score ?? "").trim());
  const status: MbGradeCell["status"] =
    points !== null || mark !== null || levels.length
      ? "graded"
      : a.binary === "completed"
        ? "complete"
        : a.binary === "incompleted"
          ? "incomplete"
          : a.no_grade_needed === true || a.exempt === true
            ? "exempt"
            : naMark
              ? "na"
              : a.dropbox_status && a.dropbox_status !== "waiting"
                ? "submitted"
                : "na";
  // a cell with no result, no comment and no hand-in means nothing happened: not kept
  if (status === "na" && !naMark && !comment && !at) return null;
  return {
    task,
    points,
    maxPoints: numOf(a.max_points),
    mark,
    levels,
    status,
    comment,
    at: at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null,
  };
}
/**
 * A class's results in one ManageBac term (10 learners a page; DP and MYP answer in two shapes,
 * as EduOS found: { id, assignments } or { student: { id }, assignment_grades }).
 */
export async function classTermGrades(
  c: MbClient,
  classId: string,
  termId: string,
): Promise<{ student: string; cells: MbGradeCell[] }[]> {
  if (!/^[0-9]{1,12}$/.test(classId) || !/^[0-9]{1,12}$/.test(termId)) return [];
  const out: { student: string; cells: MbGradeCell[] }[] = [];
  for (let page = 1; page <= 30; page++) {
    const d = await c.get(
      `/v2p3/classes/${classId}/assessments/term/${termId}/grades?page=${page}`,
    );
    if (!d || !Array.isArray(d.students)) break;
    for (const s of d.students) {
      const student = String(s?.id ?? s?.student?.id ?? "");
      if (!/^[0-9]{1,12}$/.test(student)) continue;
      const cells: MbGradeCell[] = [];
      for (const a of (s.assignments ?? s.assignment_grades ?? []) as unknown[]) {
        const g = gradeCell(a);
        if (g) cells.push(g);
      }
      out.push({ student, cells });
    }
    if (page >= Number(d.meta?.total_pages ?? 1)) break;
  }
  return out;
}

/** SP-4a: one of ManageBac's behaviour notes, as /v2p3/behavior/notes gives it. */
export interface MbBehaviourNote {
  id: string;
  student: string | null;
  email: string | null;
  type: string;
  incidentAt: string;
  details: string | null;
  nextStep: string | null;
  nextStepOn: string | null;
  toParents: boolean;
  toStudent: boolean;
  updatedAt: string | null;
}
const isoOrNull = (v: unknown): string | null => {
  const s = String(v ?? "");
  return /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s))
    ? new Date(s).toISOString()
    : null;
};
/** One page (100 notes) of the school's behaviour notes, oldest change first is not promised. */
export async function behaviourPage(
  c: MbClient,
  page: number,
  modifiedSince?: string,
): Promise<{ notes: MbBehaviourNote[]; pages: number }> {
  const q = modifiedSince ? `&modified_since=${encodeURIComponent(modifiedSince)}` : "";
  const d = await c.get(`/v2p3/behavior/notes?per_page=100&page=${page}${q}`);
  const notes: MbBehaviourNote[] = [];
  for (const x of listOf(d?.behavior_notes ?? d?.behaviour_notes)) {
    if (!x || !/^[0-9]{1,15}$/.test(String(x.id ?? ""))) continue;
    const at = isoOrNull(x.incident_time) ?? isoOrNull(x.created_at);
    if (!at) continue;
    const student = String(x.student_id ?? x.student?.id ?? "");
    const next = cut(x.next_step, 300);
    notes.push({
      id: String(x.id),
      student: /^[0-9]{1,12}$/.test(student) ? student : null,
      email: cut(x.email ?? x.student?.email, 254).toLowerCase() || null,
      type: cut(x.behavior_type ?? x.behaviour_type, 120) || "Note",
      incidentAt: at,
      details: richText(x.notes ?? x.details).slice(0, 4000) || null,
      nextStep: next && next.toUpperCase() !== "N/A" ? next : null,
      nextStepOn: isoOrNull(x.next_step_date)?.slice(0, 10) ?? null,
      toParents: x.visible_to_parents === true,
      toStudent: x.visible_to_students === true,
      updatedAt: isoOrNull(x.updated_at),
    });
  }
  return { notes, pages: Math.max(1, Number(d?.meta?.total_pages ?? 1) || 1) };
}
