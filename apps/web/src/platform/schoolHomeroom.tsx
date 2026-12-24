/*
 * K12-2b (owner 24/12, OGC-ADR-089): the Homeroom attendance tab of the School pages.
 *  - Day: the form teacher (or staff) marks each student once a day — present, late, absent or
 *    excused — with an optional note; beside it, the student's lessons that day by period with
 *    the subject teacher's mark (sessions from the timetable, K12-2a).
 *  - Month: one letter per student and day, and the counts.
 */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { HomeroomDay, HomeroomMark, HomeroomMonth } from "@ogc/contracts";
import { Button, Card, Chip, EmptyState, ErrorState, Spinner, StatTile } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT, Problem, useSchoolWrite } from "./schoolKit";

const MARKS: { id: HomeroomMark; label: string; short: string; on: string }[] = [
  { id: "present", label: "Present", short: "P", on: "bg-success text-white border-success" },
  { id: "late", label: "Late", short: "L", on: "bg-amber text-white border-amber" },
  { id: "absent", label: "Absent", short: "A", on: "bg-danger text-white border-danger" },
  { id: "excused", label: "Excused", short: "E", on: "bg-brand text-brand-fg border-brand" },
];
const SHORT_VI: Record<HomeroomMark, string> = {
  present: "✓",
  late: "M",
  absent: "V",
  excused: "P",
};
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function HomeroomTab() {
  const t = useT();
  const s = useSignedIn();
  const [params, setParams] = useSearchParams();
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next))
      if (v) p.set(k, v);
      else p.delete(k);
    setParams(p);
  };
  const view = params.get("hv") === "month" ? "month" : "day";
  const q = useQuery({
    queryKey: ["school", "homeroom", params.get("hr"), params.get("hd")],
    queryFn: () =>
      platformApi.schoolHomeroomDay(s, {
        homeroom: params.get("hr") ?? undefined,
        date: params.get("hd") ?? undefined,
      }),
  });
  if (q.isLoading) return <Spinner label="Loading the homeroom" />;
  if (q.isError)
    return <ErrorState message="Could not load the homeroom." onRetry={() => q.refetch()} />;
  const d = q.data!;
  if (!d.homeroom)
    return (
      <EmptyState
        title={
          s.role === "teacher"
            ? "You are not the form teacher of a homeroom this year."
            : "No homeroom this year yet."
        }
        hint={s.role === "teacher" ? undefined : "Add homerooms on the Homerooms tab."}
      />
    );
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Homeroom">
          <select
            className={INPUT}
            value={d.homeroom.id}
            aria-label={t("Homeroom")}
            onChange={(e) => set({ hr: e.target.value })}
          >
            {d.homerooms.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} · {h.programme}
                {h.teacher ? ` · ${h.teacher}` : ""}
              </option>
            ))}
          </select>
        </Field>
        {view === "day" ? (
          <Field label="Date">
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="rounded-full border border-border px-2 py-1.5 text-sm"
                aria-label={t("Previous day")}
                onClick={() => set({ hd: addDays(d.date, -1) })}
              >
                ‹
              </button>
              <input
                type="date"
                className={INPUT}
                value={d.date}
                max={today}
                aria-label={t("Date")}
                onChange={(e) => set({ hd: e.target.value })}
              />
              <button
                type="button"
                className="rounded-full border border-border px-2 py-1.5 text-sm disabled:opacity-40"
                aria-label={t("Next day")}
                disabled={d.date >= today}
                onClick={() => set({ hd: addDays(d.date, 1) })}
              >
                ›
              </button>
            </div>
          </Field>
        ) : null}
        <span className="flex-1" />
        <div role="tablist" aria-label={t("Homeroom attendance")} className="flex gap-2">
          {(["day", "month"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              type="button"
              aria-selected={view === v}
              onClick={() => set({ hv: v })}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                view === v
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {t(v === "day" ? "Day" : "Month")}
            </button>
          ))}
        </div>
      </div>
      {view === "day" ? (
        <DayView key={`${d.homeroom.id}|${d.date}`} d={d} />
      ) : (
        <MonthView
          homeroom={d.homeroom.id}
          month={params.get("hm") ?? d.date.slice(0, 7)}
          onMonth={(m) => set({ hm: m })}
        />
      )}
    </div>
  );
}

function DayView({ d }: { d: HomeroomDay }) {
  const t = useT();
  const w = useSchoolWrite();
  const [marks, setMarks] = useState<Record<string, HomeroomMark | null>>(() =>
    Object.fromEntries(d.students.map((x) => [x.learnerId, x.mark])),
  );
  const [notes, setNotes] = useState<Record<string, string>>(() =>
    Object.fromEntries(d.students.map((x) => [x.learnerId, x.note ?? ""])),
  );
  const count = (m: HomeroomMark) => Object.values(marks).filter((x) => x === m).length;
  const unmarked = d.students.filter((x) => !marks[x.learnerId]).length;
  const dirty = d.students.some(
    (x) => marks[x.learnerId] !== x.mark || (notes[x.learnerId] ?? "") !== (x.note ?? ""),
  );
  const save = () =>
    w.mutate({
      path: "/homeroom-attendance",
      body: {
        homeroom: d.homeroom!.id,
        date: d.date,
        marks: d.students
          .filter((x) => marks[x.learnerId])
          .map((x) => ({
            learner: x.learnerId,
            mark: marks[x.learnerId],
            ...(notes[x.learnerId]?.trim() ? { note: notes[x.learnerId]!.trim() } : {}),
          })),
      },
    });
  const lessonsUsed = d.periods.filter((p) =>
    d.students.some((x) => x.periods.some((l) => l.periodId === p.id)),
  );
  return (
    <div className="space-y-4">
      {d.dayOff ? (
        <p role="status" className="rounded-ogc border border-amber bg-amber/10 px-3 py-2 text-sm">
          {d.dayOff === "weekend"
            ? t("This is a weekend.")
            : t("Holiday: {name}", { name: d.dayOff })}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <StatTile label={t("Class size")} value={d.students.length} icon="users" tone="blue" />
        <StatTile
          label={t("Present")}
          value={count("present") + count("late")}
          hint={count("late") ? t("{n} late", { n: count("late") }) : undefined}
          icon="check"
          tone="green"
        />
        <StatTile
          label={t("Absent")}
          value={count("absent") + count("excused")}
          hint={count("excused") ? t("{n} excused", { n: count("excused") }) : undefined}
          icon="clock"
          tone="orange"
        />
        <StatTile label={t("Not marked")} value={unmarked} icon="pointer" tone="purple" />
      </div>
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">
            {d.homeroom!.name} ·{" "}
            {new Date(`${d.date}T00:00:00Z`).toLocaleDateString("vi-VN", {
              weekday: "long",
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
              timeZone: "UTC",
            })}
          </h2>
          <span className="flex-1" />
          {d.canMark ? (
            <Button
              variant="ghost"
              disabled={!unmarked}
              onClick={() =>
                setMarks((m) =>
                  Object.fromEntries(
                    d.students.map((x) => [
                      x.learnerId,
                      m[x.learnerId] ?? (x.excuse ? "excused" : "present"),
                    ]),
                  ),
                )
              }
            >
              {t("Everyone else present")}
            </Button>
          ) : (
            <span className="text-sm text-muted">{t("Read-only for this day.")}</span>
          )}
        </div>
        {!d.students.length ? (
          <p className="text-sm text-muted">{t("No student in this homeroom yet.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-1 pr-2">{t("Student")}</th>
                  <th className="py-1 pr-2">{t("Daily mark")}</th>
                  <th className="py-1 pr-2">{t("Note")}</th>
                  {lessonsUsed.map((p) => (
                    <th key={p.id} className="w-20 py-1 pr-1 text-center" title={p.startsAt}>
                      {p.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {d.students.map((x) => (
                  <tr key={x.learnerId}>
                    <td className="py-1.5 pr-2">
                      <div className="font-medium">{x.name}</div>
                      {x.excuse ? <Chip tone="info">{t("excuse accepted")}</Chip> : null}
                    </td>
                    <td className="py-1.5 pr-2">
                      <div
                        role="radiogroup"
                        aria-label={t("Mark for {name}", { name: x.name })}
                        className="flex gap-1"
                      >
                        {MARKS.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            role="radio"
                            aria-checked={marks[x.learnerId] === m.id}
                            disabled={!d.canMark}
                            onClick={() => setMarks({ ...marks, [x.learnerId]: m.id })}
                            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition disabled:cursor-default ${
                              marks[x.learnerId] === m.id
                                ? m.on
                                : "border-border bg-surface text-muted hover:bg-surface-2"
                            }`}
                          >
                            {t(m.label)}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        className={`${INPUT} w-full py-1`}
                        value={notes[x.learnerId] ?? ""}
                        disabled={!d.canMark}
                        maxLength={200}
                        aria-label={t("Note for {name}", { name: x.name })}
                        onChange={(e) => setNotes({ ...notes, [x.learnerId]: e.target.value })}
                      />
                    </td>
                    {lessonsUsed.map((p) => {
                      const l = x.periods.find((y) => y.periodId === p.id);
                      return (
                        <td key={p.id} className="py-1.5 pr-1 text-center" title={l?.className}>
                          {!l ? (
                            <span className="text-muted">–</span>
                          ) : (
                            <span
                              className={`inline-block min-w-[1.75rem] rounded px-1 text-xs font-semibold ${
                                l.mark === "present"
                                  ? "bg-success/15 text-success"
                                  : l.mark === "late"
                                    ? "bg-amber/15 text-amber"
                                    : l.mark === "absent"
                                      ? "bg-danger/15 text-danger"
                                      : "bg-surface-2 text-muted"
                              }`}
                            >
                              {l.mark ? SHORT_VI[l.mark] : "·"}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {lessonsUsed.length ? (
          <p className="mt-2 text-xs text-muted">
            {t(
              "Lessons of the day: the subject teacher's mark — ✓ present, M late, V absent, · not marked yet.",
            )}
          </p>
        ) : null}
        {d.canMark ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button disabled={!dirty || w.isPending} onClick={save}>
              {t("Save attendance")}
            </Button>
            <Problem r={w.data} />
            {w.data?.ok && !dirty ? (
              <span role="status" className="text-sm text-success">
                {t("Saved.")}
              </span>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function MonthView({
  homeroom,
  month,
  onMonth,
}: {
  homeroom: string;
  month: string;
  onMonth: (m: string) => void;
}) {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["school", "homeroom-month", homeroom, month],
    queryFn: () => platformApi.schoolHomeroomMonth(s, homeroom, month),
  });
  const shift = (n: number) => {
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    onMonth(d.toISOString().slice(0, 7));
  };
  const m: HomeroomMonth | undefined = q.data;
  return (
    <Card>
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          className="rounded-full border border-border px-2 py-1 text-sm"
          aria-label={t("Previous month")}
          onClick={() => shift(-1)}
        >
          ‹
        </button>
        <h2 className="font-semibold">
          {t("Month {m}", { m: `${month.slice(5)}/${month.slice(0, 4)}` })}
        </h2>
        <button
          type="button"
          className="rounded-full border border-border px-2 py-1 text-sm"
          aria-label={t("Next month")}
          onClick={() => shift(1)}
        >
          ›
        </button>
      </div>
      {q.isLoading ? <Spinner label="Loading the month" /> : null}
      {q.isError ? (
        <ErrorState message="Could not load the month." onRetry={() => q.refetch()} />
      ) : null}
      {m && !m.days.length ? (
        <p className="text-sm text-muted">{t("No attendance taken this month.")}</p>
      ) : null}
      {m && m.days.length ? (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 pr-3 text-left">{t("Student")}</th>
                {m.days.map((d) => (
                  <th key={d} className="w-7 py-1 text-center tabular-nums">
                    {Number(d.slice(8))}
                  </th>
                ))}
                {MARKS.map((x) => (
                  <th key={x.id} className="px-2 py-1 text-right">
                    {t(x.label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {m.students.map((st) => (
                <tr key={st.learnerId}>
                  <td className="py-1 pr-3 font-medium">{st.name}</td>
                  {m.days.map((d) => {
                    const k = st.marks[d];
                    return (
                      <td key={d} className="py-1 text-center">
                        <span
                          className={`inline-block w-6 rounded text-xs font-semibold ${
                            k === "absent"
                              ? "bg-danger/15 text-danger"
                              : k === "late"
                                ? "bg-amber/15 text-amber"
                                : k === "excused"
                                  ? "bg-brand-weak text-brand"
                                  : k === "present"
                                    ? "text-success"
                                    : "text-muted"
                          }`}
                        >
                          {k ? SHORT_VI[k] : "·"}
                        </span>
                      </td>
                    );
                  })}
                  {MARKS.map((x) => (
                    <td key={x.id} className="px-2 py-1 text-right tabular-nums">
                      {st.counts[x.id]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">
            {t("✓ present · M late · V absent · P excused")}
          </p>
        </div>
      ) : null}
    </Card>
  );
}
