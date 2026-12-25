/*
 * K12-2a (owner 24/12, OGC-ADR-088): the Timetable tab of the School pages.
 *  - Timetable: days × periods; each cell lists the subject classes placed there, clashes in red
 *    (a teacher, a room or students in two classes at once). Filter by teacher or class.
 *  - Bell schedule: the periods and breaks of the programme.
 *  - Holidays: the year's days off (one holiday may go to several years at once).
 *  - Import: rows from Excel / Google Sheets replace the timetable's slots.
 *  - Generate: the school days from today become sessions (attendance by period, Teaching Mode,
 *    excuses and the family schedule then work as for any class).
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type {
  GenerateResult,
  SchoolOverview,
  SchoolPeriod,
  SchoolTimetable,
  TimetableClash,
  TimetableImportRow,
  TimetableView,
} from "@ogc/contracts";
import { Button, Card, Chip, EmptyState, ErrorState, Spinner, StatTile } from "../ui";
import { useT } from "../i18n";
import { platformApi, type SchoolWriteResult } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT, Problem, useSchoolWrite } from "./schoolKit";
import {
  bellRowsOfText,
  periodNumber,
  rowsOfFile,
  rowsOfPaste,
  timetableTemplate,
  type ParsedRows,
} from "./timetableKit";
import { download, ImportError } from "../features/studio/importKit";

type View = "grid" | "bells" | "holidays" | "import" | "generate";
const VIEWS: { id: View; label: string; manage?: boolean }[] = [
  { id: "grid", label: "Timetable" },
  { id: "bells", label: "Bell schedule" },
  { id: "holidays", label: "Holidays" },
  { id: "import", label: "Import from Excel", manage: true },
  { id: "generate", label: "Generate sessions", manage: true },
];
const WEEKDAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const IMPORT_PROBLEM: Record<string, string> = {
  class: "no subject class of this year has that name",
  period: "no period has that name",
  break: "that period is a break",
  day: "that day is not in this timetable",
};

/** the day labels of a timetable */
function daysOf(
  tt: SchoolTimetable,
  t: (k: string, v?: Record<string, string | number>) => string,
) {
  return tt.cycle === "weekly"
    ? tt.weekdays.map((d) => ({ day: d, label: t(WEEKDAY[d - 1]!) }))
    : Array.from({ length: tt.cycleDays }, (_, i) => ({
        day: i + 1,
        label: t("Day {n}", { n: i + 1 }),
      }));
}

export function TimetableTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const s = useSignedIn();
  const [params, setParams] = useSearchParams();
  const programme = o.programmes.some((p) => p.id === params.get("tp"))
    ? params.get("tp")!
    : (o.programmes[0]?.id ?? "");
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next))
      if (v) p.set(k, v);
      else p.delete(k);
    setParams(p);
  };
  const q = useQuery({
    queryKey: ["school", "timetable", programme, params.get("ty"), params.get("tt")],
    queryFn: () =>
      platformApi.schoolTimetable(s, {
        programme,
        year: params.get("ty") ?? undefined,
        timetable: params.get("tt") ?? undefined,
      }),
    enabled: !!programme,
  });
  if (!programme) return <EmptyState title="No programme yet." hint="Add a programme first." />;
  if (q.isLoading) return <Spinner label="Loading the timetable" />;
  if (q.isError)
    return <ErrorState message="Could not load the timetable." onRetry={() => q.refetch()} />;
  const v = q.data!;
  const views = VIEWS.filter((x) => v.canManage || !x.manage);
  const view = (views.find((x) => x.id === params.get("tv"))?.id ?? "grid") as View;
  const lessons = v.periods.filter((p) => p.kind === "lesson").length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Programme">
          <select
            className={INPUT}
            value={programme}
            aria-label={t("Programme")}
            onChange={(e) => set({ tp: e.target.value, ty: null, tt: null })}
          >
            {o.programmes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        {v.years.length ? (
          <Field label="School year">
            <select
              className={INPUT}
              value={v.yearId ?? ""}
              aria-label={t("School year")}
              onChange={(e) => set({ ty: e.target.value, tt: null })}
            >
              {v.years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.label}
                  {y.current ? ` · ${t("current")}` : ""}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {v.timetables.length ? (
          <Field label="Timetable">
            <select
              className={INPUT}
              value={v.timetable?.id ?? ""}
              aria-label={t("Timetable")}
              onChange={(e) => set({ tt: e.target.value })}
            >
              {v.timetables.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label} ({x.startsOn} → {x.endsOn})
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      {!v.yearId ? (
        <EmptyState title="No school year yet." hint="Add a school year of this programme first." />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <StatTile label={t("Periods")} value={lessons} icon="clock" tone="blue" />
            <StatTile label={t("Holidays")} value={v.holidays.length} icon="star" tone="orange" />
            <StatTile
              label={t("School days")}
              value={v.schoolDays}
              hint={v.timetable ? v.timetable.label : t("no timetable yet")}
              icon="check"
              tone="green"
            />
            <StatTile
              label={t("Sessions generated")}
              value={v.timetable?.sessions ?? 0}
              hint={
                v.timetable?.generatedAt
                  ? new Date(v.timetable.generatedAt).toLocaleDateString("vi-VN")
                  : t("not yet")
              }
              icon="chart"
              tone="purple"
            />
          </div>
          <div role="tablist" aria-label={t("Timetable")} className="flex flex-wrap gap-2">
            {views.map((x) => (
              <button
                key={x.id}
                role="tab"
                type="button"
                aria-selected={view === x.id}
                onClick={() => set({ tv: x.id })}
                className={`rounded-full border px-3 py-1 text-xs transition ${
                  view === x.id
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border bg-surface text-muted hover:bg-surface-2"
                }`}
              >
                {t(x.label)}
              </button>
            ))}
          </div>
          {view === "bells" ? (
            <Bells v={v} />
          ) : view === "holidays" ? (
            <Holidays v={v} o={o} />
          ) : view === "import" ? (
            v.timetable ? (
              <Import v={v} tt={v.timetable} />
            ) : (
              <NoTimetable v={v} onMade={(id) => set({ tt: id })} />
            )
          ) : view === "generate" ? (
            v.timetable ? (
              <Generate v={v} tt={v.timetable} />
            ) : (
              <NoTimetable v={v} onMade={(id) => set({ tt: id })} />
            )
          ) : (
            <Grid v={v} onMade={(id) => set({ tt: id })} />
          )}
        </>
      )}
    </div>
  );
}

// ── the timetable itself ────────────────────────────────────────────────────────────────────
const TONES = [
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#9333ea",
  "#db2777",
  "#0891b2",
  "#65a30d",
  "#dc2626",
];
const toneOf = (subject: string) =>
  TONES[[...subject].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES.length]!;

function clashText(
  c: TimetableClash,
  name: (id: string) => string,
  t: (k: string, v?: Record<string, string | number>) => string,
) {
  const classes = c.classIds.map(name).join(" · ");
  if (c.kind === "teacher")
    return t("{who} teaches two classes at once: {classes}", { who: c.what, classes });
  if (c.kind === "room")
    return t("Room {room} is used twice: {classes}", { room: c.what, classes });
  return t("{n} students are in both: {classes}", { n: c.what, classes });
}

function Grid({ v, onMade }: { v: TimetableView; onMade: (id: string) => void }) {
  const t = useT();
  const [who, setWho] = useState("");
  const tt = v.timetable;
  const cls = useMemo(() => new Map(v.classes.map((c) => [c.classId, c])), [v.classes]);
  const teacher = useMemo(() => new Map(v.teachers.map((x) => [x.id, x.name])), [v.teachers]);
  if (!v.periods.length)
    return (
      <EmptyState
        title="No bell schedule yet."
        hint="Add the periods of a day on the Bell schedule tab first."
      />
    );
  if (!tt) return <NoTimetable v={v} onMade={onMade} />;
  const days = daysOf(tt, t);
  const shown = (classId: string) => {
    if (!who) return true;
    const [k, id] = who.split(":");
    return k === "class" ? classId === id : !!cls.get(classId)?.teacherIds.includes(id!);
  };
  const clashAt = (day: number, periodId: string) =>
    v.clashes.filter((c) => c.day === day && c.periodId === periodId);
  const nameOf = (id: string) => cls.get(id)?.name ?? id;
  const usedTeachers = [...new Set(v.classes.flatMap((c) => c.teacherIds))];
  return (
    <div className="space-y-4">
      <TimetableForm v={v} tt={tt} onMade={onMade} />
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">
            {tt.label} ·{" "}
            <span className="font-normal text-muted">
              {tt.cycle === "weekly" ? t("weekly") : t("rotation of {n} days", { n: tt.cycleDays })}
            </span>
          </h2>
          <span className="flex-1" />
          <select
            className={INPUT}
            value={who}
            aria-label={t("Show")}
            onChange={(e) => setWho(e.target.value)}
          >
            <option value="">{t("Everyone")}</option>
            <optgroup label={t("Teacher")}>
              {usedTeachers.map((id) => (
                <option key={id} value={`teacher:${id}`}>
                  {teacher.get(id) ?? id}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("Class")}>
              {v.classes.map((c) => (
                <option key={c.classId} value={`class:${c.classId}`}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        {!v.classes.length ? (
          <p className="mb-3 text-sm text-muted">
            {t("No subject class in this year yet: link classes on the Subject classes tab.")}
          </p>
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] table-fixed border-separate border-spacing-1 text-sm">
            <thead>
              <tr>
                <th className="w-24" />
                {days.map((d) => (
                  <th key={d.day} className="py-1 text-xs font-semibold text-muted">
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.periods.map((p) =>
                p.kind === "break" ? (
                  <tr key={p.id}>
                    <td className="text-xs text-muted">{p.label}</td>
                    <td
                      colSpan={days.length}
                      className="rounded bg-surface-2 py-0.5 text-center text-[11px] text-muted"
                    >
                      {p.startsAt}–{p.endsAt}
                    </td>
                  </tr>
                ) : (
                  <tr key={p.id}>
                    <td className="align-top">
                      <div className="text-xs font-semibold">{p.label}</div>
                      <div className="text-[11px] tabular-nums text-muted">
                        {p.startsAt}–{p.endsAt}
                      </div>
                    </td>
                    {days.map((d) => (
                      <Cell
                        key={d.day}
                        v={v}
                        tt={tt}
                        day={d.day}
                        dayLabel={d.label}
                        period={p}
                        clashes={clashAt(d.day, p.id)}
                        shown={shown}
                        clashText={(c) => clashText(c, nameOf, t)}
                      />
                    ))}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </Card>
      {v.clashes.length ? (
        <Card>
          <h2 className="mb-2 font-semibold text-danger">
            {t("{n} clashes", { n: v.clashes.length })}
          </h2>
          <ul className="space-y-1 text-sm">
            {v.clashes.map((c, i) => (
              <li key={i}>
                <span className="font-medium">
                  {days.find((d) => d.day === c.day)?.label} ·{" "}
                  {v.periods.find((p) => p.id === c.periodId)?.label}
                </span>
                : {clashText(c, nameOf, t)}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function Cell({
  v,
  tt,
  day,
  dayLabel,
  period,
  clashes,
  shown,
  clashText,
}: {
  v: TimetableView;
  tt: SchoolTimetable;
  day: number;
  dayLabel: string;
  period: SchoolPeriod;
  clashes: TimetableClash[];
  shown: (classId: string) => boolean;
  clashText: (c: TimetableClash) => string;
}) {
  const t = useT();
  const w = useSchoolWrite();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState("");
  const [room, setRoom] = useState("");
  const [refused, setRefused] = useState<SchoolWriteResult | null>(null);
  const here = v.slots.filter((s) => s.day === day && s.periodId === period.id);
  const free = v.classes.filter((c) => !here.some((s) => s.classId === c.classId));
  const place = (force?: boolean) =>
    w.mutate(
      {
        path: "/timetable/slot",
        body: {
          timetable: tt.id,
          day,
          period: period.id,
          class: pick,
          ...(room.trim() ? { room: room.trim() } : {}),
          ...(force ? { force: true } : {}),
        },
      },
      {
        onSuccess: (r) => {
          if (r.ok) {
            setOpen(false);
            setPick("");
            setRoom("");
            setRefused(null);
          } else setRefused(r);
        },
      },
    );
  return (
    <td
      className={`h-16 rounded-ogc border align-top ${
        clashes.length ? "border-danger bg-danger/5" : "border-border bg-surface"
      }`}
      title={clashes.map(clashText).join("\n") || undefined}
    >
      <div className="flex flex-col gap-1 p-1">
        {here.map((s) => {
          const c = v.classes.find((x) => x.classId === s.classId);
          if (!c) return null;
          return (
            <div
              key={s.classId}
              className={`group relative rounded border-l-4 bg-surface-2 px-1.5 py-1 text-xs leading-tight ${
                shown(s.classId) ? "" : "opacity-25"
              }`}
              style={{ borderLeftColor: toneOf(c.subject) }}
            >
              <div className="truncate font-semibold">{c.subject}</div>
              <div className="truncate text-muted">
                {c.name}
                {(s.room ?? c.room) ? ` · ${s.room ?? c.room}` : ""}
              </div>
              {v.canManage ? (
                <button
                  type="button"
                  aria-label={t("Remove {name} from {day} {period}", {
                    name: c.name,
                    day: dayLabel,
                    period: period.label,
                  })}
                  className="absolute right-0.5 top-0.5 hidden rounded px-1 text-muted hover:text-danger group-hover:block"
                  onClick={() =>
                    w.mutate({
                      path: "/timetable/slot",
                      body: {
                        timetable: tt.id,
                        day,
                        period: period.id,
                        class: s.classId,
                        remove: true,
                      },
                    })
                  }
                >
                  ×
                </button>
              ) : null}
            </div>
          );
        })}
        {v.canManage && free.length ? (
          open ? (
            <div className="space-y-1 rounded bg-surface-2 p-1">
              <select
                className="w-full rounded border border-border bg-surface px-1 py-0.5 text-xs"
                value={pick}
                aria-label={t("Class for {day} {period}", { day: dayLabel, period: period.label })}
                onChange={(e) => {
                  setPick(e.target.value);
                  setRefused(null);
                }}
              >
                <option value="">{t("Choose a class")}</option>
                {free.map((c) => (
                  <option key={c.classId} value={c.classId}>
                    {c.name} · {c.subject}
                  </option>
                ))}
              </select>
              <input
                className="w-full rounded border border-border bg-surface px-1 py-0.5 text-xs"
                placeholder={t("Room (optional)")}
                value={room}
                onChange={(e) => setRoom(e.target.value)}
              />
              {refused && !refused.ok && refused.reason === "clash" ? (
                <div role="alert" className="text-[11px] text-danger">
                  {(refused.clashes ?? []).map((c, i) => (
                    <div key={i}>{clashText(c)}</div>
                  ))}
                  <button type="button" className="mt-1 underline" onClick={() => place(true)}>
                    {t("Place anyway")}
                  </button>
                </div>
              ) : (
                <Problem r={refused ?? undefined} />
              )}
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={!pick || w.isPending}
                  onClick={() => place()}
                  className="rounded bg-brand px-2 py-0.5 text-[11px] font-semibold text-brand-fg disabled:opacity-50"
                >
                  {t("Place")}
                </button>
                <button
                  type="button"
                  className="text-[11px] text-muted"
                  onClick={() => setOpen(false)}
                >
                  {t("Cancel")}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              aria-label={t("Add a class on {day} {period}", {
                day: dayLabel,
                period: period.label,
              })}
              onClick={() => setOpen(true)}
              className="rounded border border-dashed border-border py-0.5 text-xs text-muted opacity-0 transition hover:opacity-100 focus:opacity-100"
            >
              +
            </button>
          )
        ) : null}
      </div>
    </td>
  );
}

// ── a timetable: new or edited ────────────────────────────────────────────────────────────────
function NoTimetable({ v, onMade }: { v: TimetableView; onMade: (id: string) => void }) {
  return (
    <div className="space-y-3">
      <EmptyState
        title="No timetable for this year yet."
        hint="A timetable has dates (a year or a semester) and a cycle: a week, or a rotation of days."
      />
      <TimetableForm v={v} tt={null} onMade={onMade} />
    </div>
  );
}

function TimetableForm({
  v,
  tt,
  onMade,
}: {
  v: TimetableView;
  tt: SchoolTimetable | null;
  onMade: (id: string) => void;
}) {
  const t = useT();
  const w = useSchoolWrite();
  const year = v.years.find((y) => y.id === v.yearId)!;
  const [open, setOpen] = useState(!tt && v.canManage);
  const [mode, setMode] = useState<"new" | "edit">(tt ? "edit" : "new");
  const base = mode === "edit" && tt ? tt : null;
  const [f, setF] = useState(() => ({
    label: base?.label ?? "",
    cycle: base?.cycle ?? ("weekly" as SchoolTimetable["cycle"]),
    weekdays: base?.weekdays ?? [1, 2, 3, 4, 5],
    cycleDays: base?.cycleDays ?? 6,
    from: base?.startsOn ?? year.startsOn,
    to: base?.endsOn ?? year.endsOn,
  }));
  if (!v.canManage) return null;
  const start = (m: "new" | "edit") => {
    const b = m === "edit" && tt ? tt : null;
    setMode(m);
    setF({
      label: b?.label ?? "",
      cycle: b?.cycle ?? "weekly",
      weekdays: b?.weekdays ?? [1, 2, 3, 4, 5],
      cycleDays: b?.cycleDays ?? 6,
      from: b?.startsOn ?? year.startsOn,
      to: b?.endsOn ?? year.endsOn,
    });
    setOpen(true);
  };
  if (!open)
    return (
      <div className="flex flex-wrap gap-2">
        {tt ? (
          <Button variant="ghost" onClick={() => start("edit")}>
            {t("Edit timetable")}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => start("new")}>
          {t("+ New timetable")}
        </Button>
      </div>
    );
  const toggle = (d: number) =>
    setF((x) => ({
      ...x,
      weekdays: x.weekdays.includes(d)
        ? x.weekdays.filter((y) => y !== d)
        : [...x.weekdays, d].sort(),
    }));
  const save = () =>
    w.mutate(
      {
        path: mode === "edit" ? "/timetables/update" : "/timetables",
        body: {
          ...(mode === "edit" && tt ? { id: tt.id } : {}),
          year: v.yearId,
          label: f.label.trim(),
          cycle: f.cycle,
          weekdays: f.weekdays,
          cycleDays: f.cycleDays,
          from: f.from,
          to: f.to,
        },
      },
      {
        onSuccess: (r) => {
          if (!r.ok) return;
          setOpen(false);
          if (r.id) onMade(r.id);
        },
      },
    );
  return (
    <Card>
      <h2 className="mb-3 font-semibold">
        {mode === "edit" ? t("Edit timetable") : t("New timetable")}
      </h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Name">
          <input
            className={INPUT}
            value={f.label}
            placeholder={t("e.g. Semester 1")}
            onChange={(e) => setF({ ...f, label: e.target.value })}
          />
        </Field>
        <Field label="From">
          <input
            type="date"
            className={INPUT}
            value={f.from}
            min={year.startsOn}
            max={year.endsOn}
            onChange={(e) => setF({ ...f, from: e.target.value })}
          />
        </Field>
        <Field label="To">
          <input
            type="date"
            className={INPUT}
            value={f.to}
            min={year.startsOn}
            max={year.endsOn}
            onChange={(e) => setF({ ...f, to: e.target.value })}
          />
        </Field>
        <Field label="Cycle">
          <select
            className={INPUT}
            value={f.cycle}
            onChange={(e) => setF({ ...f, cycle: e.target.value as SchoolTimetable["cycle"] })}
          >
            <option value="weekly">{t("Week (Monday to Friday…)")}</option>
            <option value="rotation">{t("Rotation of N days (skips holidays)")}</option>
          </select>
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-xs text-muted">
          {f.cycle === "weekly" ? t("Teaching days") : t("The cycle moves on")}
        </span>
        {WEEKDAY.map((d, i) => (
          <label key={d} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={f.weekdays.includes(i + 1)}
              onChange={() => toggle(i + 1)}
            />
            {t(d)}
          </label>
        ))}
        {f.cycle === "rotation" ? (
          <label className="flex items-center gap-2">
            {t("Days in the cycle")}
            <input
              type="number"
              min={2}
              max={20}
              className={`${INPUT} w-20`}
              value={f.cycleDays}
              onChange={(e) => setF({ ...f, cycleDays: Number(e.target.value) || 2 })}
            />
          </label>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button disabled={!f.label.trim() || !f.weekdays.length || w.isPending} onClick={save}>
          {t("Save")}
        </Button>
        {tt || mode === "edit" ? (
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {t("Cancel")}
          </Button>
        ) : null}
        <Problem r={w.data} />
      </div>
    </Card>
  );
}

// ── bell schedule ───────────────────────────────────────────────────────────────────────────
type Row = {
  id?: string;
  label: string;
  startsAt: string;
  endsAt: string;
  kind: SchoolPeriod["kind"];
};
const addMinutes = (hhmm: string, n: number) => {
  const m = Math.min(23 * 60 + 59, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) + n);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

function Bells({ v }: { v: TimetableView }) {
  const t = useT();
  const w = useSchoolWrite();
  const [rows, setRows] = useState<Row[]>(() =>
    v.periods.map(({ id, label, startsAt, endsAt, kind }) => ({
      id,
      label,
      startsAt,
      endsAt,
      kind,
    })),
  );
  const [paste, setPaste] = useState("");
  const [pasteNote, setPasteNote] = useState("");
  const usePaste = () => {
    const r = bellRowsOfText(paste);
    if (!r.rows.length) {
      setPasteNote(t("No line could be read."));
      return;
    }
    // a period keeps its id (and its lessons) when its name stays the same, else its number
    setRows((old) => {
      const taken = new Set<string>();
      const byName = r.rows.map((x) => {
        const o = old.find((o) => o.id && o.label.trim().toLowerCase() === x.label.toLowerCase());
        if (o?.id) taken.add(o.id);
        return o?.id;
      });
      return r.rows.map((x, i) => {
        let id = byName[i];
        const n = periodNumber(x.label);
        if (!id && n !== null) {
          id = old.find((o) => o.id && !taken.has(o.id) && periodNumber(o.label) === n)?.id;
          if (id) taken.add(id);
        }
        return { ...x, id };
      });
    });
    setPasteNote(
      r.unread.length
        ? t("{n} periods read · lines not read: {lines}", {
            n: r.rows.length,
            lines: r.unread.join(", "),
          })
        : t("{n} periods read: check them, then save.", { n: r.rows.length }),
    );
  };
  const edit = (i: number, patch: Partial<Row>) =>
    setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const add = (kind: Row["kind"]) =>
    setRows((r) => {
      const last = r.at(-1)?.endsAt ?? "07:30";
      const n = r.filter((x) => x.kind === "lesson").length + 1;
      return [
        ...r,
        {
          label: kind === "lesson" ? t("Period {n}", { n }) : t("Break"),
          startsAt: last,
          endsAt: addMinutes(last, kind === "lesson" ? 45 : 15),
          kind,
        },
      ];
    });
  return (
    <Card>
      <h2 className="mb-1 font-semibold">
        {t("Bell schedule of {programme}", { programme: v.programme.name })}
      </h2>
      <p className="mb-3 text-xs text-muted">
        {t(
          "The periods of a school day, Viet Nam time. Classes are placed only in periods, not in breaks.",
        )}
      </p>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1 pr-2">{t("Name")}</th>
            <th className="py-1 pr-2">{t("Starts")}</th>
            <th className="py-1 pr-2">{t("Ends")}</th>
            <th className="py-1 pr-2">{t("Kind")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? `new-${i}`}>
              <td className="py-1 pr-2">
                <input
                  className={`${INPUT} w-full`}
                  value={r.label}
                  disabled={!v.canManage}
                  aria-label={t("Name")}
                  onChange={(e) => edit(i, { label: e.target.value })}
                />
              </td>
              <td className="py-1 pr-2">
                <input
                  type="time"
                  className={INPUT}
                  value={r.startsAt}
                  disabled={!v.canManage}
                  aria-label={t("Starts")}
                  onChange={(e) => edit(i, { startsAt: e.target.value })}
                />
              </td>
              <td className="py-1 pr-2">
                <input
                  type="time"
                  className={INPUT}
                  value={r.endsAt}
                  disabled={!v.canManage}
                  aria-label={t("Ends")}
                  onChange={(e) => edit(i, { endsAt: e.target.value })}
                />
              </td>
              <td className="py-1 pr-2">
                <select
                  className={INPUT}
                  value={r.kind}
                  disabled={!v.canManage}
                  onChange={(e) => edit(i, { kind: e.target.value as Row["kind"] })}
                >
                  <option value="lesson">{t("Lesson period")}</option>
                  <option value="break">{t("Break")}</option>
                </select>
              </td>
              <td className="py-1 text-right">
                {v.canManage ? (
                  <button
                    type="button"
                    className="text-muted hover:text-danger"
                    aria-label={t("Remove {code}", { code: r.label })}
                    onClick={() => setRows((x) => x.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {v.canManage ? (
        <details className="mt-3 rounded-ogc border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">{t("Paste a bell schedule")}</summary>
          <p className="mt-2 text-xs text-muted">
            {t(
              "One period a line: name, start, end (24 h or AM/PM). A line with Break, Lunch, Nghỉ or Ra chơi is a break. The name should keep the period's number (Tiết 0, Tiết 1…) so ManageBac's timetable finds it.",
            )}
          </p>
          <textarea
            className={`${INPUT} mt-2 h-40 w-full font-mono text-xs`}
            value={paste}
            aria-label={t("Paste a bell schedule")}
            placeholder={
              "Tiết 0 (Homeroom)\t08:00\t08:15\nTiết 1\t08:15\t09:00\nTiết 3 (Break)\t09:45\t10:00"
            }
            onChange={(e) => setPaste(e.target.value)}
          />
          <div className="mt-2 flex items-center gap-3">
            <Button variant="ghost" disabled={!paste.trim()} onClick={usePaste}>
              {t("Use these lines")}
            </Button>
            {pasteNote ? <span className="text-xs">{pasteNote}</span> : null}
          </div>
        </details>
      ) : null}
      {v.canManage ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={() => add("lesson")}>
            {t("+ Period")}
          </Button>
          <Button variant="ghost" onClick={() => add("break")}>
            {t("+ Break")}
          </Button>
          <span className="flex-1" />
          <Problem r={w.data} />
          <Button
            disabled={w.isPending || rows.some((r) => !r.label.trim())}
            onClick={() =>
              w.mutate({
                path: "/periods",
                body: {
                  programme: v.programme.id,
                  periods: rows.map((r) => ({ ...r, label: r.label.trim() })),
                },
              })
            }
          >
            {t("Save the bell schedule")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

// ── holidays ────────────────────────────────────────────────────────────────────────────────
function Holidays({ v, o }: { v: TimetableView; o: SchoolOverview }) {
  const t = useT();
  const w = useSchoolWrite();
  const current = o.years.filter((y) => y.current).map((y) => y.id);
  const [f, setF] = useState({
    label: "",
    from: "",
    to: "",
    years: [...new Set([v.yearId!, ...current])],
  });
  const programmeName = (id: string) => o.programmes.find((p) => p.id === id)?.name ?? "";
  const days = (a: string, b: string) =>
    Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="mb-2 font-semibold">{t("Holidays of this year")}</h2>
        {v.holidays.length ? (
          <ul className="divide-y divide-border text-sm">
            {v.holidays.map((h) => (
              <li key={h.id} className="flex items-center gap-3 py-1.5">
                <span className="w-56 tabular-nums text-muted">
                  {h.startsOn === h.endsOn ? h.startsOn : `${h.startsOn} → ${h.endsOn}`}
                </span>
                <span className="flex-1">{h.label}</span>
                <Chip tone="muted">{t("{n} days", { n: days(h.startsOn, h.endsOn) })}</Chip>
                {v.canManage ? (
                  <button
                    type="button"
                    className="text-muted hover:text-danger"
                    aria-label={t("Remove {code}", { code: h.label })}
                    onClick={() => w.mutate({ path: "/holidays/remove", body: { id: h.id } })}
                  >
                    ×
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("No holiday yet.")}</p>
        )}
      </Card>
      {v.canManage ? (
        <Card>
          <h2 className="mb-1 font-semibold">{t("Add a holiday")}</h2>
          <p className="mb-3 text-xs text-muted">
            {t(
              "Copy the days off from the school calendar (ManageBac). A holiday added after generating needs a new generation.",
            )}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Name">
              <input
                className={INPUT}
                value={f.label}
                placeholder={t("e.g. Tết holiday")}
                onChange={(e) => setF({ ...f, label: e.target.value })}
              />
            </Field>
            <Field label="From">
              <input
                type="date"
                className={INPUT}
                value={f.from}
                onChange={(e) => setF({ ...f, from: e.target.value, to: f.to || e.target.value })}
              />
            </Field>
            <Field label="To">
              <input
                type="date"
                className={INPUT}
                value={f.to}
                onChange={(e) => setF({ ...f, to: e.target.value })}
              />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <span className="text-xs text-muted">{t("For the years")}</span>
            {o.years.map((y) => (
              <label key={y.id} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={f.years.includes(y.id)}
                  onChange={() =>
                    setF({
                      ...f,
                      years: f.years.includes(y.id)
                        ? f.years.filter((x) => x !== y.id)
                        : [...f.years, y.id],
                    })
                  }
                />
                {programmeName(y.programmeId)} · {y.label}
              </label>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button
              disabled={!f.label.trim() || !f.from || !f.to || !f.years.length || w.isPending}
              onClick={() =>
                w.mutate(
                  {
                    path: "/holidays",
                    body: { years: f.years, label: f.label.trim(), from: f.from, to: f.to },
                  },
                  { onSuccess: (r) => r.ok && setF({ ...f, label: "", from: "", to: "" }) },
                )
              }
            >
              {t("Add")}
            </Button>
            <Problem r={w.data} />
          </div>
        </Card>
      ) : null}
    </div>
  );
}

// ── import ──────────────────────────────────────────────────────────────────────────────────
const FILE_PROBLEM: Record<string, string> = {
  too_big: "The file is over 2 MB.",
  old_format: "Old .xls files are not supported: save as .xlsx or CSV.",
  unsupported: "Use an .xlsx or .csv file, or paste from Google Sheets.",
};

function Import({ v, tt }: { v: TimetableView; tt: SchoolTimetable }) {
  const t = useT();
  const w = useSchoolWrite();
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<ParsedRows | null>(null);
  const [fileProblem, setFileProblem] = useState("");
  const read = (p: ParsedRows) => {
    setParsed(p);
    w.reset();
  };
  const r = w.data;
  const rows: TimetableImportRow[] = parsed?.rows ?? [];
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Import {name} from Excel", { name: tt.label })}</h2>
      <p className="mb-3 text-xs text-muted">
        {t(
          "One row per lesson: Class | Day | Period | Room. The class and period names as on this page; the day as Thứ 2…CN, Mon…Sun, or Day 1…N for a rotation. The rows replace the whole timetable.",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="file"
          accept=".xlsx,.csv"
          aria-label={t("Timetable file")}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setFileProblem("");
            try {
              read(await rowsOfFile(f, tt.cycle));
            } catch (err) {
              setFileProblem(
                err instanceof ImportError
                  ? (FILE_PROBLEM[err.message] ?? err.message)
                  : String(err),
              );
            }
          }}
        />
        <button
          type="button"
          className="text-sm text-brand underline"
          onClick={() =>
            download(
              timetableTemplate(tt.cycle),
              "thoi-khoa-bieu.xlsx",
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
          }
        >
          {t("Download the template")}
        </button>
      </div>
      {fileProblem ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t(fileProblem)}
        </p>
      ) : null}
      <textarea
        className={`${INPUT} mt-3 h-32 w-full font-mono text-xs`}
        placeholder={t("…or paste from Excel / Google Sheets")}
        value={text}
        aria-label={t("Paste the timetable")}
        onChange={(e) => {
          setText(e.target.value);
          read(rowsOfPaste(e.target.value, tt.cycle));
        }}
      />
      {parsed ? (
        <p className="mt-2 text-sm">
          {t("{n} lessons read", { n: rows.length })}
          {parsed.unread.length
            ? ` · ${t("lines not read: {lines}", { lines: parsed.unread.slice(0, 10).join(", ") })}`
            : ""}
        </p>
      ) : null}
      {r && !r.ok && r.reason === "rows" ? (
        <div role="alert" className="mt-2 text-sm text-danger">
          <p>
            {t("{n} rows do not fit; nothing was changed.", {
              n: r.count ?? r.errors?.length ?? 0,
            })}
          </p>
          <ul className="list-disc pl-5">
            {(r.errors ?? []).slice(0, 10).map((e) => (
              <li key={e.row}>
                {t("Row {row}", { row: e.row })} — {rows[e.row - 1]?.class}:{" "}
                {t(IMPORT_PROBLEM[e.problem] ?? e.problem)}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <Problem r={r} />
      )}
      {r?.ok ? (
        <p role="status" className="mt-2 text-sm text-success">
          {t("{n} lessons placed.", { n: r.placed ?? 0 })}
        </p>
      ) : null}
      <div className="mt-3 flex items-center gap-3">
        <Button
          disabled={!rows.length || w.isPending}
          onClick={() => w.mutate({ path: "/timetable/import", body: { timetable: tt.id, rows } })}
        >
          {t("Replace the timetable with {n} lessons", { n: rows.length })}
        </Button>
        {tt.slots ? (
          <span className="text-xs text-muted">{t("{n} lessons now", { n: tt.slots })}</span>
        ) : null}
      </div>
      {v.clashes.length ? (
        <p className="mt-2 text-xs text-danger">{t("{n} clashes", { n: v.clashes.length })}</p>
      ) : null}
    </Card>
  );
}

// ── generate ────────────────────────────────────────────────────────────────────────────────
function Generate({ v, tt }: { v: TimetableView; tt: SchoolTimetable }) {
  const t = useT();
  const preview = useSchoolWrite();
  const run = useSchoolWrite();
  const p = preview.data?.ok ? (preview.data as GenerateResult) : null;
  const done = run.data?.ok ? (run.data as GenerateResult) : null;
  return (
    <Card>
      <h2 className="mb-1 font-semibold">
        {t("Generate the sessions of {name}", { name: tt.label })}
      </h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Every school day from today to {to} (holidays skipped) becomes one session per lesson. Teachers then take attendance by period, run Teaching Mode, and students and parents see the timetable in their schedule. Generating again replaces the future sessions nobody used; sessions with a mark, an excuse or a make-up stay.",
          { to: tt.endsOn },
        )}
      </p>
      {v.clashes.length ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {t("This timetable still has {n} clashes.", { n: v.clashes.length })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="ghost"
          disabled={preview.isPending || !tt.slots}
          onClick={() =>
            preview.mutate({
              path: "/timetable/generate",
              body: { timetable: tt.id, preview: true },
            })
          }
        >
          {t("Preview")}
        </Button>
        <Button
          disabled={!p || run.isPending}
          onClick={() =>
            run.mutate(
              { path: "/timetable/generate", body: { timetable: tt.id } },
              { onSuccess: () => preview.reset() },
            )
          }
        >
          {t("Generate")}
        </Button>
        {!tt.slots ? <span className="text-sm text-muted">{t("Place lessons first.")}</span> : null}
        <Problem r={preview.data} />
        <Problem r={run.data} />
      </div>
      {p ? (
        <p role="status" className="mt-3 text-sm">
          {t(
            "{days} school days · {created} sessions to create · {removed} to replace · {kept} kept",
            {
              days: p.days,
              created: p.created,
              removed: p.removed,
              kept: p.kept,
            },
          )}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="mt-3 text-sm text-success">
          {t("{created} sessions created.", { created: done.created })}
        </p>
      ) : null}
    </Card>
  );
}
