/*
 * AI-1 (owner 29/12): Attendance Intelligence for K-12 schools, after EduOS's (code read only).
 * From homeroom days (ManageBac's mirror or OGC's marks): the school's rate and absences, the
 * trend by month, the follow-up centre by the school's rules, year groups, programmes, and the
 * students who need someone to look — for human review, never an automatic sanction.
 * Charts: one series colour per programme in fixed order (validated default slots 1–3), status
 * colours only with a label; every mark has a tooltip; the student table is the table view.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  INTEL_STEPS,
  type AttendanceIntel,
  type AttendanceRules,
  type IntelCode,
  type IntelLevel,
  type IntelStudent,
} from "@ogc/contracts";
import { Button, Card, ErrorState, SCROLL_ROW, Spinner, StatTile, useNarrow } from "../../ui";
import { useT } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";
import { download, xlsxOf } from "../../features/studio/importKit";

const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#6a4ce2"];
const LEVEL_CHIP: Record<IntelLevel, string> = {
  intervention: "bg-danger-weak text-danger",
  monitor: "bg-amber-weak text-amber-ink",
  normal: "bg-success-weak text-success-ink",
};
const LEVEL: Record<IntelLevel, string> = {
  intervention: "Intervention",
  monitor: "Monitor",
  normal: "On track",
};
const WHAT: Record<IntelCode, string> = {
  TARDY_STAGE3: "Late {n}× in the window → parent meeting",
  TARDY_STAGE2: "Late {n}× in the window → coordinator call",
  UNEXCUSED_ABSENCE: "Unexcused absence ≥ {n} days → contact the family",
  FREQUENT_ABSENCE: "Absence ≥ {n} days → homeroom teacher follows up",
  LOW_ATTENDANCE: "Attendance under {n}% → review with the coordinator",
};
const thresholdOf = (r: AttendanceRules, c: IntelCode) =>
  ({
    TARDY_STAGE3: r.tardyStage3,
    TARDY_STAGE2: r.tardyStage2,
    UNEXCUSED_ABSENCE: r.unexcusedIntervention,
    FREQUENT_ABSENCE: r.absenceMonitor,
    LOW_ATTENDANCE: r.rateConcern,
  })[c];
const fmt = (x: number | null) => (x === null ? "—" : `${x.toFixed(1)}%`);
const vnNow = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

export function AttendanceIntelView() {
  const t = useT();
  const s = useSignedIn();
  const [programme, setProgramme] = useState("");
  const [grade, setGrade] = useState("");
  const [asOf, setAsOf] = useState("");
  const q = useQuery({
    queryKey: ["attendance-intel", programme, grade, asOf],
    queryFn: () => platformApi.attendanceIntel(s, { programme, grade, asOf }),
  });
  // the programme list stays whatever the filter (colour follows the programme, never its rank)
  const all = useQuery({
    queryKey: ["attendance-intel", "", "", asOf],
    queryFn: () => platformApi.attendanceIntel(s, { programme: "", grade: "", asOf }),
    enabled: !!programme || !!grade,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 403)
    return (
      <Card>
        <p className="text-sm text-muted">
          {t(
            "Attendance Intelligence is for homeroom teachers, coordinators and the school's staff.",
          )}
        </p>
      </Card>
    );
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const progs = (programme || grade ? all.data?.programmes : v.programmes) ?? v.programmes;
  const colour = (id: string) =>
    SERIES[
      Math.max(
        0,
        progs.findIndex((p) => p.id === id),
      ) % SERIES.length
    ]!;
  const T = v.totals;
  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-semibold">{t("Attendance overview")}</h2>
          <p className="text-xs text-muted">
            {v.lastMark
              ? t("Homeroom marks up to {d}", {
                  d: new Date(v.lastMark)
                    .toLocaleString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" })
                    .slice(0, 16),
                })
              : t("No homeroom mark yet: read attendance in the ManageBac tab, or mark in OGC.")}
          </p>
        </div>
        <p className="text-sm text-muted">
          {t("Homeroom days, school year to date · as of {d}", { d: v.asOf })}
        </p>
      </div>
      <div className={SCROLL_ROW}>
        {[{ id: "", name: t("All") }, ...progs].map((p) => (
          <button
            key={p.id || "all"}
            type="button"
            aria-pressed={programme === p.id}
            onClick={() => {
              setProgramme(p.id);
              setGrade("");
            }}
            className={`shrink-0 whitespace-nowrap rounded-ogc-lg border px-4 py-2 text-sm shadow-sm ${
              programme === p.id
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface hover:bg-surface-2"
            }`}
          >
            {p.name}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select
          aria-label={t("Grade")}
          className="min-w-0 flex-1 rounded-full border border-border bg-surface px-3 py-1.5 sm:flex-none"
          value={grade}
          onChange={(e) => setGrade(e.target.value)}
        >
          <option value="">{t("All grades")}</option>
          {v.grades.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
        <input
          type="date"
          aria-label={t("As of")}
          className="min-w-0 flex-1 rounded-full border border-border bg-surface px-3 py-1.5 sm:flex-none"
          max={vnNow()}
          value={asOf || v.asOf}
          onChange={(e) => setAsOf(e.target.value)}
        />
        <Button
          variant="ghost"
          className="w-full !py-1.5 sm:ml-auto sm:w-auto"
          onClick={() => exportList(v)}
        >
          {t("Export list")}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile
          label={t("Attendance")}
          value={fmt(T.rate)}
          hint={t("{n} students", { n: T.students })}
          icon="chart"
          tone="green"
        />
        <StatTile
          label={t("Need intervention")}
          value={T.intervention}
          hint={t("{n} more to monitor", { n: T.monitor })}
          icon="users"
          tone="red"
        />
        <StatTile
          label={t("Unexcused absence")}
          value={t("{n} days", { n: T.unexcused })}
          hint={t("{n} excused", { n: T.excused })}
          icon="clock"
          tone="orange"
        />
        <StatTile
          label={t("Late arrivals")}
          value={t("{n} days", { n: T.late })}
          hint={t("{n} days recorded", { n: T.recorded })}
          icon="clock"
          tone="purple"
        />
        <StatTile
          label={t("Present")}
          value={t("{n} days", { n: T.present })}
          hint={t("present on time")}
          icon="check"
          tone="blue"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <h3 className="font-semibold">{t("Attendance trend")}</h3>
          <p className="text-xs text-muted">
            {t("Homeroom days by month: present + late of recorded")}
          </p>
          <Trend v={v} colour={colour} progs={progs} />
        </Card>
        <Card>
          <h3 className="font-semibold">{t("School attendance")}</h3>
          <p className="text-xs text-muted">{t("{n} student-days recorded", { n: T.recorded })}</p>
          <Gauge v={v} />
        </Card>
        <Card>
          <h3 className="font-semibold">{t("Follow-up centre")}</h3>
          <p className="text-xs text-muted">{t("The school's rules · for people to review")}</p>
          <ul className="mt-2 space-y-2 text-sm">
            {v.centre.map((c) => (
              <li key={c.code}>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${LEVEL_CHIP[INTEL_STEPS[c.code].level]}`}
                  >
                    {t(LEVEL[INTEL_STEPS[c.code].level])}
                  </span>
                  <span className="flex-1">
                    {t(WHAT[c.code], { n: thresholdOf(v.rules, c.code) })}
                  </span>
                  <span className="font-semibold">{c.students}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="font-semibold">{t("Year groups")}</h3>
          <p className="text-xs text-muted">
            {t("Attendance rate · choose one to focus the page")}
          </p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {v.grades.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-ogc px-1 py-0.5 text-left hover:bg-surface-2"
                  title={`${g.label}: ${fmt(g.rate)} · ${g.students}`}
                  onClick={() => setGrade(grade === g.id ? "" : g.id)}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: colour(g.programmeId) }}
                  />
                  <span className="w-20 shrink-0 truncate sm:w-28">{g.label}</span>
                  <span className="relative h-2 flex-1 rounded-full bg-surface-2">
                    <span
                      className="absolute inset-y-0 left-0 rounded-full"
                      style={{
                        width: `${Math.max(0, ((g.rate ?? 75) - 75) * 4)}%`,
                        background: colour(g.programmeId),
                      }}
                    />
                  </span>
                  <span className="w-14 text-right font-semibold">{fmt(g.rate)}</span>
                  <span
                    className={`w-10 rounded-full text-center text-xs ${g.intervention ? LEVEL_CHIP.intervention : "text-muted"}`}
                  >
                    {g.intervention}
                  </span>
                  <span
                    className={`w-10 rounded-full text-center text-xs ${g.monitor ? LEVEL_CHIP.monitor : "text-muted"}`}
                  >
                    {g.monitor}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">
            {t("Bars from 75% to 100% · intervention · monitor")}
          </p>
        </Card>
        <Card>
          <h3 className="font-semibold">{t("Programmes")}</h3>
          <div className="mt-2 space-y-3">
            {v.programmes.map((p) => (
              <div
                key={p.id}
                className="rounded-ogc border border-border p-3"
                style={{ borderLeft: `4px solid ${colour(p.id)}` }}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold">{p.name}</span>
                  <span className="text-xs text-muted">{p.term ?? ""}</span>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-2xl font-semibold">{fmt(p.rate)}</span>
                  <span className="text-xs text-muted">
                    {t("{n} students", { n: p.students })} ·{" "}
                    {t("{a} intervention · {b} monitor", { a: p.intervention, b: p.monitor })}
                  </span>
                </div>
                <p className="text-xs text-muted">
                  {t("Day {a} of {b} school days", { a: p.dayOf, b: p.schoolDays })}
                  {p.notTaken || p.partlyTaken ? (
                    <span className="text-amber-ink">
                      {" · "}
                      {t("{a} days not taken, {b} partly taken", {
                        a: p.notTaken,
                        b: p.partlyTaken,
                      })}
                    </span>
                  ) : null}
                </p>
              </div>
            ))}
            {!v.programmes.length ? (
              <p className="text-sm text-muted">{t("No homeroom in a current school year.")}</p>
            ) : null}
          </div>
        </Card>
      </div>

      <Students v={v} />
      <Rules v={v} />
    </div>
  );
}

function Trend({
  v,
  colour,
  progs,
}: {
  v: AttendanceIntel;
  colour: (id: string) => string;
  progs: { id: string; name: string }[];
}) {
  const t = useT();
  const [hover, setHover] = useState<number | null>(null);
  const months = [...new Set(v.months.map((m) => m.month))].sort();
  if (!months.length) return <p className="mt-6 text-sm text-muted">{t("No data yet.")}</p>;
  const W = 320;
  const H = 150;
  const lo = Math.min(80, ...v.months.map((m) => m.rate ?? 100)) - 2;
  const x = (i: number) =>
    months.length === 1 ? W / 2 : 28 + (i * (W - 40)) / (months.length - 1);
  const y = (r: number) => 8 + ((100 - r) / (100 - lo)) * (H - 28);
  const series = progs
    .map((p) => ({
      p,
      pts: months.map(
        (m) => v.months.find((x) => x.month === m && x.programmeId === p.id)?.rate ?? null,
      ),
    }))
    .filter((s) => s.pts.some((r) => r !== null));
  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-3 text-xs">
        {series.map((s) => (
          <span key={s.p.id} className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ background: colour(s.p.id) }} />
            {s.p.name}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1 w-full"
        role="img"
        aria-label={t("Attendance trend")}
      >
        {[100, 95, 90, 85, 80]
          .filter((g) => g > lo)
          .map((g) => (
            <g key={g}>
              <line
                x1={28}
                x2={W - 8}
                y1={y(g)}
                y2={y(g)}
                stroke="currentColor"
                strokeOpacity={0.1}
              />
              <text x={0} y={y(g) + 3} fontSize={9} fill="currentColor" opacity={0.6}>
                {g}%
              </text>
            </g>
          ))}
        {series.map((s) => (
          <polyline
            key={s.p.id}
            fill="none"
            stroke={colour(s.p.id)}
            strokeWidth={2}
            strokeLinejoin="round"
            points={s.pts.flatMap((r, i) => (r === null ? [] : [`${x(i)},${y(r)}`])).join(" ")}
          />
        ))}
        {months.map((m, i) => (
          <g key={m}>
            <text
              x={x(i)}
              y={H - 4}
              fontSize={9}
              textAnchor="middle"
              fill="currentColor"
              opacity={0.6}
            >
              {m.slice(5)}/{m.slice(2, 4)}
            </text>
            <rect
              x={x(i) - 14}
              y={0}
              width={28}
              height={H - 16}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          </g>
        ))}
        {hover !== null ? (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={4}
            y2={H - 18}
            stroke="currentColor"
            strokeOpacity={0.3}
          />
        ) : null}
      </svg>
      {hover !== null ? (
        <p className="text-xs">
          <span className="font-semibold">{months[hover]}</span>{" "}
          {series.map((s) => `${s.p.name} ${fmt(s.pts[hover] ?? null)}`).join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

function Gauge({ v }: { v: AttendanceIntel }) {
  const t = useT();
  const T = v.totals;
  const r = T.rate ?? 0;
  const a = Math.PI * (1 - r / 100);
  return (
    <div className="mt-2 text-center">
      <svg viewBox="0 0 200 110" className="mx-auto w-48" role="img" aria-label={fmt(T.rate)}>
        <path
          d="M 15 100 A 85 85 0 0 1 185 100"
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.12}
          strokeWidth={14}
          strokeLinecap="round"
        />
        {T.rate !== null ? (
          <path
            d={`M 15 100 A 85 85 0 0 1 ${100 + 85 * Math.cos(a)} ${100 - 85 * Math.sin(a)}`}
            fill="none"
            stroke="#00b894"
            strokeWidth={14}
            strokeLinecap="round"
          />
        ) : null}
        <text x={100} y={92} textAnchor="middle" fontSize={26} fontWeight={600} fill="currentColor">
          {fmt(T.rate)}
        </text>
      </svg>
      <p className="text-xs text-muted">{t("attended (present + late)")}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 text-left text-sm">
        {[
          [t("Present"), T.present],
          [t("Late"), T.late],
          [t("Unexcused"), T.unexcused],
          [t("Excused"), T.excused],
        ].map(([k, n]) => (
          <div key={String(k)} className="rounded-ogc bg-surface-2 px-3 py-1.5">
            <p className="text-xs text-muted">{k}</p>
            <p className="font-semibold">{n}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Students({ v }: { v: AttendanceIntel }) {
  const t = useT();
  const narrow = useNarrow();
  const [tab, setTab] = useState<"attention" | "intervention" | "monitor" | "all">("attention");
  const [find, setFind] = useState("");
  const [shown, setShown] = useState(25);
  const list = useMemo(() => {
    const f = find.trim().toLowerCase();
    return v.students.filter(
      (x) =>
        (tab === "all" || (tab === "attention" ? x.level !== "normal" : x.level === tab)) &&
        (!f || x.name.toLowerCase().includes(f)),
    );
  }, [v, tab, find]);
  const count = (k: typeof tab) =>
    k === "all"
      ? v.students.length
      : k === "attention"
        ? v.students.filter((x) => x.level !== "normal").length
        : v.students.filter((x) => x.level === k).length;
  return (
    <Card>
      <h3 className="font-semibold">{t("Students requiring attention")}</h3>
      <p className="text-xs text-muted">
        {t("For people to review; OGC never acts on these by itself.")}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {(["attention", "intervention", "monitor", "all"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-full border px-3 py-1 text-sm ${tab === k ? "border-brand bg-brand-weak font-semibold" : "border-border text-muted"}`}
          >
            {t(k === "attention" ? "Attention" : k === "all" ? "All" : LEVEL[k])} {count(k)}
          </button>
        ))}
        <input
          className="w-full rounded-full border border-border bg-surface px-3 py-1 text-sm sm:ml-auto sm:w-auto"
          placeholder={t("Search a student…")}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      </div>
      {narrow ? (
        <ul className="mt-2 space-y-2">
          {list.slice(0, shown).map((x) => (
            <StudentCard key={x.learnerId} x={x} />
          ))}
        </ul>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 text-left">{t("Student")}</th>
                <th className="px-2 text-left">{t("Class")}</th>
                <th className="px-2 text-left">{t("Level")}</th>
                <th className="px-2 text-right">{t("Attendance")}</th>
                <th className="px-2 text-right">{t("Unexcused")}</th>
                <th className="px-2 text-right">{t("Excused")}</th>
                <th className="px-2 text-right">{t("Late (window / year)")}</th>
                <th className="px-2 text-right">{t("Periods")}</th>
                <th className="px-2 text-left">{t("Next step")}</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, shown).map((x) => (
                <Row key={x.learnerId} x={x} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
        {t("Showing {a} of {b}", { a: Math.min(shown, list.length), b: list.length })}
        {list.length > shown ? (
          <>
            <Button variant="ghost" onClick={() => setShown(shown + 25)}>
              {t("Show 25 more")}
            </Button>
            <Button variant="ghost" onClick={() => setShown(list.length)}>
              {t("Show all")}
            </Button>
          </>
        ) : null}
      </div>
    </Card>
  );
}

function StudentCard({ x }: { x: IntelStudent }) {
  const t = useT();
  const first = x.warnings[0];
  return (
    <li className="rounded-ogc border border-border p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            to={`/students/${encodeURIComponent(x.learnerId)}`}
            className="font-medium hover:underline"
          >
            {x.name}
          </Link>
          <p className="truncate text-xs text-muted">{x.homeroom ?? x.grade ?? ""}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${LEVEL_CHIP[x.level]}`}>
          {t(LEVEL[x.level])}
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-4 gap-1 text-center text-xs">
        {(
          [
            ["Attendance", fmt(x.rate)],
            ["Unexcused", x.unexcused],
            ["Excused", x.excused],
            ["Late", `${x.lateWindow} / ${x.late}`],
          ] as const
        ).map(([k, val]) => (
          <div key={k} className="rounded-ogc bg-surface-2 px-1 py-1">
            <dt className="text-[10px] text-muted">{t(k)}</dt>
            <dd className="font-semibold">{val}</dd>
          </div>
        ))}
      </dl>
      {first ? (
        <p className="mt-2 text-xs">
          {t(INTEL_STEPS[first.code].step)}
          {x.warnings.length > 1 ? ` +${x.warnings.length - 1}` : ""}
        </p>
      ) : null}
    </li>
  );
}

function Row({ x }: { x: IntelStudent }) {
  const t = useT();
  const first = x.warnings[0];
  return (
    <tr className="border-t border-border">
      <td className="py-1.5">
        <Link
          to={`/students/${encodeURIComponent(x.learnerId)}`}
          className="font-medium hover:underline"
        >
          {x.name}
        </Link>
      </td>
      <td className="px-2 text-xs text-muted">{x.homeroom ?? x.grade ?? ""}</td>
      <td className="px-2">
        <span className={`rounded-full px-2 py-0.5 text-xs ${LEVEL_CHIP[x.level]}`}>
          {t(LEVEL[x.level])}
        </span>
      </td>
      <td className="px-2 text-right">{fmt(x.rate)}</td>
      <td className="px-2 text-right">{x.unexcused}</td>
      <td className="px-2 text-right">{x.excused}</td>
      <td className="px-2 text-right">
        {x.lateWindow} / {x.late}
      </td>
      <td
        className="px-2 text-right"
        title={t("{a} unexcused · {b} excused", { a: x.periodsAbsent, b: x.periodsExcused })}
      >
        {x.periodsAbsent + x.periodsExcused}
      </td>
      <td
        className="px-2 text-xs"
        title={x.warnings.map((w) => `${w.code}: ${w.value} ≥ ${w.threshold}`).join("\n")}
      >
        {first ? t(INTEL_STEPS[first.code].step) : "—"}
        {x.warnings.length > 1 ? ` +${x.warnings.length - 1}` : ""}
      </td>
    </tr>
  );
}

function Rules({ v }: { v: AttendanceIntel }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [f, setF] = useState<AttendanceRules>({
    tardyWindow: v.rules.tardyWindow,
    tardyStage2: v.rules.tardyStage2,
    tardyStage3: v.rules.tardyStage3,
    unexcusedIntervention: v.rules.unexcusedIntervention,
    absenceMonitor: v.rules.absenceMonitor,
    rateConcern: v.rules.rateConcern,
  });
  const [msg, setMsg] = useState("");
  const num = (k: keyof AttendanceRules, label: string) => (
    <label className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <input
        type="number"
        className="w-20 rounded-ogc border border-border bg-surface px-2 py-0.5 text-right"
        disabled={!v.rules.canEdit}
        value={f[k] as number}
        onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })}
      />
    </label>
  );
  return (
    <Card>
      <details>
        <summary className="cursor-pointer font-semibold">
          {t("How the numbers are calculated, and the school's rules")}
        </summary>
        <div className="mt-2 grid gap-4 text-sm lg:grid-cols-2">
          <ul className="list-disc space-y-1 pl-5 text-muted">
            <li>
              {t(
                "One mark a student a school day (homeroom): ManageBac's, read every night, or one entered in OGC.",
              )}
            </li>
            <li>
              {t(
                "Attendance rate = (present + late) / days recorded. Absence days = unexcused + excused; a day counts once, however many periods were missed.",
              )}
            </li>
            <li>
              {t(
                "Late days are counted in the rules' window; absence and the rate over the school year to date.",
              )}
            </li>
            <li>{t("Warnings are for people to review, never an automatic sanction.")}</li>
          </ul>
          <div className="space-y-1.5">
            <label className="flex items-center justify-between gap-2">
              <span>{t("Count late days in")}</span>
              <select
                className="rounded-ogc border border-border bg-surface px-2 py-0.5"
                disabled={!v.rules.canEdit}
                value={f.tardyWindow}
                onChange={(e) =>
                  setF({ ...f, tardyWindow: e.target.value as AttendanceRules["tardyWindow"] })
                }
              >
                <option value="term">{t("the current term")}</option>
                <option value="ytd">{t("the school year")}</option>
                <option value="30d">{t("the last 30 days")}</option>
              </select>
            </label>
            {num("tardyStage2", t("Late days → coordinator calls the family"))}
            {num("tardyStage3", t("Late days → Head / Deputy Head of School parent meeting"))}
            {num("unexcusedIntervention", t("Unexcused absence days → contact the family"))}
            {num("absenceMonitor", t("Absence days → homeroom teacher follows up"))}
            {num("rateConcern", t("Attendance rate under (%) → review with the coordinator"))}
            {v.rules.canEdit ? (
              <div className="flex items-center gap-2 pt-1">
                <Button
                  disabled={f.tardyStage3 <= f.tardyStage2}
                  onClick={async () => {
                    const r = await platformApi.saveAttendanceRules(s, f);
                    setMsg(r.ok ? t("Saved.") : t("Could not save: {r}", { r: r.reason }));
                    if (r.ok) await qc.invalidateQueries({ queryKey: ["attendance-intel"] });
                  }}
                >
                  {t("Save the rules")}
                </Button>
                {msg ? <span className="text-xs text-muted">{msg}</span> : null}
              </div>
            ) : null}
            <p className="text-xs text-muted">
              {v.rules.updatedBy
                ? t("Last changed by {n}", { n: v.rules.updatedBy })
                : t(
                    "OGC's defaults: the school's tardy procedure (2 late: coordinator call, 3: parent meeting) and proposed absence thresholds.",
                  )}
            </p>
          </div>
        </div>
      </details>
    </Card>
  );
}

function exportList(v: AttendanceIntel) {
  const head = [
    "Student",
    "Programme",
    "Grade",
    "Homeroom",
    "Level",
    "Attendance %",
    "Days recorded",
    "Present",
    "Late (window)",
    "Late (year)",
    "Unexcused",
    "Excused",
    "Warnings",
  ];
  const rows = v.students.map((x) => [
    x.name,
    x.programme,
    x.grade ?? "",
    x.homeroom ?? "",
    x.level,
    x.rate === null ? "" : String(x.rate),
    String(x.recorded),
    String(x.present),
    String(x.lateWindow),
    String(x.late),
    String(x.unexcused),
    String(x.excused),
    String(x.periodsAbsent),
    String(x.periodsExcused),
    x.warnings.map((w) => `${INTEL_STEPS[w.code].step} (${w.value} ≥ ${w.threshold})`).join("; "),
  ]);
  download(
    xlsxOf([{ name: "Attendance", rows: [head, ...rows] }]),
    `Attendance_${v.asOf}.xlsx`,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
}
