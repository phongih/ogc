#!/usr/bin/env node
// K12-MB-0 (owner 24/12): a READ-ONLY probe of a school's ManageBac (API v2p3), to check that the
// OGC K-12 model (programmes, years and terms, calendar and holidays, homerooms = year groups,
// subject classes, timetable by period, attendance) fits the school's real data before any sync.
//
//  - GET only: every call goes through mbGet(), which refuses anything but a /v2p3/ GET.
//  - The token comes from the environment (MB_TOKEN), never from the command line or a file.
//  - The report holds counts, field NAMES and school-level facts (programmes, grades, years,
//    terms, holidays, rotation, attendance category labels). It never holds a person's name,
//    e-mail or id. Written to MB_OUT (default ./mb-probe.json, mode 0600) and summarised on stdout.
//
// Run (owner, on VM2 or any machine with Node 18+):
//   read -rsp "ManageBac token: " MB_TOKEN; echo; export MB_TOKEN; node ops/managebac/probe.mjs; unset MB_TOKEN
// Options (env): MB_HOST (default api.managebac.com), MB_SAMPLE (classes whose timetable is read,
// default 20), MB_DATE (a school day for the attendance sample, default the last weekday).
import { writeFileSync } from "node:fs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A GET-only client: pacing, 429 back-off, nothing but /v2p3/ paths. */
export function client({ host, token, fetchFn = fetch, pauseMs = 250 }) {
  let calls = 0;
  async function mbGet(path) {
    if (typeof path !== "string" || !path.startsWith("/v2p3/"))
      throw new Error(`refused path ${path}`);
    for (let attempt = 0; attempt < 5; attempt++) {
      if (calls++) await sleep(pauseMs);
      const res = await fetchFn(`https://${host}${path}`, {
        method: "GET",
        headers: { "auth-token": token, accept: "application/json" },
      });
      if (res.status === 429) {
        const wait = Number(res.headers.get("retry-after")) * 1000 || 1000 * 2 ** attempt;
        await sleep(Math.min(wait, 30_000));
        continue;
      }
      if (res.status === 404) return { __status: 404 };
      if (res.status === 401 || res.status === 403) return { __status: res.status };
      if (!res.ok) throw new Error(`${path.split("?")[0]} → HTTP ${res.status}`);
      return res.json();
    }
    throw new Error(`${path.split("?")[0]} → still rate limited`);
  }
  return { mbGet, calls: () => calls };
}

/** Every page of a list endpoint (meta.total_pages), capped. */
export async function all(mbGet, path, key, maxPages = 40) {
  const out = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= maxPages; page++) {
    const d = await mbGet(`${path}${sep}per_page=100&page=${page}`);
    if (d.__status) return { list: out, status: d.__status };
    out.push(...(d[key] ?? []));
    if (page >= (d.meta?.total_pages ?? 1)) break;
  }
  return { list: out, status: 200 };
}

const keysOf = (o) => (o && typeof o === "object" ? Object.keys(o).sort() : []);
const countBy = (list, f) => {
  const m = {};
  for (const x of list) {
    const k = String(f(x) ?? "—");
    m[k] = (m[k] ?? 0) + 1;
  }
  return m;
};
const range = (nums) => (nums.length ? [Math.min(...nums), Math.max(...nums)] : null);

/** ManageBac programme code → the OGC programme preset it would become */
export const PRESET = {
  ibpyp: "ib_pyp",
  pyp: "ib_pyp",
  ib_pyp: "ib_pyp",
  myp: "ib_myp",
  diploma: "ib_dp",
  dp: "ib_dp",
  igcse: "cambridge",
};

/** Holidays from a calendar: school weekdays between start and end that carry no rotation date
 * (runs across a weekend stay one holiday). */
export function holidaysOf(cal) {
  if (!cal?.start_date || !Array.isArray(cal.dates)) return [];
  const taught = new Set(cal.dates.map((d) => d.date));
  // weekend: days_off when it lists weekdays (0 = Sunday … 6 = Saturday), else Saturday and Sunday
  const off =
    Array.isArray(cal.days_off) &&
    cal.days_off.length &&
    cal.days_off.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)
      ? new Set(cal.days_off)
      : new Set([0, 6]);
  const runs = [];
  let open = null;
  for (
    let t = Date.parse(`${cal.start_date}T00:00:00Z`);
    t <= Date.parse(`${cal.end_date}T00:00:00Z`);
    t += 86_400_000
  ) {
    const d = new Date(t).toISOString().slice(0, 10);
    const wd = new Date(t).getUTCDay();
    if (off.has(wd)) continue; // a weekend of this school
    if (!taught.has(d)) {
      if (open) open.to = d;
      else runs.push((open = { from: d, to: d }));
    } else open = null;
  }
  return runs;
}

const lastWeekday = (now = Date.now()) => {
  let t = now - 86_400_000;
  while ([0, 6].includes(new Date(t).getUTCDay())) t -= 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
};

export async function probe(mbGet, { sample = 20, date = lastWeekday() } = {}) {
  const r = { at: new Date().toISOString(), notes: [] };

  // permissions of this token: write actions should be off for a probe
  const perms = await mbGet("/v2p3/auth/permissions");
  if (perms.__status) {
    r.token = { status: perms.__status };
    return r;
  }
  const grants = Object.entries(perms.permissions ?? perms ?? {}).flatMap(([res, acts]) =>
    (Array.isArray(acts) ? acts : Object.keys(acts ?? {})).map((a) => `${res}.${a}`),
  );
  const writes = grants.filter((g) =>
    /\.(create|update|destroy|archive|unarchive|add|remove|bulk|upsert|set|send)/.test(g),
  );
  r.token = { status: 200, grants: grants.length, writeGrants: writes.length };
  if (writes.length)
    r.notes.push(
      `the token can also WRITE (${writes.length} actions): make a read-only token for OGC`,
    );

  // the school and its programmes, grades, years and terms
  const school = (await mbGet("/v2p3/school")).school ?? {};
  r.school = { name: school.name ?? null, country: school.country ?? null, fields: keysOf(school) };
  const g0 = await mbGet("/v2p3/school/grades");
  const grades = g0.school?.programs ?? g0.programs ?? g0.grades ?? [];
  r.programmes = (Array.isArray(grades) ? grades : []).map((p) => ({
    code: p.code ?? p.program_code ?? p.name,
    name: p.name,
    ogcPreset: PRESET[p.code ?? p.program_code] ?? "other",
    grades: (p.grades ?? []).map((g) => ({
      label: g.label ?? g.name,
      number: g.grade_number ?? g.number ?? null,
    })),
  }));
  const years = (await all(mbGet, "/v2p3/school/academic-years", "academic_years")).list;
  const flat = Array.isArray(years) ? years : Object.values(years ?? {}).flat();
  r.years = flat.map((y) => ({
    programme: y.program ?? y.program_code ?? null,
    name: y.name,
    startsOn: y.starts_on ?? y.start_date,
    endsOn: y.ends_on ?? y.end_date,
    terms: (y.academic_terms ?? []).map((t) => ({
      name: t.name,
      startsOn: t.starts_on,
      endsOn: t.ends_on,
    })),
  }));

  // the calendar of each programme's current year: rotation and holidays
  const today = new Date().toISOString().slice(0, 10);
  r.calendars = [];
  for (const y of flat) {
    const s = y.starts_on ?? y.start_date;
    const e = y.ends_on ?? y.end_date;
    if (!(s <= today && today <= e)) continue;
    const code = y.program_code ?? y.program;
    const c = await mbGet(
      `/v2p3/school/programs/${encodeURIComponent(code)}/academic-years/${y.id}/calendar`,
    );
    if (c.__status) {
      r.calendars.push({ programme: code, year: y.name, status: c.__status });
      continue;
    }
    const cal = c.calendar ?? c;
    const hol = holidaysOf(cal);
    r.calendars.push({
      programme: code,
      year: y.name,
      type: cal.calendar_type ?? null,
      rotationCycle: cal.rotation_cycle ?? null,
      ignoreHolidays: cal.ignore_holidays ?? null,
      daysOff: cal.days_off ?? null,
      schoolDays: (cal.dates ?? []).length,
      rotationDays: range((cal.dates ?? []).map((d) => d.rotation_day).filter(Number.isFinite)),
      holidays: hol,
    });
    // attendance categories of that year (labels, not people)
    const cats = await mbGet(`/v2p3/school/academic-years/${y.id}/attendance_categories`);
    r.calendars.at(-1).attendanceCategories = (cats.attendance_categories ?? []).map((x) => ({
      status: x.status,
      label: x.label,
      abbreviation: x.abbreviation,
      enabled: x.enabled,
    }));
  }

  // subjects (names are curriculum, not people)
  const subjects = (await mbGet("/v2p3/school/subjects")).subjects ?? [];
  r.subjects = {
    count: Array.isArray(subjects) ? subjects.length : 0,
    fields: keysOf(subjects[0]),
  };

  // year groups = OGC homerooms; advisors by role (counts only)
  const yg = (await all(mbGet, "/v2p3/year-groups", "year_groups")).list;
  r.yearGroups = {
    count: yg.length,
    byProgramme: countBy(yg, (g) => g.program_code ?? g.program),
    students: yg.reduce((n, g) => n + (g.student_ids?.length ?? 0), 0),
    fields: keysOf(yg[0]),
    advisorRoles: {},
  };
  for (const g of yg.slice(0, 8)) {
    const a = await mbGet(`/v2p3/year-groups/${g.id}/advisors`);
    for (const x of a.advisors ?? a.year_group?.advisors ?? [])
      for (const role of [].concat(x.roles ?? x.role ?? x.abbreviation ?? []))
        r.yearGroups.advisorRoles[role] = (r.yearGroups.advisorRoles[role] ?? 0) + 1;
  }

  // classes = OGC subject classes
  const classes = (await all(mbGet, "/v2p3/classes?archived=false", "classes")).list;
  r.classes = {
    count: classes.length,
    byProgramme: countBy(classes, (c) => c.program_code ?? c.program),
    byGrade: countBy(classes, (c) => c.grade_number ?? c.grade),
    teachersPerClass: countBy(classes, (c) => (c.teachers ?? []).length),
    withoutSubject: classes.filter((c) => !c.subject_id && !c.subject_name).length,
    fields: keysOf(classes[0]),
  };

  // a sample of timetables: rotation days, periods, rooms
  const slots = [];
  let noTimetable = 0;
  for (const c of classes.slice(0, sample)) {
    const t = await mbGet(`/v2p3/classes/${c.id}/timetable`);
    const ys = t.timetable?.academic_years ?? [];
    const cur =
      ys.find((y) => (y.start_date ?? "") <= today && today <= (y.end_date ?? "")) ?? ys.at(-1);
    const s = (cur?.slots ?? []).filter((x) => x.enabled !== false);
    if (!s.length) noTimetable++;
    slots.push(...s);
  }
  r.timetable = {
    classesRead: Math.min(sample, classes.length),
    withoutSlots: noTimetable,
    slots: slots.length,
    days: range(slots.map((s) => Number(s.day)).filter(Number.isFinite)),
    periods: range(slots.map((s) => Number(s.period)).filter(Number.isFinite)),
    rooms: new Set(slots.map((s) => s.location).filter(Boolean)).size,
    slotFields: keysOf(slots[0]),
  };

  // attendance on one day: counts by status only
  if (yg[0]) {
    const h = await mbGet(`/v2p3/year-groups/${yg[0].id}/homeroom/attendance/date/${date}`);
    const rows = h.students ?? h.attendance ?? h.homeroom_attendance?.students ?? [];
    r.homeroomAttendance = {
      date,
      status: h.__status ?? 200,
      rows: Array.isArray(rows) ? rows.length : 0,
      byStatus: Array.isArray(rows) ? countBy(rows, (x) => x.status ?? x.attendance?.status) : {},
      fields: keysOf(Array.isArray(rows) ? rows[0] : null),
    };
  }
  if (classes[0]) {
    const a = await mbGet(`/v2p3/classes/${classes[0].id}/attendance/date/${date}`);
    r.classAttendance = {
      date,
      status: a.__status ?? 200,
      topFields: keysOf(a),
      fields: keysOf(a.attendance ?? a.students?.[0]),
    };
  }

  // people: totals and field names only
  r.people = {};
  for (const [k, path] of [
    ["students", "/v2p3/students"],
    ["teachers", "/v2p3/teachers"],
    ["parents", "/v2p3/parents"],
    ["memberships", "/v2p3/memberships"],
  ]) {
    const d = await mbGet(`${path}?per_page=1&page=1`);
    r.people[k] = d.__status
      ? { status: d.__status }
      : { total: d.meta?.total_count ?? null, fields: keysOf((d[k] ?? [])[0]) };
  }
  return r;
}

/** MB → OGC: where the data fits and where it does not. */
export function mapping(r) {
  const out = [];
  const ok = (what, line) => out.push(["fits", what, line]);
  const gap = (what, line) => out.push(["gap", what, line]);
  for (const p of r.programmes ?? [])
    (p.ogcPreset === "other" ? gap : ok)(
      "programme",
      `${p.code} (${p.grades.length} grades) → OGC preset ${p.ogcPreset}`,
    );
  for (const c of r.calendars ?? []) {
    if (c.status) {
      gap("calendar", `${c.programme} ${c.year}: HTTP ${c.status}`);
      continue;
    }
    ok(
      "calendar",
      c.rotationCycle && c.rotationCycle > 1
        ? `${c.programme}: rotation of ${c.rotationCycle} days → OGC timetable cycle "rotation", ${c.rotationCycle} days`
        : `${c.programme}: weekly → OGC timetable cycle "weekly"`,
    );
    ok("holidays", `${c.programme}: ${c.holidays.length} holiday runs → k12_holiday`);
    const cats = (c.attendanceCategories ?? []).filter((x) => x.enabled !== false);
    const extra = cats.filter((x) => !/present|absent|late/i.test(x.status ?? ""));
    (cats.length > 4 || extra.length ? gap : ok)(
      "attendance",
      `${c.programme}: ${cats.length} categories (${cats.map((x) => x.label).join(", ")}) → OGC present / late / absent / excused`,
    );
  }
  ok(
    "homerooms",
    `${r.yearGroups?.count ?? 0} year groups → k12_homeroom; advisor roles ${Object.keys(r.yearGroups?.advisorRoles ?? {}).join(", ") || "—"}`,
  );
  ok(
    "classes",
    `${r.classes?.count ?? 0} classes → k12_class (${r.classes?.withoutSubject ?? 0} without a subject)`,
  );
  const t = r.timetable ?? {};
  (t.periods ? ok : gap)(
    "timetable",
    t.periods
      ? `days ${t.days?.join("–")}, periods ${t.periods.join("–")} → k12_slot; OGC needs a bell schedule with periods 1–${t.periods[1]} (times are not in the MB timetable)`
      : "no slots in the sample",
  );
  gap(
    "excusals",
    "MB excusals cover 1–12 days per parent request; OGC excuses are per session (map to each session of those days)",
  );
  return out;
}

async function main() {
  const token = process.env.MB_TOKEN;
  if (!token) {
    console.error(
      'MB_TOKEN is not set. Run: read -rsp "ManageBac token: " MB_TOKEN; echo; export MB_TOKEN',
    );
    process.exit(2);
  }
  const host = process.env.MB_HOST || "api.managebac.com";
  const c = client({ host, token });
  const r = await probe(c.mbGet, {
    sample: Number(process.env.MB_SAMPLE) || 20,
    ...(process.env.MB_DATE ? { date: process.env.MB_DATE } : {}),
  });
  r.host = host;
  r.calls = c.calls();
  if (r.token?.status !== 200) {
    console.error(`The token was refused (HTTP ${r.token?.status}). Check the token and MB_HOST.`);
    process.exit(1);
  }
  r.mapping = mapping(r);
  const file = process.env.MB_OUT || "mb-probe.json";
  writeFileSync(file, JSON.stringify(r, null, 2), { mode: 0o600 });
  console.log(`ManageBac ${host} · ${r.school.name ?? "?"} · ${r.calls} GET calls`);
  console.log(`token: ${r.token.grants} permissions, ${r.token.writeGrants} of them write`);
  console.log(
    `programmes: ${(r.programmes ?? []).map((p) => `${p.code}(${p.grades.length})`).join(" ")}`,
  );
  console.log(
    `years: ${(r.years ?? []).map((y) => `${y.programme}:${y.name}[${y.terms.length} terms]`).join(" ")}`,
  );
  console.log(
    `year groups ${r.yearGroups.count} · classes ${r.classes.count} · subjects ${r.subjects.count}`,
  );
  console.log(
    `people: ${Object.entries(r.people)
      .map(([k, v]) => `${k} ${v.total ?? v.status}`)
      .join(" · ")}`,
  );
  console.log("\nMB → OGC");
  for (const [kind, what, line] of r.mapping)
    console.log(`  ${kind === "fits" ? "✓" : "△"} ${what.padEnd(10)} ${line}`);
  for (const n of r.notes) console.log(`  ! ${n}`);
  console.log(`\nFull report (counts and field names, no personal data): ${file}`);
}

if (import.meta.url === `file://${process.argv[1]}`)
  main().catch((e) => {
    console.error(`probe failed: ${e.message}`);
    process.exit(1);
  });
