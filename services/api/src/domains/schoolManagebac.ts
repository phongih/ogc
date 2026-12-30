/*
 * K12-MB-1 (owner 24/12, OGC-ADR-090): the school's ManageBac, read-only — step 1, the structure.
 *  - The org admin stores a READ-ONLY token (a token with any write permission is refused), sealed
 *    with OGC_SECRETS_KEY; it never comes back out of the API.
 *  - Staff with school:manage preview, then import, the current and coming years of the programmes
 *    OGC knows (IB PYP / MYP / DP; MOET ps / ms / hs → GDPT 2018): years and terms, holidays,
 *    subjects. Programmes are matched to the school's OGC programmes by preset (never created
 *    here); years by ManageBac id, else by overlapping dates; terms by id, dates or name; subjects by
 *    id, else by name. Nothing in OGC is deleted or renamed. k12_ext remembers the ManageBac ids.
 *  - No person is read: teachers and classes are MB-2, students and parents MB-3.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  BASIC_POLICY,
  type UnassignedPerson,
  type UnassignedResult,
  type EduPackage,
  type ManagebacView,
  type PeoplePlan,
  type MbSyncRun,
  type TimetableImportResult,
  type PlanHow,
  type StructurePlan,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import type { IiosClient } from "../iios.js";
import { open, seal } from "../secretBox.js";
import { registerMbStudents } from "./schoolMbStudents.js";
import { registerMbPhotos } from "./schoolMbPhotos.js";
import { registerMbUnits } from "./schoolMbUnits.js";
import { registerMbAttendance } from "./schoolMbAttendance.js";
import { registerMbClassAttendance } from "./schoolMbClassAttendance.js";
import { registerMbBehaviour } from "./schoolMbBehaviour.js";
import { isSyncRunning } from "./mbSync.js";
import {
  AP_COURSE,
  fetchPeople,
  fetchTeachers,
  periodNumber,
  periodOffset,
  placeholderPeriods,
  slotsOf,
  fetchStructure,
  MB_HOSTS,
  MB_PRESET,
  MbError,
  mbClient,
  tokenCheck,
  withAp,
  type MbHost,
  type MbPeople,
  type MbStructure,
} from "../managebac.js";

const AAD = (org: string) => `managebac:${org}`;
const VN = 7 * 3_600_000;
const vnToday = (now: number) => new Date(now + VN).toISOString().slice(0, 10);
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const cut = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);

export interface OgcState {
  programmes: { id: string; preset: string; name: string }[];
  years: {
    id: string;
    programme_id: string;
    label: string;
    starts_on: string;
    ends_on: string;
    is_current: boolean;
  }[];
  terms: { id: string; year_id: string; label: string; starts_on: string; ends_on: string }[];
  holidays: { year_id: string; starts_on: string; ends_on: string }[];
  subjects: { id: string; programme_id: string; name: string }[];
  ext: { kind: string; ext_id: string; ogc_id: string }[];
}

/** What importing would do — and, with ids, how (pure: tested without a database). */
/** align: matched OGC years take ManageBac's dates, and their terms ManageBac does not have are removed. */
export function planStructure(raw: MbStructure, s: OgcState, today: string, align = false) {
  const mb = withAp(raw);
  const ext = (kind: string, id: string) =>
    s.ext.find((e) => e.kind === kind && e.ext_id === id)?.ogc_id ?? null;
  const ops: {
    yearDates: { id: string; startsOn: string; endsOn: string }[];
    dropTerms: { id: string }[];
    years: {
      extId: string;
      id: string;
      programmeId: string;
      label: string;
      startsOn: string;
      endsOn: string;
      current: boolean;
    }[];
    terms: {
      extId: string;
      id: string;
      yearId: string;
      label: string;
      startsOn: string;
      endsOn: string;
    }[];
    holidays: { yearId: string; from: string; to: string }[];
    subjects: { extId: string; id: string; programmeId: string; name: string; group: string }[];
    links: { kind: "programme" | "year" | "term" | "subject"; extId: string; ogcId: string }[];
  } = { yearDates: [], dropTerms: [], years: [], terms: [], holidays: [], subjects: [], links: [] };

  // programmes: matched by preset, never created
  const progOf = new Map<string, { id: string; name: string } | null>();
  const programmes: StructurePlan["programmes"] = [];
  for (const code of [...new Set(mb.years.map((y) => y.code))]) {
    const preset = MB_PRESET[code]!;
    const linked = ext("programme", code);
    const p =
      s.programmes.find((x) => x.id === linked) ??
      s.programmes.find((x) => x.preset === preset) ??
      null;
    progOf.set(code, p);
    if (p && !linked) ops.links.push({ kind: "programme", extId: code, ogcId: p.id });
    programmes.push({
      code,
      name: mb.programmes.find((x) => x.code === code)?.name ?? code,
      preset,
      ogc: p?.name ?? null,
      how: !p ? "missing" : linked ? "linked" : "matched",
    });
  }

  const years: StructurePlan["years"] = [];
  const createdCurrent = new Set<string>();
  for (const y of mb.years) {
    const p = progOf.get(y.code);
    const entry: StructurePlan["years"][number] = {
      code: y.code,
      name: y.name,
      startsOn: y.startsOn,
      endsOn: y.endsOn,
      ogc: null,
      how: "missing",
      terms: [],
      holidays: [],
    };
    years.push(entry);
    if (!p) continue;
    const linked = ext("year", y.id);
    const mine = s.years.filter((x) => x.programme_id === p.id);
    let oy =
      mine.find((x) => x.id === linked) ??
      mine.find((x) => x.starts_on <= y.endsOn && y.startsOn <= x.ends_on) ??
      null;
    let label = cut(y.name, 40);
    if (oy) {
      entry.how = linked ? "linked" : "matched";
      entry.ogc = oy.label;
      if (!linked) ops.links.push({ kind: "year", extId: y.id, ogcId: oy.id });
      const moved = oy.starts_on !== y.startsOn || oy.ends_on !== y.endsOn;
      const clash = mine.some(
        (x) => x.id !== oy!.id && x.starts_on <= y.endsOn && y.startsOn <= x.ends_on,
      );
      if (align && moved && !clash) {
        ops.yearDates.push({ id: oy.id, startsOn: y.startsOn, endsOn: y.endsOn });
        entry.dates = { from: y.startsOn, to: y.endsOn };
        oy = { ...oy, starts_on: y.startsOn, ends_on: y.endsOn };
      }
    } else {
      if (mine.some((x) => x.label.toLowerCase() === label.toLowerCase()))
        label = cut(`${label} (MB)`, 40);
      const current =
        y.startsOn <= today &&
        today <= y.endsOn &&
        !mine.some((x) => x.is_current) &&
        !createdCurrent.has(p.id);
      if (current) createdCurrent.add(p.id);
      oy = {
        id: randomUUID(),
        programme_id: p.id,
        label,
        starts_on: y.startsOn,
        ends_on: y.endsOn,
        is_current: current,
      };
      ops.years.push({
        extId: y.id,
        id: oy.id,
        programmeId: p.id,
        label,
        startsOn: y.startsOn,
        endsOn: y.endsOn,
        current,
      });
      ops.links.push({ kind: "year", extId: y.id, ogcId: oy.id });
      entry.how = "create";
      entry.ogc = label;
    }
    // terms inside the OGC year
    const terms = s.terms.filter((t) => t.year_id === oy!.id);
    const kept = new Set<string>();
    const mbTermLinks = new Set(s.ext.filter((e) => e.kind === "term").map((e) => e.ogc_id));
    // with align, terms ManageBac does not have go (their labels are free again)
    const removable = (t: (typeof terms)[number]) =>
      align && entry.how !== "create" && !mbTermLinks.has(t.id);
    const labels = new Set(terms.map((t) => t.label.toLowerCase()));
    for (const t of y.terms) {
      const tl = ext("term", t.id);
      const ot =
        terms.find((x) => x.id === tl) ??
        terms.find((x) => x.starts_on === t.startsOn && x.ends_on === t.endsOn) ??
        terms.find((x) => norm(x.label) === norm(t.name));
      let how: PlanHow;
      if (ot) {
        kept.add(ot.id);
        how = tl ? "linked" : "matched";
        if (!tl) ops.links.push({ kind: "term", extId: t.id, ogcId: ot.id });
      } else if (t.startsOn < oy.starts_on || t.endsOn > oy.ends_on || !(t.endsOn > t.startsOn)) {
        how = "outside";
      } else {
        let l = cut(t.name, 40) || "Term";
        if (labels.has(l.toLowerCase())) l = cut(`${l} ${t.startsOn}`, 40);
        labels.add(l.toLowerCase());
        const id = randomUUID();
        ops.terms.push({
          extId: t.id,
          id,
          yearId: oy.id,
          label: l,
          startsOn: t.startsOn,
          endsOn: t.endsOn,
        });
        ops.links.push({ kind: "term", extId: t.id, ogcId: id });
        how = "create";
      }
      entry.terms.push({ name: t.name, startsOn: t.startsOn, endsOn: t.endsOn, how });
    }
    for (const t of terms)
      if (!kept.has(t.id) && removable(t)) {
        ops.dropTerms.push({ id: t.id });
        (entry.removeTerms ??= []).push(t.label);
      }
    // holidays: added once (same dates)
    const have = s.holidays.filter((h) => h.year_id === oy!.id);
    for (const h of y.holidays) {
      const exists = have.some((x) => x.starts_on === h.from && x.ends_on === h.to);
      if (!exists) ops.holidays.push({ yearId: oy.id, from: h.from, to: h.to });
      entry.holidays.push({ ...h, how: exists ? "exists" : "create" });
    }
  }

  // subjects by programme
  const subjects: StructurePlan["subjects"] = [];
  const taken = new Map<string, Set<string>>();
  // the same name in two groups of a programme (English in Language and Literature AND in Language
  // Acquisition) stays two subjects: "English (Language Acquisition)"
  const groupsOf = new Map<string, Set<string>>();
  for (const x of mb.subjects) {
    const k = `${x.code}|${norm(x.name)}`;
    groupsOf.set(k, (groupsOf.get(k) ?? new Set()).add(norm(x.group)));
  }
  for (const x of mb.subjects) {
    const p = progOf.get(x.code);
    const twice = (groupsOf.get(`${x.code}|${norm(x.name)}`)?.size ?? 0) > 1 && x.group.trim();
    const name = cut(twice ? `${x.name} (${x.group})` : x.name, 80);
    if (name.length < 2) continue;
    if (!p) {
      subjects.push({ code: x.code, name, group: x.group, how: "missing" });
      continue;
    }
    const linked = ext("subject", x.id);
    const os =
      s.subjects.find((o) => o.id === linked) ??
      s.subjects.find((o) => o.programme_id === p.id && norm(o.name) === norm(name));
    if (!taken.has(p.id))
      taken.set(
        p.id,
        new Set(s.subjects.filter((o) => o.programme_id === p.id).map((o) => norm(o.name))),
      );
    let how: PlanHow;
    if (os) {
      how = linked ? "linked" : "matched";
      if (!linked) ops.links.push({ kind: "subject", extId: x.id, ogcId: os.id });
    } else if (taken.get(p.id)!.has(norm(name))) {
      how = "matched"; // the same name twice in ManageBac: one OGC subject
    } else {
      const id = randomUUID();
      taken.get(p.id)!.add(norm(name));
      ops.subjects.push({ extId: x.id, id, programmeId: p.id, name, group: cut(x.group, 40) });
      ops.links.push({ kind: "subject", extId: x.id, ogcId: id });
      how = "create";
    }
    subjects.push({ code: x.code, name, group: x.group, how });
  }

  const plan: Omit<StructurePlan, "at" | "applied"> = {
    school: mb.school,
    programmes,
    years,
    subjects,
    counts: {
      years: ops.years.length,
      terms: ops.terms.length,
      holidays: ops.holidays.length,
      subjects: ops.subjects.length,
      linked: ops.links.length,
    },
  };
  return { plan, ops };
}

async function stateOf(tx: TenantTx): Promise<OgcState> {
  const [programmes, years, terms, holidays, subjects, ext] = await Promise.all([
    tx
      .selectFrom("k12_programme")
      .select(["id", "preset", "name"])
      .orderBy("sort")
      .orderBy("name")
      .execute(),
    sql<OgcState["years"][number]>`
      select id, programme_id, label, starts_on::text, ends_on::text, is_current from k12_year`
      .execute(tx)
      .then((r) => r.rows),
    sql<
      OgcState["terms"][number]
    >`select id, year_id, label, starts_on::text, ends_on::text from k12_term`
      .execute(tx)
      .then((r) => r.rows),
    sql<
      OgcState["holidays"][number]
    >`select year_id, starts_on::text, ends_on::text from k12_holiday`
      .execute(tx)
      .then((r) => r.rows),
    tx.selectFrom("k12_subject").select(["id", "programme_id", "name"]).execute(),
    tx
      .selectFrom("k12_ext")
      .select(["kind", "ext_id", "ogc_id"])
      .where("source", "=", "managebac")
      .execute(),
  ]);
  return { programmes, years, terms, holidays, subjects, ext };
}

// ── K12-MB-2a (OGC-ADR-091): teachers, classes and homerooms ─────────────────────────────────
export interface PeopleState {
  centers: { id: string; name: string }[];
  /** OGC teacher rows (id = principal id) */
  teachers: { id: string; principal_id: string | null }[];
  /** sign-in e-mail → principal id (IIOS), and the principals that are admin / staff */
  emails: Map<string, string>;
  staff: Map<string, string>;
  classes: { id: string; teacher_id: string | null }[];
  /** attached classes → their grade */
  k12Classes: Map<string, string | null>;
  classTeachers: Set<string>;
  programmes: { id: string; preset: string }[];
  years: { id: string; programme_id: string; is_current: boolean }[];
  terms: { id: string; year_id: string }[];
  grades: { id: string; programme_id: string; number: number; label: string }[];
  subjects: { id: string; programme_id: string; name: string }[];
  homerooms: {
    id: string;
    year_id: string;
    name: string;
    teacher_id: string | null;
    grade_id: string;
  }[];
  ext: { kind: string; ext_id: string; ogc_id: string }[];
  pending: boolean;
}

export function planPeople(mb: MbPeople, s: PeopleState, centerId: string | null) {
  const ext = (kind: string, id: string) =>
    s.ext.find((e) => e.kind === kind && e.ext_id === id)?.ogc_id ?? null;
  const teacherRow = new Set(s.teachers.map((t) => t.id));
  const center = s.centers.find((c) => c.id === centerId) ?? s.centers[0] ?? null;
  const subjectOf = new Map(s.subjects.map((x) => [x.id, x.programme_id]));
  const yearOf = new Map(s.years.map((y) => [y.id, y]));
  const termYear = new Map(s.terms.map((t) => [t.id, t.year_id]));
  const ops = {
    invite: [] as { mbId: string; name: string; email: string }[],
    links: [] as {
      kind: "teacher" | "class" | "homeroom" | "subject";
      extId: string;
      ogcId: string;
    }[],
    create: [] as {
      mbId: string;
      name: string;
      teacher: { ogc: string | null; mb: string | null };
    }[],
    attach: [] as { classId: string; yearId: string; subjectId: string; gradeId: string | null }[],
    coTeachers: [] as { classId: string; teacherId: string }[],
    setTeacher: [] as { classId: string; teacherId: string }[],
    homerooms: [] as {
      mbId: string;
      id: string;
      yearId: string;
      gradeId: string;
      name: string;
      teacherId: string | null;
    }[],
    homeroomTeacher: [] as { id: string; teacherId: string }[],
    subjects: [] as { id: string; programmeId: string; name: string }[],
    regrade: [] as { classId: string; gradeId: string | null }[],
    homeroomGrade: [] as { id: string; gradeId: string }[],
  };
  const plan: Omit<PeoplePlan, "at" | "applied" | "queued" | "failed"> = {
    center: center ? { id: center.id, name: center.name } : null,
    teachers: { linked: 0, matched: 0, invite: 0, waiting: 0, staff: [] },
    classes: {
      linked: 0,
      waiting: 0,
      create: 0,
      attach: 0,
      coTeachers: 0,
      setTeacher: 0,
      skipped: { noSubject: 0, pastYear: 0, noProgramme: 0 },
      byProgramme: [],
      unmatchedSubjects: [],
    },
    homerooms: { create: 0, linked: 0, teacher: 0, skipped: 0, skippedGroups: [] },
    pending: s.pending,
  };

  // the OGC programme of a ManageBac programme code (AP courses of hs → AP)
  const programmeFor = (code: string, subjectName = "") => {
    const c = code === "hs" && AP_COURSE.test(subjectName) ? "ap" : code;
    const linked = ext("programme", c);
    return (
      s.programmes.find((x) => x.id === linked) ??
      s.programmes.find((x) => x.preset === MB_PRESET[c]) ??
      null
    );
  };
  // ManageBac's grade_number is the grade plus one (Grade 1 = 2, Grade 10 = 11, DP 1 = 12)
  const gradeOf = (programmeId: string, mbNumber: number | null, label = "") =>
    (mbNumber !== null
      ? s.grades.find((x) => x.programme_id === programmeId && x.number === mbNumber - 1)
      : undefined) ??
    (label
      ? s.grades.find((x) => x.programme_id === programmeId && norm(x.label) === norm(label))
      : undefined) ??
    null;
  // a class's subject: the imported link, else the same name in the class's programme
  const mbSubject = new Map(mb.subjects.map((x) => [x.id, x]));
  const unmatched = new Map<string, Set<string>>();
  const subjectFor = (k: MbPeople["classes"][number]): string | null => {
    if (!k.subjectId) return null;
    const linked = ext("subject", k.subjectId);
    if (linked) return linked;
    const named = mbSubject.get(k.subjectId);
    const p = named ? programmeFor(k.code, named.name) : null;
    const n = named ? norm(named.name) : "";
    const hit =
      p && n
        ? (s.subjects.find((x) => x.programme_id === p.id && norm(x.name) === n) ??
          s.subjects.find((x) => x.programme_id === p.id && norm(x.name).startsWith(`${n} (`)))
        : undefined;
    if (hit) {
      ops.links.push({ kind: "subject", extId: k.subjectId, ogcId: hit.id });
      s.ext.push({ kind: "subject", ext_id: k.subjectId, ogc_id: hit.id });
      return hit.id;
    }
    // a ManageBac subject the structure import did not bring (PYP "Homeroom"): made now
    const name = named ? cut(named.name, 80) : "";
    if (p && name.length >= 2) {
      const id = randomUUID();
      ops.subjects.push({ id, programmeId: p.id, name });
      ops.links.push({ kind: "subject", extId: k.subjectId, ogcId: id });
      s.subjects.push({ id, programme_id: p.id, name });
      s.ext.push({ kind: "subject", ext_id: k.subjectId, ogc_id: id });
      subjectOf.set(id, p.id);
      plan.classes.newSubjects = [...(plan.classes.newSubjects ?? []), name];
      return id;
    }
    if (!unmatched.has(k.code)) unmatched.set(k.code, new Set());
    unmatched.get(k.code)!.add(named?.name || `#${k.subjectId}`);
    return null;
  };

  // classes of the imported years with an imported subject
  const wanted: {
    k: MbPeople["classes"][number];
    subjectId: string;
    yearId: string;
    programmeId: string;
  }[] = [];
  for (const k of mb.classes) {
    const subjectId = subjectFor(k);
    const programmeId = subjectId ? subjectOf.get(subjectId) : undefined;
    if (!subjectId || !programmeId) {
      plan.classes.skipped[k.subjectId ? "noProgramme" : "noSubject"]++;
      continue;
    }
    const years = [k.endTerm, k.startTerm]
      .filter((t): t is string => !!t)
      .flatMap((t) => [ext("term", t), ext("term", `ap:${t}`)])
      .map((t) => (t ? termYear.get(t) : undefined))
      .filter((y): y is string => !!y && yearOf.get(y)?.programme_id === programmeId);
    if (!years.length) {
      plan.classes.skipped.pastYear++;
      continue;
    }
    wanted.push({ k, subjectId, yearId: years[0]!, programmeId });
  }

  // the teachers they need (and the homeroom advisors)
  const groups = mb.yearGroups;
  const need = new Set([
    ...wanted.flatMap((w) => w.k.teachers),
    ...groups.flatMap((g) => g.homeroom),
  ]);
  /** MB teacher → OGC teacher id: an existing row, or an id that will exist (waiting / queued) */
  const teacherId = new Map<string, { id: string | null; ready: boolean }>();
  for (const t of mb.teachers) {
    if (!need.has(t.id)) continue;
    const linked = ext("teacher", t.id);
    if (linked) {
      teacherId.set(t.id, { id: linked, ready: teacherRow.has(linked) });
      if (teacherRow.has(linked)) plan.teachers.linked++;
      else plan.teachers.waiting++;
      continue;
    }
    const principal = s.emails.get(t.email);
    const row = principal
      ? s.teachers.find((x) => (x.principal_id ?? x.id) === principal)
      : undefined;
    if (row) {
      teacherId.set(t.id, { id: row.id, ready: true });
      ops.links.push({ kind: "teacher", extId: t.id, ogcId: row.id });
      plan.teachers.matched++;
    } else if (principal) {
      plan.teachers.staff.push(s.staff.get(principal) ?? t.name);
    } else {
      teacherId.set(t.id, { id: null, ready: false });
      ops.invite.push({ mbId: t.id, name: t.name.slice(0, 120) || t.email, email: t.email });
      plan.teachers.invite++;
    }
  }

  // MB-2i: the others (staff, ManageBac files everyone as an "Advisor"), not in OGC and not chosen yet
  const unassigned: UnassignedPerson[] = [];
  let skippedPeople = 0;
  for (const t of mb.teachers) {
    if (need.has(t.id) || s.emails.has(t.email)) continue;
    if (ext("teacher", t.id) || ext("staff", t.id)) continue;
    if (ext("skip", t.id)) {
      skippedPeople++;
      continue;
    }
    unassigned.push({ mbId: t.id, name: t.name.slice(0, 120) || t.email, email: t.email });
  }
  unassigned.sort((a, b) => a.name.localeCompare(b.name));
  plan.unassigned = { count: unassigned.length, skipped: skippedPeople, people: unassigned };

  const byProgramme = new Map<string, number>();
  for (const w of wanted) {
    const preset = s.programmes.find((p) => p.id === w.programmeId)?.preset ?? "";
    byProgramme.set(preset, (byProgramme.get(preset) ?? 0) + 1);
    const ts = w.k.teachers.map((m) => ({ mb: m, t: teacherId.get(m) })).filter((x) => x.t);
    const main = ts[0];
    const linked = ext("class", w.k.id);
    if (!linked) {
      ops.create.push({
        mbId: w.k.id,
        name: w.k.name.slice(0, 120) || `Class ${w.k.id}`,
        teacher: { ogc: main?.t?.id ?? null, mb: main && !main.t!.id ? main.mb : null },
      });
      plan.classes.create++;
      continue;
    }
    const row = s.classes.find((c) => c.id === linked);
    if (!row) {
      plan.classes.waiting++;
      continue;
    }
    plan.classes.linked++;
    const gradeId = gradeOf(w.programmeId, w.k.gradeNumber)?.id ?? null;
    if (!s.k12Classes.has(linked)) {
      ops.attach.push({ classId: linked, yearId: w.yearId, subjectId: w.subjectId, gradeId });
      plan.classes.attach++;
    } else if (s.k12Classes.get(linked) !== gradeId) {
      ops.regrade.push({ classId: linked, gradeId });
      plan.classes.regrade = (plan.classes.regrade ?? 0) + 1;
    }
    if (!row.teacher_id && main?.t?.ready) {
      ops.setTeacher.push({ classId: linked, teacherId: main.t.id! });
      plan.classes.setTeacher++;
    }
    const mainId = row.teacher_id ?? main?.t?.id ?? null;
    for (const x of ts.slice(1))
      if (x.t!.ready && x.t!.id !== mainId && !s.classTeachers.has(`${linked}|${x.t!.id}`)) {
        ops.coTeachers.push({ classId: linked, teacherId: x.t!.id! });
        plan.classes.coTeachers++;
      }
  }
  plan.classes.byProgramme = [...byProgramme].map(([programme, classes]) => ({
    programme,
    classes,
  }));
  plan.classes.unmatchedSubjects = [...unmatched].map(([code, names]) => ({
    code,
    names: [...names].slice(0, 20),
  }));

  // year groups → homerooms of the programme's current year
  for (const g of groups) {
    const p = programmeFor(g.code);
    const year = p ? s.years.find((y) => y.programme_id === p.id && y.is_current) : undefined;
    const grade = p ? gradeOf(p.id, g.gradeNumber, g.gradeLabel) : null;
    if (!year || !grade) {
      plan.homerooms.skipped++;
      plan.homerooms.skippedGroups!.push({
        name: g.name,
        code: g.code,
        grade: g.gradeLabel || (g.gradeNumber === null ? "" : String(g.gradeNumber)),
        reason: !p ? "no_programme" : !year ? "no_year" : "no_grade",
      });
      continue;
    }
    const adv = g.homeroom.map((m) => teacherId.get(m)).find((t) => t?.ready && t.id);
    const linked = ext("homeroom", g.id);
    const existing =
      s.homerooms.find((h) => h.id === linked) ??
      s.homerooms.find(
        (h) => h.year_id === year.id && h.name.toLowerCase() === cut(g.name, 40).toLowerCase(),
      );
    if (existing) {
      plan.homerooms.linked++;
      if (!linked) ops.links.push({ kind: "homeroom", extId: g.id, ogcId: existing.id });
      if (existing.grade_id !== grade.id) {
        ops.homeroomGrade.push({ id: existing.id, gradeId: grade.id });
        plan.homerooms.regrade = (plan.homerooms.regrade ?? 0) + 1;
      }
      if (!existing.teacher_id && adv?.id) {
        ops.homeroomTeacher.push({ id: existing.id, teacherId: adv.id });
        plan.homerooms.teacher++;
      }
      continue;
    }
    const id = randomUUID();
    ops.homerooms.push({
      mbId: g.id,
      id,
      yearId: year.id,
      gradeId: grade.id,
      name: cut(g.name, 40) || `YG ${g.id}`,
      teacherId: adv?.id ?? null,
    });
    ops.links.push({ kind: "homeroom", extId: g.id, ogcId: id });
    plan.homerooms.create++;
    if (adv?.id) plan.homerooms.teacher++;
  }
  return { plan, ops };
}

export function registerSchoolManagebac(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
  secretsKey: Buffer | undefined,
  fetchFn: typeof fetch = fetch,
  pauseMs = 250,
  iios?: IiosClient,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const canImport = (c: Caller) =>
    c.ctx.role === "staff" && authorize(c.ctx, "school:manage", { orgId: c.ctx.orgId }).allow;
  const canConnect = (c: Caller) => c.ctx.role === "staff" && c.ctx.orgAdmin === true;

  app.secured("GET", "/v1/school/managebac", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    return caller.tenant(async (tx): Promise<ManagebacView> => {
      const c = await tx
        .selectFrom("k12_mb_connection")
        .select([
          "host",
          "school_name",
          "grants",
          "set_at",
          "last_import",
          "last_people",
          "sync_nightly",
          "last_sync",
        ])
        .executeTakeFirst();
      const centers = await tx
        .selectFrom("center")
        .select(["id", "name"])
        .orderBy("name")
        .execute();
      const photoBasis = await tx
        .selectFrom("k12_photo_basis")
        .select(["source", "recorded_at"])
        .orderBy("recorded_at", "desc")
        .executeTakeFirst();
      const dpa = await tx
        .selectFrom("k12_dpa")
        .select([
          sql<string>`signed_on::text`.as("signed_on"),
          "version",
          "reference",
          "signatory",
          "recorded_at",
        ])
        .orderBy("recorded_at", "desc")
        .executeTakeFirst();
      return {
        connected: !!c,
        host: c?.host ?? null,
        school: c?.school_name ?? null,
        grants: c?.grants ?? 0,
        setAt: c ? new Date(c.set_at).toISOString() : null,
        lastImport: (c?.last_import as StructurePlan | null) ?? null,
        lastPeople: (c?.last_people as PeoplePlan | null) ?? null,
        centers,
        canConnect: canConnect(caller),
        canImport: canImport(caller),
        secretsReady: !!secretsKey,
        photoBasis: photoBasis
          ? {
              source: photoBasis.source,
              recordedAt: new Date(photoBasis.recorded_at).toISOString(),
            }
          : null,
        sync: c
          ? {
              nightly: c.sync_nightly,
              running: isSyncRunning(caller.ctx.orgId),
              last: (c.last_sync as MbSyncRun | null) ?? null,
            }
          : undefined,
        dpa: dpa
          ? {
              signedOn: dpa.signed_on,
              version: dpa.version,
              reference: dpa.reference,
              signatory: dpa.signatory,
              recordedAt: new Date(dpa.recorded_at).toISOString(),
            }
          : null,
      };
    });
  });

  // K12-MB-3a: the org admin records the signed student data privacy agreement (kept, never changed)
  app.secured("POST", "/v1/school/managebac/dpa", async (caller, req, reply) => {
    if (!canConnect(caller)) return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z
      .object({
        signedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        version: z.string().trim().min(1).max(60),
        reference: z.string().trim().min(1).max(200),
        signatory: z.string().trim().min(1).max(120),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    if (B.data.signedOn > vnToday(caller.now()))
      return reply.code(422).send({ ok: false, reason: "dpa_future" });
    await caller.write<unknown>("POST /v1/school/managebac/dpa", B.data, async (tx) => {
      await tx
        .insertInto("k12_dpa")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          signed_on: B.data.signedOn,
          version: B.data.version,
          reference: B.data.reference,
          signatory: B.data.signatory,
          recorded_by: caller.ctx.principalId,
          recorded_at: new Date(caller.now()),
        })
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "school:manage",
          resource: { step: "student-dpa" },
          outcome: "allowed" as const,
          after: { signedOn: B.data.signedOn, version: B.data.version },
        },
      };
    });
  });

  // the org admin stores (or clears) a read-only token, tested first
  app.secured("PUT", "/v1/school/managebac", async (caller, req, reply) => {
    if (!canConnect(caller)) return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z
      .object({ host: z.enum(MB_HOSTS), token: z.string().max(400) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const { host, token } = B.data;
    if (token && !secretsKey)
      return reply.code(501).send({ ok: false, reason: "secrets_key_missing" });
    let check: Awaited<ReturnType<typeof tokenCheck>> | null = null;
    if (token) {
      if (token.length < 16) return reply.code(400).send({ ok: false, reason: "token_too_short" });
      try {
        check = await tokenCheck(mbClient(host, token, fetchFn, pauseMs));
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        return reply.code(422).send({
          ok: false,
          reason: st === 401 || st === 403 ? "token_refused" : "managebac_unreachable",
        });
      }
      if (check.writes > 0)
        return reply.code(422).send({ ok: false, reason: "token_can_write", writes: check.writes });
    }
    await caller.write<unknown>(
      "PUT /v1/school/managebac",
      { host, token: token ? "set" : "cleared" },
      async (tx) => {
        if (!token) await tx.deleteFrom("k12_mb_connection").execute();
        else {
          const row = {
            host,
            token_box: seal(secretsKey!, token, AAD(caller.ctx.orgId)),
            school_name: check!.school?.slice(0, 120) ?? null,
            grants: check!.grants,
            set_by: caller.ctx.principalId,
            set_at: new Date(caller.now()),
          };
          await tx
            .insertInto("k12_mb_connection")
            .values({ org_id: caller.ctx.orgId, ...row })
            .onConflict((oc) => oc.column("org_id").doUpdateSet(row))
            .execute();
        }
        return {
          status: 200,
          body: { ok: true, school: check?.school ?? null, grants: check?.grants ?? 0 },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-connect" },
            outcome: "allowed" as const,
            after: { host, token: token ? "set" : "cleared", grants: check?.grants ?? 0 },
          },
        };
      },
    );
  });

  // preview (apply: false) or import (apply: true) the structure
  app.secured("POST", "/v1/school/managebac/structure", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff")
      return reply.code(403).send({ ok: false, reason: "not_staff" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    if (!canImport(caller)) return reply.code(403).send({ ok: false, reason: "access_policy" });
    const B = z
      .object({ apply: z.boolean(), align: z.boolean().optional() })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    if (!secretsKey) return reply.code(501).send({ ok: false, reason: "secrets_key_missing" });
    const conn = await caller.tenant((tx) =>
      tx.selectFrom("k12_mb_connection").select(["host", "token_box"]).executeTakeFirst(),
    );
    if (!conn) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const token = open(secretsKey, conn.token_box, AAD(caller.ctx.orgId));
    if (!token) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const today = vnToday(caller.now());
    let mb: MbStructure;
    try {
      mb = await fetchStructure(mbClient(conn.host as MbHost, token, fetchFn, pauseMs), today);
    } catch (e) {
      const st = e instanceof MbError ? e.status : 0;
      return reply.code(502).send({
        ok: false,
        reason: st === 401 || st === 403 ? "token_refused" : "managebac_unreachable",
      });
    }
    await caller.write<unknown>("POST /v1/school/managebac/structure", B.data, async (tx) => {
      await sql`select pg_advisory_xact_lock(hashtext('managebac:' || ${caller.ctx.orgId}))`.execute(
        tx,
      );
      const { plan, ops } = planStructure(mb, await stateOf(tx), today, B.data.align === true);
      const out: StructurePlan = {
        at: new Date(caller.now()).toISOString(),
        applied: B.data.apply,
        ...plan,
      };
      if (B.data.apply) {
        const org = caller.ctx.orgId;
        const now = new Date(caller.now());
        for (const y of ops.yearDates)
          await tx
            .updateTable("k12_year")
            .set({ starts_on: y.startsOn, ends_on: y.endsOn })
            .where("id", "=", y.id)
            .execute();
        if (ops.dropTerms.length)
          await tx
            .deleteFrom("k12_term")
            .where(
              "id",
              "in",
              ops.dropTerms.map((t) => t.id),
            )
            .execute();
        for (const y of ops.years) {
          if (y.current)
            await tx
              .updateTable("k12_year")
              .set({ is_current: false })
              .where("programme_id", "=", y.programmeId)
              .execute();
          await tx
            .insertInto("k12_year")
            .values({
              org_id: org,
              id: y.id,
              programme_id: y.programmeId,
              label: y.label,
              starts_on: y.startsOn,
              ends_on: y.endsOn,
              is_current: y.current,
              created_by: caller.ctx.principalId,
              created_at: now,
            })
            .execute();
        }
        for (const t of ops.terms)
          await tx
            .insertInto("k12_term")
            .values({
              org_id: org,
              id: t.id,
              year_id: t.yearId,
              label: t.label,
              starts_on: t.startsOn,
              ends_on: t.endsOn,
            })
            .execute();
        for (const h of ops.holidays)
          await tx
            .insertInto("k12_holiday")
            .values({
              org_id: org,
              id: randomUUID(),
              year_id: h.yearId,
              label: "ManageBac",
              starts_on: h.from,
              ends_on: h.to,
              added_by: caller.ctx.principalId,
            })
            .execute();
        for (const x of ops.subjects)
          await tx
            .insertInto("k12_subject")
            .values({
              org_id: org,
              id: x.id,
              programme_id: x.programmeId,
              name: x.name,
              group_name: x.group,
              source: "managebac",
            })
            .execute();
        for (const l of ops.links)
          await tx
            .insertInto("k12_ext")
            .values({ org_id: org, kind: l.kind, ext_id: l.extId, ogc_id: l.ogcId })
            .onConflict((oc) =>
              oc.columns(["org_id", "source", "kind", "ext_id"]).doUpdateSet({ ogc_id: l.ogcId }),
            )
            .execute();
        await tx
          .updateTable("k12_mb_connection")
          .set({ last_import: JSON.stringify(out) as never })
          .execute();
      }
      return {
        status: 200,
        body: { ok: true, structure: out },
        audit: {
          action: "school:manage",
          resource: { step: "managebac-structure" },
          outcome: "allowed" as const,
          after: { apply: B.data.apply, ...plan.counts },
        },
      };
    });
  });

  // MB-2a: teachers, classes and homerooms (org admin: the directory queue is theirs)
  app.secured("POST", "/v1/school/managebac/people", async (caller, req, reply) => {
    if (!canConnect(caller)) return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z
      .object({
        apply: z.boolean(),
        center: z
          .string()
          .regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
          .optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const d = iios?.directory;
    if (!d) return reply.code(503).send({ ok: false, reason: "iios_unavailable" });
    if (!secretsKey) return reply.code(501).send({ ok: false, reason: "secrets_key_missing" });
    const conn = await caller.tenant((tx) =>
      tx.selectFrom("k12_mb_connection").select(["host", "token_box"]).executeTakeFirst(),
    );
    const token = conn ? open(secretsKey, conn.token_box, AAD(caller.ctx.orgId)) : null;
    if (!conn || !token) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const grant = (req.headers.authorization ?? "").slice(7).trim();
    let mb: MbPeople;
    try {
      mb = await fetchPeople(mbClient(conn.host as MbHost, token, fetchFn, pauseMs));
    } catch (e) {
      const st = e instanceof MbError ? e.status : 0;
      return reply.code(502).send({
        ok: false,
        reason: st === 401 || st === 403 ? "token_refused" : "managebac_unreachable",
      });
    }
    const dir = await d.state(grant, caller.ctx.orgId, []);
    if (dir === "denied") return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!dir) return reply.code(503).send({ ok: false, reason: "iios_unavailable" });
    const state = await caller.tenant(async (tx): Promise<PeopleState> => {
      const [
        centers,
        teachers,
        staff,
        classes,
        k12c,
        ct,
        programmes,
        years,
        terms,
        grades,
        subjects,
        homerooms,
        ext,
      ] = await Promise.all([
        tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute(),
        tx.selectFrom("teacher").select(["id", "principal_id"]).execute(),
        tx.selectFrom("staff_member").select(["principal_id", "display_name"]).execute(),
        tx.selectFrom("class").select(["id", "teacher_id"]).execute(),
        tx.selectFrom("k12_class").select(["class_id", "grade_id"]).execute(),
        tx.selectFrom("k12_class_teacher").select(["class_id", "teacher_id"]).execute(),
        tx
          .selectFrom("k12_programme")
          .select(["id", "preset"])
          .orderBy("sort")
          .orderBy("name")
          .execute(),
        tx.selectFrom("k12_year").select(["id", "programme_id", "is_current"]).execute(),
        tx.selectFrom("k12_term").select(["id", "year_id"]).execute(),
        tx.selectFrom("k12_grade").select(["id", "programme_id", "number", "label"]).execute(),
        tx.selectFrom("k12_subject").select(["id", "programme_id", "name"]).execute(),
        tx
          .selectFrom("k12_homeroom")
          .select(["id", "year_id", "name", "teacher_id", "grade_id"])
          .execute(),
        tx
          .selectFrom("k12_ext")
          .select(["kind", "ext_id", "ogc_id"])
          .where("source", "=", "managebac")
          .execute(),
      ]);
      const emails = new Map<string, string>();
      for (const x of dir.signIn) if (x.email) emails.set(x.email.toLowerCase(), x.principal);
      return {
        centers,
        teachers,
        emails,
        staff: new Map(staff.map((x) => [x.principal_id, x.display_name])),
        classes,
        k12Classes: new Map(k12c.map((x) => [x.class_id, x.grade_id])),
        classTeachers: new Set(ct.map((x) => `${x.class_id}|${x.teacher_id}`)),
        programmes,
        years,
        terms,
        grades,
        subjects,
        homerooms,
        ext,
        pending: dir.requests.some((r) => r.state === "pending"),
      };
    });
    const { plan, ops } = planPeople(mb, state, B.data.center ?? null);
    let queued = 0;
    let failed = 0;
    if (B.data.apply) {
      if (!plan.center && ops.create.length)
        return reply.code(409).send({ ok: false, reason: "no_center" });
      const ask = async (kind: string, payload: Record<string, unknown>) => {
        const r = await d.request(grant, caller.ctx.orgId, kind, payload).catch(() => null);
        const id = r && r.status === 200 ? (r.body as { id?: string }).id : undefined;
        if (r && r.status === 200) queued++;
        else failed++;
        return id ?? null;
      };
      const invited = new Map<string, string>();
      for (const t of ops.invite.slice(0, 600)) {
        const id = await ask("add_person", { role: "teacher", name: t.name, email: t.email });
        if (id) {
          invited.set(t.mbId, id);
          ops.links.push({ kind: "teacher", extId: t.mbId, ogcId: id });
        }
      }
      for (const k of ops.create.slice(0, 800)) {
        const teacher = k.teacher.ogc ?? (k.teacher.mb ? invited.get(k.teacher.mb) : undefined);
        const id = await ask("add_class", {
          name: k.name,
          center: plan.center!.id,
          ...(teacher ? { teacher } : {}),
        });
        if (id) ops.links.push({ kind: "class", extId: k.mbId, ogcId: id });
      }
      for (const x of ops.setTeacher)
        await ask("set_class_teacher", { class: x.classId, teacher: x.teacherId });
    }
    await caller.write<unknown>("POST /v1/school/managebac/people", B.data, async (tx) => {
      const out: PeoplePlan = {
        at: new Date(caller.now()).toISOString(),
        applied: B.data.apply,
        ...plan,
        pending: plan.pending || queued > 0,
        queued,
        failed,
      };
      if (B.data.apply) {
        const org = caller.ctx.orgId;
        for (const l of ops.links)
          await tx
            .insertInto("k12_ext")
            .values({ org_id: org, kind: l.kind, ext_id: l.extId, ogc_id: l.ogcId })
            .onConflict((oc) =>
              oc.columns(["org_id", "source", "kind", "ext_id"]).doUpdateSet({ ogc_id: l.ogcId }),
            )
            .execute();
        for (const x of ops.subjects)
          await tx
            .insertInto("k12_subject")
            .values({
              org_id: org,
              id: x.id,
              programme_id: x.programmeId,
              name: x.name,
              group_name: "",
              source: "managebac",
            })
            .onConflict((oc) => oc.doNothing())
            .execute();
        for (const x of ops.regrade)
          await tx
            .updateTable("k12_class")
            .set({ grade_id: x.gradeId })
            .where("class_id", "=", x.classId)
            .execute();
        for (const x of ops.homeroomGrade)
          await tx
            .updateTable("k12_homeroom")
            .set({ grade_id: x.gradeId })
            .where("id", "=", x.id)
            .execute();
        for (const a of ops.attach)
          await tx
            .insertInto("k12_class")
            .values({
              org_id: org,
              class_id: a.classId,
              year_id: a.yearId,
              subject_id: a.subjectId,
              grade_id: a.gradeId,
            })
            .onConflict((oc) => oc.columns(["org_id", "class_id"]).doNothing())
            .execute();
        const attached = new Set(
          (await tx.selectFrom("k12_class").select("class_id").execute()).map((x) => x.class_id),
        );
        for (const c of ops.coTeachers)
          if (attached.has(c.classId))
            await tx
              .insertInto("k12_class_teacher")
              .values({
                org_id: org,
                class_id: c.classId,
                teacher_id: c.teacherId,
                role: "co_teacher",
              })
              .onConflict((oc) => oc.columns(["org_id", "class_id", "teacher_id"]).doNothing())
              .execute();
        for (const h of ops.homerooms)
          await tx
            .insertInto("k12_homeroom")
            .values({
              org_id: org,
              id: h.id,
              year_id: h.yearId,
              grade_id: h.gradeId,
              name: h.name,
              teacher_id: h.teacherId,
            })
            .execute();
        for (const h of ops.homeroomTeacher)
          await tx
            .updateTable("k12_homeroom")
            .set({ teacher_id: h.teacherId })
            .where("id", "=", h.id)
            .execute();
        // MB-2i: the list of unassigned people is shown with a preview, not kept
        const kept = out.unassigned
          ? { ...out, unassigned: { count: out.unassigned.count, skipped: out.unassigned.skipped } }
          : out;
        await tx
          .updateTable("k12_mb_connection")
          .set({ last_people: JSON.stringify(kept) as never })
          .execute();
      }
      return {
        status: 200,
        body: { ok: true, people: out },
        audit: {
          action: "school:manage",
          resource: { step: "managebac-people" },
          outcome: "allowed" as const,
          after: {
            apply: B.data.apply,
            invite: plan.teachers.invite,
            create: plan.classes.create,
            attach: plan.classes.attach,
            homerooms: plan.homerooms.create,
            unassigned: plan.unassigned?.count ?? 0,
            queued,
            failed,
          },
        },
      };
    });
  });

  /*
   * MB-2i (owner 27/12): the administrator's choice for ManageBac people who teach no class —
   * staff with Basic access (until given department roles), a teacher with no class yet, or skip.
   * Invited through the directory queue like the teachers (sign-in with that e-mail; no e-mail sent).
   */
  const Choice = z
    .object({
      center: z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
        .optional(),
      choices: z
        .array(
          z.object({
            mbId: z.string().regex(/^[0-9A-Za-z_-]{1,40}$/),
            as: z.enum(["staff", "teacher", "skip"]),
          }),
        )
        .min(1)
        .max(100),
    })
    .strict();
  app.secured("POST", "/v1/school/managebac/unassigned", async (caller, req, reply) => {
    if (!canConnect(caller)) return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = Choice.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const d = iios?.directory;
    if (!d) return reply.code(503).send({ ok: false, reason: "iios_unavailable" });
    if (!secretsKey) return reply.code(501).send({ ok: false, reason: "secrets_key_missing" });
    const ref = await caller.tenant(async (tx) => ({
      conn: await tx
        .selectFrom("k12_mb_connection")
        .select(["host", "token_box"])
        .executeTakeFirst(),
      centers: await tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute(),
      ext: await tx
        .selectFrom("k12_ext")
        .select(["kind", "ext_id"])
        .where("source", "=", "managebac")
        .where("kind", "in", ["teacher", "staff", "skip"])
        .execute(),
    }));
    const token = ref.conn ? open(secretsKey, ref.conn.token_box, AAD(caller.ctx.orgId)) : null;
    if (!ref.conn || !token) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const center = B.data.center ?? ref.centers[0]?.id;
    const wantsStaff = B.data.choices.some((c) => c.as === "staff");
    if (wantsStaff && (!center || !ref.centers.some((c) => c.id === center)))
      return reply.code(409).send({ ok: false, reason: "no_center" });
    const grant = (req.headers.authorization ?? "").slice(7).trim();
    let teachers: { id: string; email: string; name: string }[];
    try {
      teachers = await fetchTeachers(mbClient(ref.conn.host as MbHost, token, fetchFn, pauseMs));
    } catch (e) {
      const st = e instanceof MbError ? e.status : 0;
      return reply.code(502).send({
        ok: false,
        reason: st === 401 || st === 403 ? "token_refused" : "managebac_unreachable",
      });
    }
    const dir = await d.state(grant, caller.ctx.orgId, []);
    if (dir === "denied") return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!dir) return reply.code(503).send({ ok: false, reason: "iios_unavailable" });
    const known = new Set(dir.signIn.map((x) => x.email?.toLowerCase()).filter(Boolean));
    const done = new Set(ref.ext.map((x) => x.ext_id));
    const byId = new Map(teachers.map((t) => [t.id, t]));
    const links: { kind: "teacher" | "staff" | "skip"; extId: string; ogcId: string }[] = [];
    const staffIds: string[] = [];
    let failed = 0;
    for (const c of B.data.choices) {
      const t = byId.get(c.mbId);
      // gone from ManageBac, already in OGC, or already chosen: nothing to do
      if (!t || known.has(t.email) || (done.has(c.mbId) && c.as !== "skip")) {
        if (!t) failed++;
        continue;
      }
      if (c.as === "skip") {
        links.push({ kind: "skip", extId: c.mbId, ogcId: "-" });
        continue;
      }
      const name = t.name.slice(0, 120) || t.email;
      const payload =
        c.as === "staff"
          ? { role: "staff", name, email: t.email, center: center!, policy: BASIC_POLICY }
          : { role: "teacher", name, email: t.email };
      const r = await d.request(grant, caller.ctx.orgId, "add_person", payload).catch(() => null);
      const id = r && r.status === 200 ? (r.body as { id?: unknown }).id : undefined;
      if (typeof id !== "string") {
        failed++;
        continue;
      }
      links.push({ kind: c.as, extId: c.mbId, ogcId: id });
      if (c.as === "staff") staffIds.push(id);
      known.add(t.email);
    }
    const count = (k: string) => links.filter((l) => l.kind === k).length;
    await caller.write<UnassignedResult>(
      "POST /v1/school/managebac/unassigned",
      B.data,
      async (tx) => {
        const org = caller.ctx.orgId;
        for (const l of links)
          await tx
            .insertInto("k12_ext")
            .values({ org_id: org, kind: l.kind, ext_id: l.extId, ogc_id: l.ogcId })
            .onConflict((oc) =>
              oc.columns(["org_id", "source", "kind", "ext_id"]).doUpdateSet({ ogc_id: l.ogcId }),
            )
            .execute();
        for (const id of staffIds)
          await tx
            .insertInto("staff_access")
            .values({
              org_id: org,
              principal_id: id,
              roles: [],
              centers: [],
              policy_ref: null,
              updated_by: caller.ctx.principalId,
              updated_at: new Date(caller.now()),
            })
            .onConflict((oc) => oc.columns(["org_id", "principal_id"]).doNothing())
            .execute();
        const body: UnassignedResult = {
          ok: true,
          staff: count("staff"),
          teachers: count("teacher"),
          skipped: count("skip"),
          failed,
        };
        return {
          status: 200,
          body,
          audit: {
            action: "school:manage",
            resource: { step: "managebac-unassigned" },
            outcome: "allowed" as const,
            after: { staff: body.staff, teachers: body.teachers, skipped: body.skipped, failed },
          },
        };
      },
    );
  });

  // MB-2b: class timetables, in chunks of 40 classes (one ManageBac call each)
  const CHUNK = 40;
  // nginx gives the API about 15 s: fetch for 6 s, then answer (the rest is the next call)
  const BUDGET_MS = 6_000;
  const DEADLINE_MS = 9_000;
  // a programme's period numbering, kept a while (one ManageBac call less per part)
  const offsetCache = new Map<string, { off: number; until: number }>();
  app.secured("POST", "/v1/school/managebac/timetable", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff")
      return reply.code(403).send({ ok: false, reason: "not_staff" });
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    if (!canImport(caller)) return reply.code(403).send({ ok: false, reason: "access_policy" });
    const B = z
      .object({ offset: z.number().int().min(0).max(5000) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    if (!secretsKey) return reply.code(501).send({ ok: false, reason: "secrets_key_missing" });
    const conn = await caller.tenant((tx) =>
      tx.selectFrom("k12_mb_connection").select(["host", "token_box"]).executeTakeFirst(),
    );
    const token = conn ? open(secretsKey, conn.token_box, AAD(caller.ctx.orgId)) : null;
    if (!conn || !token) return reply.code(409).send({ ok: false, reason: "not_connected" });
    type Row = {
      ext_id: string;
      class_id: string;
      year_id: string;
      programme_id: string;
      preset: string;
      starts_on: string;
      ends_on: string;
    };
    const all = await caller.tenant((tx) =>
      sql<Row>`
        select e.ext_id, k.class_id, k.year_id, y.programme_id, p.preset, y.starts_on::text, y.ends_on::text
          from k12_ext e join k12_class k on k.class_id = e.ogc_id join k12_year y on y.id = k.year_id
          join k12_programme p on p.id = y.programme_id
         where e.source = 'managebac' and e.kind = 'class'
         order by k.class_id`
        .execute(tx)
        .then((r) => r.rows),
    );
    // a call stays well under the proxy's 60 s: it stops after BUDGET_MS and says where to go on
    const started = Date.now();
    const chunk: Row[] = [];
    const c = mbClient(conn.host as MbHost, token, fetchFn, pauseMs, started + DEADLINE_MS);
    const read: { row: Row; slots: ReturnType<typeof slotsOf> }[] = [];
    const unread: string[] = [];
    for (const row of all.slice(B.data.offset, B.data.offset + CHUNK)) {
      if (chunk.length && Date.now() - started > BUDGET_MS) break;
      chunk.push(row);
      try {
        const tt = await c.get(`/v2p3/classes/${encodeURIComponent(row.ext_id)}/timetable`);
        read.push({ row, slots: slotsOf(tt, row.starts_on, row.ends_on) });
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        if (st === 401 || st === 403)
          return reply.code(502).send({ ok: false, reason: "token_refused" });
        // out of time: this class is the next call's first
        if (
          (e instanceof MbError && /out of time|rate limited/.test(e.message)) ||
          Date.now() > started + DEADLINE_MS - 500
        ) {
          chunk.pop();
          break;
        }
        // one class ManageBac cannot give now: left as it is, the others go on
        unread.push(row.ext_id);
      }
    }
    if (!chunk.length && B.data.offset < all.length)
      return reply.code(502).send({ ok: false, reason: "managebac_unreachable" });
    if (chunk.length && !read.length)
      return reply.code(502).send({ ok: false, reason: "managebac_unreachable" });
    // the programme's period numbering (API → what the school sees)
    const offsets = new Map<string, number>();
    const day = vnToday(caller.now());
    for (const r of read)
      if (!offsets.has(r.row.programme_id)) {
        const key = `${caller.ctx.orgId}|${r.row.programme_id}`;
        const hit = offsetCache.get(key);
        const off =
          hit && hit.until > Date.now()
            ? hit.off
            : await periodOffset(c, r.row.ext_id, day, r.row.preset);
        // an answer cut by the deadline is a guess: not kept
        if (Date.now() < started + DEADLINE_MS - 500)
          offsetCache.set(key, { off, until: Date.now() + 10 * 60_000 });
        offsets.set(r.row.programme_id, off);
      }
    const raw = new Map(read.map((r) => [r, r.slots]));
    const shift = () => {
      for (const r of read) {
        const off = offsets.get(r.row.programme_id) ?? 0;
        r.slots = raw
          .get(r)!
          .map((x) => ({ ...x, period: x.period + off }))
          .filter((x) => x.period >= 0 && x.period <= 20);
      }
    };
    shift();
    await caller.write<unknown>("POST /v1/school/managebac/timetable", B.data, async (tx) => {
      await sql`select pg_advisory_xact_lock(hashtext('schedule:' || ${caller.ctx.orgId}))`.execute(
        tx,
      );
      const org = caller.ctx.orgId;
      const out: TimetableImportResult = {
        done: chunk.length,
        total: all.length,
        next: B.data.offset + chunk.length < all.length ? B.data.offset + chunk.length : null,
        unread: unread.length,
        slots: 0,
        noSlots: 0,
        missingPeriods: [],
        placeholders: [],
        skippedYears: [],
        timetables: [],
      };
      const names = new Map(
        (await tx.selectFrom("k12_programme").select(["id", "name"]).execute()).map((p) => [
          p.id,
          p.name,
        ]),
      );
      // the bell schedule of each programme: period number → id (placeholders when it has none)
      const periodsOf = new Map<string, Map<number, string>>();
      const missing = new Map<string, Set<number>>();
      for (const programmeId of [...new Set(read.map((r) => r.row.programme_id))]) {
        let lessons = await tx
          .selectFrom("k12_period")
          .select(["id", "label", "kind"])
          .where("programme_id", "=", programmeId)
          .execute();
        if (!lessons.length) {
          const max = Math.max(
            11,
            ...read
              .filter((r) => r.row.programme_id === programmeId)
              .flatMap((r) => r.slots.map((s) => s.period)),
          );
          const made = placeholderPeriods((offsets.get(programmeId) ?? 0) < 0 ? 0 : 1, max).map(
            (p) => ({ id: randomUUID(), ...p }),
          );
          for (const p of made)
            await tx
              .insertInto("k12_period")
              .values({
                org_id: org,
                id: p.id,
                programme_id: programmeId,
                label: p.label,
                starts_at: p.startsAt,
                ends_at: p.endsAt,
                kind: "lesson",
              })
              .execute();
          lessons = made.map((p) => ({ id: p.id, label: p.label, kind: "lesson" as const }));
          out.placeholders.push(names.get(programmeId) ?? programmeId);
        }
        const m = new Map<number, string>();
        for (const p of lessons) {
          const n = p.kind === "lesson" ? periodNumber(p.label) : null;
          if (n !== null && !m.has(n)) m.set(n, p.id);
        }
        periodsOf.set(programmeId, m);
        // a bell schedule with numbered breaks shows ManageBac's numbering: keep the offset
        // (0 or -1) that leaves the fewest lessons on a break or on no period
        const breaks = lessons.filter((p) => p.kind === "break").map((p) => periodNumber(p.label));
        if (breaks.some((n) => n !== null)) {
          const mine = read.filter((r) => r.row.programme_id === programmeId);
          const misses = (off: number) =>
            mine.reduce((n, r) => n + raw.get(r)!.filter((x) => !m.has(x.period + off)).length, 0);
          const now = offsets.get(programmeId) ?? 0;
          const other = now === 0 ? -1 : 0;
          if (misses(other) < misses(now)) offsets.set(programmeId, other);
        }
      }
      shift();
      // one "ManageBac" timetable per year (weekly), unless the year already has another for those dates
      const ttOf = new Map<string, string | null>();
      for (const r of read) {
        const y = r.row;
        if (!ttOf.has(y.year_id)) {
          const tts = (
            await sql<{
              id: string;
              label: string;
              starts_on: string;
              ends_on: string;
              weekdays: number[];
            }>`
              select id, label, starts_on::text, ends_on::text, weekdays from k12_timetable where year_id = ${y.year_id}`.execute(
              tx,
            )
          ).rows;
          const mine = tts.find((x) => x.label === "ManageBac");
          const other = tts.find(
            (x) => x.label !== "ManageBac" && x.starts_on <= y.ends_on && y.starts_on <= x.ends_on,
          );
          if (mine) ttOf.set(y.year_id, mine.id);
          else if (other) {
            ttOf.set(y.year_id, null);
            const label = (
              await tx
                .selectFrom("k12_year")
                .select("label")
                .where("id", "=", y.year_id)
                .executeTakeFirst()
            )?.label;
            out.skippedYears.push(`${names.get(y.programme_id) ?? ""} ${label ?? ""}`.trim());
          } else {
            const id = randomUUID();
            await tx
              .insertInto("k12_timetable")
              .values({
                org_id: org,
                id,
                year_id: y.year_id,
                label: "ManageBac",
                cycle: "weekly",
                weekdays: [1, 2, 3, 4, 5],
                cycle_days: 5,
                starts_on: y.starts_on,
                ends_on: y.ends_on,
                generated_at: null,
                generated_by: null,
                created_by: caller.ctx.principalId,
                created_at: new Date(caller.now()),
              })
              .execute();
            ttOf.set(y.year_id, id);
          }
          const id = ttOf.get(y.year_id);
          if (id)
            out.timetables.push({
              year: y.year_id,
              programme: names.get(y.programme_id) ?? "",
              id,
            });
        }
        const tt = ttOf.get(y.year_id);
        if (!tt) continue;
        if (!r.slots.length) out.noSlots++;
        // the class's slots are ManageBac's: replace them
        await tx
          .deleteFrom("k12_slot")
          .where("timetable_id", "=", tt)
          .where("class_id", "=", y.class_id)
          .execute();
        const pm = periodsOf.get(y.programme_id)!;
        const rows = [];
        for (const s of r.slots) {
          const pid = pm.get(s.period);
          if (!pid) {
            if (!missing.has(y.programme_id)) missing.set(y.programme_id, new Set());
            missing.get(y.programme_id)!.add(s.period);
            continue;
          }
          rows.push({
            org_id: org,
            timetable_id: tt,
            day: s.day,
            period_id: pid,
            class_id: y.class_id,
            room: s.room,
          });
        }
        if (rows.length) {
          await tx
            .insertInto("k12_slot")
            .values(rows)
            .onConflict((oc) => oc.doNothing())
            .execute();
          out.slots += rows.length;
          const days = [...new Set(rows.map((x) => x.day))];
          if (days.some((d) => d > 5))
            await sql`update k12_timetable set weekdays = (select array_agg(distinct d order by d) from unnest(weekdays || ${days}::int[]) d) where id = ${tt}`.execute(
              tx,
            );
        }
      }
      out.offsets = [...offsets].map(([p, offset]) => ({ programme: names.get(p) ?? p, offset }));
      out.missingPeriods = [...missing].map(([p, s]) => ({
        programme: names.get(p) ?? p,
        periods: [...s].sort((a, b) => a - b),
      }));
      return {
        status: 200,
        body: { ok: true, timetable: out },
        audit: {
          action: "school:manage",
          resource: { step: "managebac-timetable" },
          outcome: "allowed" as const,
          after: {
            offset: B.data.offset,
            done: out.done,
            slots: out.slots,
            placeholders: out.placeholders.length,
          },
        },
      };
    });
  });

  // K12-MB-3c: photos (fetched from ManageBac, never stored) and parents' phone numbers
  registerMbPhotos(app, {
    isK12,
    canConnect,
    canImport,
    fetchFn,
    token: async (caller) => {
      if (!secretsKey) return null;
      const conn = await caller.tenant((tx) =>
        tx.selectFrom("k12_mb_connection").select(["token_box"]).executeTakeFirst(),
      );
      return conn ? open(secretsKey, conn.token_box, AAD(caller.ctx.orgId)) : null;
    },
  });

  const client = async (caller: Caller, deadline: number) => {
    if (!secretsKey) return null;
    const conn = await caller.tenant((tx) =>
      tx.selectFrom("k12_mb_connection").select(["host", "token_box"]).executeTakeFirst(),
    );
    const token = conn ? open(secretsKey, conn.token_box, AAD(caller.ctx.orgId)) : null;
    return conn && token ? mbClient(conn.host as MbHost, token, fetchFn, pauseMs, deadline) : null;
  };
  // K12-MB-4: units (with their planner) and coursework
  registerMbUnits(app, { isK12, canImport, client });
  // SP-2a: homeroom attendance, read only
  registerMbAttendance(app, { isK12, canImport, client });
  // SP-2b: class (per-period) attendance, read only
  registerMbClassAttendance(app, { isK12, canImport, client });
  registerMbBehaviour(app, { isK12, canImport, client });

  // K12-MB-3b: students and parents
  registerMbStudents(app, {
    isK12,
    canConnect,
    canImport,
    iios,
    client: async (caller, deadline) => {
      if (!secretsKey) return null;
      const conn = await caller.tenant((tx) =>
        tx.selectFrom("k12_mb_connection").select(["host", "token_box"]).executeTakeFirst(),
      );
      const token = conn ? open(secretsKey, conn.token_box, AAD(caller.ctx.orgId)) : null;
      return conn && token
        ? mbClient(conn.host as MbHost, token, fetchFn, pauseMs, deadline)
        : null;
    },
  });
}
