/*
 * QA-0 (owner 27/12): the school's compliance board — attendance taken, gradebooks kept, units
 * planned — per class, with the evidence, to follow up. No teacher is scored or ranked.
 * For the QA role, the academic manager, the school's administrators (every programme) and a
 * coordinator (their programmes).
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { QaAttendanceItem, QaLevel, QaUnitItem, QaUnitStatus } from "@ogc/contracts";
import { Card, EmptyState, ErrorState, Spinner } from "../ui";
import { useI18n } from "../i18n";
import { formatCenterDateTime } from "../lib/centerTime";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { QaPeriodView, QaReportsList } from "./schoolQaPeriod";

const LEVEL: Record<QaLevel, { cls: string; label: string }> = {
  green: { cls: "bg-success-weak text-success-ink", label: "On track" },
  amber: { cls: "bg-amber-weak text-amber-ink", label: "Remind" },
  red: { cls: "bg-danger-weak text-danger", label: "Follow up" },
};
const ATT_STATUS: Record<QaAttendanceItem["status"], { cls: string; label: string }> = {
  marked: { cls: "bg-success-weak text-success-ink", label: "Marked" },
  partial: { cls: "bg-amber-weak text-amber-ink", label: "Partly marked" },
  missing: { cls: "bg-danger-weak text-danger", label: "Not marked" },
  upcoming: { cls: "bg-surface-2 text-muted", label: "Not yet due" },
};
const UNIT_STATUS: Record<QaUnitStatus, { cls: string; label: string }> = {
  prepared: { cls: "bg-success-weak text-success-ink", label: "Prepared" },
  partial: { cls: "bg-amber-weak text-amber-ink", label: "Unit without content" },
  not_started: { cls: "bg-danger-weak text-danger", label: "No unit this week" },
  no_unit: { cls: "bg-danger-weak text-danger", label: "No unit at all" },
  not_ready: { cls: "bg-surface-2 text-muted", label: "No teacher" },
  excluded: { cls: "bg-surface-2 text-muted", label: "Not measured" },
};
const pct = (r: number | null) => (r === null ? "—" : `${Math.round(r * 100)}%`);
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

function Level({ level }: { level: QaLevel | null }) {
  const { t } = useI18n();
  if (!level) return null;
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${LEVEL[level].cls}`}>
      {t(LEVEL[level].label)}
    </span>
  );
}

/** QA-1a: the weekly board (QA-0) and the term's measures */
export function QaTab() {
  const { t } = useI18n();
  const [mode, setMode] = useState<"week" | "term" | "reports">("week");
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("QA")} className="flex gap-2">
        {(["week", "term", "reports"] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={mode === k}
            onClick={() => setMode(k)}
            className={`rounded-full border px-4 py-1.5 text-sm ${
              mode === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(k === "week" ? "This week" : k === "term" ? "By term" : "QA reports")}
          </button>
        ))}
      </div>
      {mode === "week" ? <QaWeekly /> : mode === "term" ? <QaPeriodView /> : <QaReportsList />}
    </div>
  );
}

function QaWeekly() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const [programme, setProgramme] = useState("");
  // QA-0b: empty = let OGC choose (the last school day; the next school week in a break)
  const [date, setDate] = useState("");
  const [week, setWeek] = useState("");
  const [view, setView] = useState<"attendance" | "units" | "gradebook">("units");
  const [filter, setFilter] = useState("attention");
  const q = useQuery({
    queryKey: ["school", "qa", programme, date, week],
    queryFn: () => platformApi.qaCompliance(s, { programme, date, week }),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const a = v.attendance;
  const u = v.units;
  // K12-3a: days since each class's last grade (none read yet: no measure)
  const gb = v.gradebook.available ? v.gradebook : null;
  const aItems = a.items.filter((x) =>
    filter === "attention"
      ? x.status === "missing" || x.status === "partial"
      : filter === "all"
        ? true
        : x.status === filter,
  );
  const uAttention = (x: QaUnitItem) =>
    x.status === "not_started" ||
    x.status === "no_unit" ||
    x.status === "partial" ||
    (x.next && x.next.level !== "green");
  const uItems = u.items.filter((x) =>
    filter === "attention" ? uAttention(x) : filter === "all" ? true : x.status === filter,
  );
  const pDone = a.periods.marked + a.periods.partial + a.periods.missing;
  const hDone = a.homerooms.marked + a.homerooms.partial + a.homerooms.missing;
  const measured = u.counts.prepared + u.counts.partial + u.counts.not_started + u.counts.no_unit;
  const chip = (id: string, label: string, n?: number) => (
    <button
      key={id}
      type="button"
      aria-pressed={filter === id}
      onClick={() => setFilter(id)}
      className={`rounded-full border px-3 py-1 text-sm ${
        filter === id
          ? "border-brand bg-brand-weak font-semibold"
          : "border-border bg-surface text-muted hover:bg-surface-2"
      }`}
    >
      {t(label)}
      {n !== undefined ? ` ${n}` : ""}
    </button>
  );
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">{t("Compliance")}</h2>
            <p className="text-sm text-muted">
              {t(
                "Attendance taken, units planned, gradebooks kept: what needs a follow-up, per class, with the evidence. No teacher is scored or ranked.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label={t("Programme")}>
            {[{ id: "", name: t("All") }, ...v.programmes].map((p) => (
              <button
                key={p.id || "all"}
                type="button"
                role="tab"
                aria-selected={programme === p.id}
                onClick={() => setProgramme(p.id)}
                className={`rounded-full px-3 py-1 text-sm ${
                  programme === p.id ? "bg-brand text-white" : "bg-surface-2 text-muted"
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <button
          type="button"
          onClick={() => {
            setView("attendance");
            setFilter("attention");
          }}
          className={`rounded-ogc-lg border p-4 text-left ${view === "attendance" ? "border-brand bg-brand-weak" : "border-border bg-surface"}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">{t("Attendance taken")}</span>
            <Level level={a.periodsLevel} />
          </div>
          <p className="mt-2 text-3xl font-bold">
            {a.noSchool ? "—" : pct(pDone ? a.periods.marked / pDone : null)}
          </p>
          {a.shiftedFrom ? (
            <p className="text-xs text-muted">
              {t("No lessons on {day}: the last school day is shown.", { day: a.shiftedFrom })}
            </p>
          ) : null}
          <p className="text-xs text-muted">
            {a.noSchool
              ? t("No school on {date}", { date: a.date })
              : t("{missing} periods not marked · {open} homerooms not marked · {date}", {
                  missing: a.periods.missing + a.periods.partial,
                  open: a.homerooms.missing + a.homerooms.partial,
                  date: a.date,
                })}
          </p>
          {hDone ? (
            <p className="mt-1 text-xs">
              {t("Homerooms {pct}", { pct: pct(a.homerooms.marked / hDone) })}{" "}
              <Level level={a.homeroomsLevel} />
            </p>
          ) : null}
        </button>
        {gb ? (
          <button
            type="button"
            onClick={() => setView("gradebook")}
            className={`rounded-ogc-lg border p-4 text-left ${view === "gradebook" ? "border-brand bg-brand-weak" : "border-border bg-surface"}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{t("Gradebook")}</span>
              <Level level={gb.level} />
            </div>
            <p className="mt-2 text-3xl font-bold">{pct(gb.ratio)}</p>
            <p className="text-xs text-muted">
              {t(
                "{current} of {measured} classes graded in the last {days} days · {stale} stale · {none} without a grade",
                {
                  current: gb.counts.current,
                  measured: gb.counts.current + gb.counts.stale + gb.counts.not_started,
                  days: v.thresholds.gradebookStaleDays,
                  stale: gb.counts.stale,
                  none: gb.counts.not_started,
                },
              )}
            </p>
          </button>
        ) : (
          <div className="rounded-ogc-lg border border-border bg-surface p-4">
            <span className="font-semibold">{t("Gradebook")}</span>
            <p className="mt-2 text-3xl font-bold text-muted">—</p>
            <p className="text-xs text-muted">
              {t("No grade read yet: ManageBac tab → Read grades, or the nightly sync.")}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setView("units");
            setFilter("attention");
          }}
          className={`rounded-ogc-lg border p-4 text-left ${view === "units" ? "border-brand bg-brand-weak" : "border-border bg-surface"}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">{t("Unit planning")}</span>
            <Level level={u.level} />
          </div>
          <p className="mt-2 text-3xl font-bold">{pct(u.ratio)}</p>
          {u.shiftedFrom ? (
            <p className="text-xs text-muted">
              {t("No lessons in the week of {week} (a break): the next school week is shown.", {
                week: u.shiftedFrom,
              })}
            </p>
          ) : null}
          <p className="text-xs text-muted">
            {t(
              "{prepared} of {measured} classes prepared · {none} without a unit · week of {week}",
              {
                prepared: u.counts.prepared,
                measured,
                none: u.counts.not_started + u.counts.no_unit,
                week: u.week,
              },
            )}
          </p>
        </button>
      </div>

      {view === "gradebook" && gb ? (
        <Card>
          <ul>
            {gb.items
              .filter((x) => x.status === "stale" || x.status === "not_started")
              .map((x) => (
                <li
                  key={x.classId}
                  className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-sm first:border-t-0"
                >
                  <Link
                    className="min-w-56 font-medium text-brand underline"
                    to={`/classes/${x.classId}?tab=gradebook`}
                  >
                    {x.name}
                  </Link>
                  <span className="text-xs text-muted">{x.teachers.join(", ")}</span>
                  <span
                    className={`ml-auto rounded-full px-2 py-0.5 text-xs ${x.status === "stale" ? "bg-amber-weak text-amber-ink" : "bg-danger-weak text-danger"}`}
                  >
                    {x.status === "stale"
                      ? t("Last grade {d} · {n} days", { d: x.lastGradedAt ?? "", n: x.days ?? 0 })
                      : t("No grade yet")}
                  </span>
                </li>
              ))}
          </ul>
          {!gb.items.some((x) => x.status === "stale" || x.status === "not_started") ? (
            <EmptyState title="Nothing to follow up here." />
          ) : null}
          <p className="mt-2 text-xs text-muted">
            {t(
              "Days since each class's last grade (stale from {days} days). CAS, TOK, EE, Personal Project and classes without a teacher are not measured.",
              { days: v.thresholds.gradebookStaleDays },
            )}
          </p>
        </Card>
      ) : view === "attendance" ? (
        <Card>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="text-sm">
              {t("Day")}{" "}
              <input
                type="date"
                className="rounded-ogc border border-border bg-surface px-2 py-1"
                value={date || a.date}
                max={vnToday()}
                onChange={(e) => e.target.value && setDate(e.target.value)}
              />
            </label>
            {chip(
              "attention",
              "Needs a follow-up",
              a.periods.missing + a.periods.partial + a.homerooms.missing + a.homerooms.partial,
            )}
            {chip("marked", "Marked", a.periods.marked + a.homerooms.marked)}
            {chip("upcoming", "Not yet due", a.periods.upcoming)}
            {chip("all", "All", a.items.length)}
          </div>
          {a.recurring.length ? (
            <div className="mb-3 rounded-ogc bg-danger-weak p-3 text-sm">
              <p className="font-semibold text-danger">
                {t("Missing on {n} or more of the last {w} school days", {
                  n: v.thresholds.recurringDays,
                  w: a.window.length,
                })}
              </p>
              <ul className="mt-1 space-y-0.5">
                {a.recurring.map((r) => (
                  <li key={r.id}>
                    <Link
                      to={`/classes/${encodeURIComponent(r.id)}?tab=attendance`}
                      className="underline"
                    >
                      {r.name}
                    </Link>{" "}
                    <span className="text-muted">
                      · {r.teachers.join(", ") || t("No teacher")} · {t("{n} days", { n: r.days })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {aItems.length ? (
            <ul>
              {aItems.map((x, i) => (
                <li
                  key={`${x.kind}-${x.id}-${x.at ?? i}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-2 first:border-t-0"
                >
                  <span className="rounded bg-surface-2 px-1.5 text-[11px] text-muted">
                    {x.programme}
                  </span>
                  {x.kind === "period" ? (
                    <Link
                      to={`/classes/${encodeURIComponent(x.id)}`}
                      className="min-w-0 flex-1 font-medium underline"
                    >
                      {x.name}
                    </Link>
                  ) : (
                    <span className="min-w-0 flex-1 font-medium">
                      {t("Homeroom")} {x.name}
                    </span>
                  )}
                  <span className="text-xs text-muted">
                    {x.at ? formatCenterDateTime(x.at, locale) : t("Homeroom")}
                  </span>
                  <span className="text-xs text-muted">
                    {x.teachers.join(", ") || t("No teacher")}
                  </span>
                  <span className="text-xs text-muted">
                    {x.marked}/{x.total}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${ATT_STATUS[x.status].cls}`}>
                    {t(ATT_STATUS[x.status].label)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing to follow up here." />
          )}
        </Card>
      ) : (
        <Card>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="text-sm">
              {t("Week of")}{" "}
              <input
                type="date"
                className="rounded-ogc border border-border bg-surface px-2 py-1"
                value={week || u.week}
                onChange={(e) => e.target.value && setWeek(e.target.value)}
              />
            </label>
            {chip("attention", "Needs a follow-up", u.items.filter(uAttention).length)}
            {chip("prepared", "Prepared", u.counts.prepared)}
            {chip("not_ready", "No teacher", u.counts.not_ready)}
            {chip("excluded", "Not measured", u.counts.excluded)}
            {chip("all", "All", u.items.length)}
          </div>
          {uItems.length ? (
            <ul>
              {uItems.map((x) => (
                <li
                  key={x.classId}
                  className="grid grid-cols-1 gap-1 border-t border-border py-2 first:border-t-0 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)_auto] md:items-center md:gap-3"
                >
                  <div className="min-w-0">
                    <span className="mr-2 rounded bg-surface-2 px-1.5 text-[11px] text-muted">
                      {x.programme}
                    </span>
                    <Link
                      to={`/classes/${encodeURIComponent(x.classId)}?tab=units`}
                      className="font-medium underline"
                    >
                      {x.name}
                    </Link>
                    <p className="text-xs text-muted">{x.subject}</p>
                  </div>
                  <span className="truncate text-xs text-muted">
                    {x.teachers.join(", ") || t("No teacher")}
                  </span>
                  <div className="min-w-0 text-xs">
                    {x.unit ? (
                      <p className="truncate">
                        {x.unit.title}{" "}
                        <span className="text-muted">
                          ({x.unit.from} → {x.unit.to})
                        </span>
                      </p>
                    ) : null}
                    {x.next ? (
                      <p className="truncate text-muted">
                        {t("Next")}: {x.next.title} · {x.next.from} ·{" "}
                        {x.next.ready ? t("ready") : t("not ready")} <Level level={x.next.level} />
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={`justify-self-start rounded-full px-2 py-0.5 text-xs md:justify-self-end ${UNIT_STATUS[x.status].cls}`}
                  >
                    {t(UNIT_STATUS[x.status].label)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing to follow up here." />
          )}
          <p className="mt-3 text-xs text-muted">
            {t(
              "Prepared: a unit runs this week and has content (an answer of its planner, or a ManageBac description). Thresholds {v}: on track from {g}, remind from {a}.",
              {
                v: v.thresholds.version,
                g: pct(v.thresholds.units.green),
                a: pct(v.thresholds.units.amber),
              },
            )}
          </p>
        </Card>
      )}
    </div>
  );
}
