// AT-1 (owner 23/12, OGC-ADR-074): the Attendance section, in the dashboard's style.
//  - Staff (their centers) and teachers (their classes): what to mark today and what was missed,
//    marked right here; rates by class and by learner; a learner's month; an Excel export.
//  - Learners and parents: their own month and the absences of the last 14 days.
import { usePackages } from "../packages";
import { AttendanceIntelView } from "./AttendanceIntel";
import { AttendanceClassesView } from "./AttendanceClasses";
import { ClassReports } from "../live/reports";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  MyAttendance,
  AbsenceExcuse,
  AttendanceDay,
  AttendanceMark,
  AttendanceOverview,
  BoardSession,
} from "@ogc/contracts";
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  SCROLL_ROW,
  Spinner,
  StatTile,
} from "../../ui";
import { useI18n, useT } from "../../i18n";
import { formatCenterDate, formatCenterDateTime } from "../../lib/centerTime";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { Avatar } from "../avatars";
import { useChildren } from "../children";
import { xlsxOf } from "../../features/studio/importKit";

const MARKS: AttendanceMark[] = ["present", "late", "absent"];
const MARK_LABEL: Record<AttendanceMark, string> = {
  present: "Present",
  late: "Late",
  absent: "Absent",
};
const MARK_ON: Record<AttendanceMark, string> = {
  present: "bg-success text-white font-semibold",
  late: "bg-amber text-white font-semibold",
  absent: "bg-danger text-white font-semibold",
};
const MARK_DOT: Record<AttendanceMark, string> = {
  present: "bg-success",
  late: "bg-amber",
  absent: "bg-danger",
};
const REFUSAL: Record<string, string> = {
  not_found: "Not found.",
  not_started: "This session has not started yet.",
  incomplete: "Every learner needs a mark.",
  not_on_roster: "A learner is not on this class.",
  cancelled: "This session was cancelled.",
};

const VN = 7 * 3_600_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const thisMonth = () => vnDay(Date.now()).slice(0, 7);
const shiftMonth = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  });

function Deco() {
  return (
    <svg
      className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
      width={130}
      height={130}
      viewBox="0 0 140 140"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.2}
      aria-hidden="true"
    >
      {[20, 34, 48, 62].map((r) => (
        <circle key={r} cx={70} cy={70} r={r} />
      ))}
    </svg>
  );
}

function Pct({ pct }: { pct: number | null }) {
  const c =
    pct === null ? "bg-surface-2" : pct >= 90 ? "bg-success" : pct >= 75 ? "bg-amber" : "bg-danger";
  return (
    <span className="flex min-w-[7rem] items-center gap-2">
      <span className="h-2 flex-1 rounded-full bg-surface-2">
        <span className={`block h-2 rounded-full ${c}`} style={{ width: `${pct ?? 0}%` }} />
      </span>
      <span className="w-10 text-right text-sm font-semibold">
        {pct === null ? "—" : `${pct}%`}
      </span>
    </span>
  );
}

// ── marking a session in place ─────────────────────────────────────────────────────────────
export function MarkSheet({ s, onDone }: { s: BoardSession; onDone: () => void }) {
  const t = useT();
  const session = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["session-attendance", s.id],
    queryFn: () => platformApi.sessionAttendance(session, s.id),
  });
  const [marks, setMarks] = useState<Record<string, AttendanceMark>>({});
  useEffect(() => {
    if (!q.data) return;
    const m: Record<string, AttendanceMark> = {};
    for (const r of q.data.rows) if (r.mark) m[r.learnerId] = r.mark;
    // EX-1: an excused learner starts as absent (they may still come: mark them present)
    for (const r of q.data.rows) if (!r.mark && r.excused) m[r.learnerId] = "absent";
    setMarks(m);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () =>
      platformApi.recordAttendance(
        session,
        s.id,
        Object.entries(marks).map(([learnerId, mark]) => ({ learnerId, mark })),
      ),
    onSuccess: (r) => {
      if (r.ok) {
        qc.setQueryData(["session-attendance", s.id], r.attendance);
        void qc.invalidateQueries({ queryKey: ["attendance"] });
        void qc.invalidateQueries({ queryKey: ["to-mark"] });
        onDone();
      }
    },
  });
  if (q.isLoading) return <Spinner label="Loading session" />;
  if (!q.data) return <ErrorState message="This session is not available to you." />;
  const rows = q.data.rows;
  const complete = rows.length > 0 && rows.every((r) => marks[r.learnerId]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {MARKS.slice(0, 1).map((m) => (
          <button
            key={m}
            type="button"
            className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold hover:bg-surface-2"
            onClick={() =>
              setMarks(Object.fromEntries(rows.map((r) => [r.learnerId, r.excused ? "absent" : m])))
            }
          >
            ✓ {t("Everyone present")}
          </button>
        ))}
      </div>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.learnerId} className="flex flex-wrap items-center gap-2 py-2">
            <Avatar session={session} id={r.learnerId} name={r.displayName} size={28} />
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-medium">{r.displayName}</span>
              {r.makeupFor ? (
                <span className="text-muted">
                  {" "}
                  · {t("make-up for {what}", { what: r.makeupFor })}
                </span>
              ) : null}
              {r.excused ? (
                <span className="ml-1.5 rounded-full bg-brand-weak px-2 py-0.5 text-xs font-semibold text-brand-ink">
                  {t("Excused")}
                </span>
              ) : null}
            </span>
            <span
              role="radiogroup"
              aria-label={r.displayName}
              className="inline-flex rounded-full border border-border bg-surface p-0.5"
            >
              {MARKS.map((m) => (
                <label
                  key={m}
                  className={`relative cursor-pointer rounded-full px-3 py-1 text-xs transition ${
                    marks[r.learnerId] === m ? MARK_ON[m] : "text-muted hover:text-fg"
                  }`}
                >
                  <input
                    type="radio"
                    className="absolute inset-0 cursor-pointer opacity-0"
                    name={`mark-${s.id}-${r.learnerId}`}
                    aria-label={`${r.displayName} ${m}`}
                    checked={marks[r.learnerId] === m}
                    onChange={() => setMarks((x) => ({ ...x, [r.learnerId]: m }))}
                  />
                  {t(MARK_LABEL[m])}
                </label>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!complete || save.isPending} onClick={() => save.mutate()}>
          {t("Save attendance")}
        </Button>
        <button type="button" className="text-sm text-muted hover:underline" onClick={onDone}>
          {t("Close")}
        </button>
        {save.data && !save.data.ok ? (
          <span role="alert" className="text-sm text-danger">
            {t(REFUSAL[save.data.reason] ?? save.data.reason)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function SessionCard({ s, past }: { s: BoardSession; past?: boolean }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const tone =
    s.status === "to_mark"
      ? past
        ? "red"
        : 1
      : s.status === "marked"
        ? 3
        : s.status === "cancelled"
          ? 2
          : 0;
  const label =
    s.status === "to_mark"
      ? "To mark"
      : s.status === "marked"
        ? "Marked"
        : s.status === "cancelled"
          ? "Cancelled"
          : "Upcoming";
  return (
    <article
      data-tone={tone}
      aria-label={`${s.className} · ${s.title}`}
      className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
    >
      <div className="ogc-tone-head relative isolate flex flex-wrap items-center gap-3 p-4">
        <Deco />
        <span className="ogc-tone-solid inline-flex h-12 w-14 shrink-0 flex-col items-center justify-center rounded-xl text-sm font-bold leading-tight">
          {hhmm(s.at)}
          {past ? (
            <span className="text-[10px] font-medium opacity-90">
              {formatCenterDate(s.at, locale).split(",").pop()?.trim().slice(0, 5)}
            </span>
          ) : null}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {s.className}
            {s.kind === "makeup" ? (
              <span className="ml-1.5 text-xs font-normal text-muted">({t("make-up")})</span>
            ) : null}
          </p>
          <p className="truncate text-xs text-muted">
            {s.title} · {s.centerName} · {t("{n} learners", { n: s.learners })}
            {s.excusesPending ? (
              <span className="ml-1 font-semibold text-amber-ink">
                · {t("{n} excuse requests", { n: s.excusesPending })}
              </span>
            ) : null}
          </p>
        </div>
        <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold shadow-sm">
          {t(label)}
        </span>
      </div>
      {s.status === "upcoming" || (s.status === "cancelled" && !open) ? null : (
        <div className="space-y-3 p-4 pt-3">
          {s.status === "marked" ? (
            <p className="flex flex-wrap gap-3 text-sm">
              <span>✅ {t("{n} present", { n: s.counts.present })}</span>
              <span>⏰ {t("{n} late", { n: s.counts.late })}</span>
              <span className={s.counts.absent ? "font-semibold text-danger" : ""}>
                ❌ {t("{n} absent", { n: s.counts.absent })}
              </span>
              {s.counts.excused ? (
                <span>📝 {t("{n} excused", { n: s.counts.excused })}</span>
              ) : null}
            </p>
          ) : null}
          {open ? (
            <MarkSheet s={s} onDone={() => setOpen(false)} />
          ) : s.canMark && (s.status === "to_mark" || s.status === "marked") ? (
            <Button
              variant={s.status === "to_mark" ? "primary" : "ghost"}
              aria-label={`${t(s.status === "to_mark" ? "Mark attendance" : "Change marks")} · ${s.className} · ${formatCenterDateTime(s.at, locale)}`}
              onClick={() => setOpen(true)}
            >
              {t(s.status === "to_mark" ? "Mark attendance" : "Change marks")}
            </Button>
          ) : s.status === "to_mark" ? (
            <p className="text-xs text-muted">{t("The class teacher marks this session.")}</p>
          ) : null}
        </div>
      )}
    </article>
  );
}

// ── a learner's month ──────────────────────────────────────────────────────────────────────
export function MonthGrid({ days }: { days: AttendanceDay[] }) {
  const { t, locale } = useI18n();
  if (!days.length) return <p className="text-sm text-muted">{t("No sessions this month.")}</p>;
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" aria-label={t("Sessions")}>
      {days.map((d) => (
        <li
          key={d.sessionId}
          className={`rounded-xl border p-2.5 text-xs ${
            d.mark === "absent" && d.excuse === "accepted"
              ? "border-brand bg-brand-weak"
              : d.mark === "absent"
                ? "border-danger bg-danger-weak"
                : d.mark === "late"
                  ? "border-amber bg-amber-weak"
                  : d.mark === "present"
                    ? "border-success bg-success-weak"
                    : "border-border bg-surface"
          }`}
        >
          <p className="flex items-center gap-1.5 font-semibold">
            {d.mark ? <span className={`h-2 w-2 rounded-full ${MARK_DOT[d.mark]}`} /> : null}
            {formatCenterDate(d.at, locale)}
          </p>
          <p className="truncate text-muted">
            {hhmm(d.at)} · {d.className}
            {d.kind === "makeup" ? ` (${t("make-up")})` : ""}
          </p>
          <p className="mt-0.5 font-medium">
            {d.mark === "absent" && d.excuse === "accepted"
              ? t("Excused absence")
              : d.mark
                ? t(MARK_LABEL[d.mark])
                : d.status === "cancelled"
                  ? t("Cancelled")
                  : d.status === "upcoming"
                    ? d.excuse === "accepted"
                      ? t("Excused — will be made up")
                      : d.excuse === "pending"
                        ? t("Excuse requested")
                        : t("Upcoming")
                    : t("Not marked yet")}
          </p>
        </li>
      ))}
    </ul>
  );
}

function MonthPicker({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        aria-label={t("Previous month")}
        className="h-9 w-9 rounded-full border border-border bg-surface hover:bg-surface-2"
        onClick={() => setMonth(shiftMonth(month, -1))}
      >
        ‹
      </button>
      <span className="min-w-[6rem] text-center font-semibold">
        {month.slice(5)}/{month.slice(0, 4)}
      </span>
      <button
        type="button"
        aria-label={t("Next month")}
        className="h-9 w-9 rounded-full border border-border bg-surface hover:bg-surface-2"
        onClick={() => setMonth(shiftMonth(month, 1))}
      >
        ›
      </button>
    </div>
  );
}

export function LearnerMonth({ learnerId }: { learnerId: string }) {
  const t = useT();
  const s = useSignedIn();
  const [month, setMonth] = useState(thisMonth());
  const q = useQuery({
    queryKey: ["attendance", "learner", learnerId, month],
    queryFn: () => platformApi.learnerAttendance(s, learnerId, month),
  });
  return (
    <div className="space-y-3">
      <ClassReports learnerId={learnerId} limit={5} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthPicker month={month} setMonth={setMonth} />
        {q.data ? (
          <p className="flex flex-wrap gap-3 text-sm">
            <span>✅ {q.data.counts.present}</span>
            <span>⏰ {q.data.counts.late}</span>
            <span>❌ {q.data.counts.absent}</span>
            {q.data.counts.excused ? <span>📝 {q.data.counts.excused}</span> : null}
            <span className="font-semibold">
              {t("Attendance")}: {q.data.counts.pct === null ? "—" : `${q.data.counts.pct}%`}
            </span>
          </p>
        ) : null}
      </div>
      {q.isLoading ? <Spinner label="Loading" /> : q.data ? <MonthGrid days={q.data.days} /> : null}
    </div>
  );
}

// ── export ─────────────────────────────────────────────────────────────────────────────────
async function exportMonth(
  s: ReturnType<typeof useSignedIn>,
  o: AttendanceOverview,
  month: string,
  t: (k: string, v?: Record<string, string | number>) => string,
) {
  const histories = await Promise.all(
    o.learners.map((l) => platformApi.learnerAttendance(s, l.learnerId, month)),
  );
  const byClass = new Map<string, Map<string, Map<string, AttendanceMark | null>>>();
  const dates = new Map<string, Set<string>>();
  for (const h of histories)
    for (const d of h.days) {
      if (d.kind !== "regular" || d.status === "cancelled") continue;
      const cls = byClass.get(d.className) ?? new Map();
      byClass.set(d.className, cls);
      const row = cls.get(h.learner.name) ?? new Map();
      cls.set(h.learner.name, row);
      const key = new Date(Date.parse(d.at) + VN).toISOString().slice(5, 16).replace("T", " ");
      row.set(key, d.mark);
      const ds = dates.get(d.className) ?? new Set();
      ds.add(key);
      dates.set(d.className, ds);
    }
  const sym = (m: AttendanceMark | null | undefined) =>
    m === "present" ? "P" : m === "late" ? "M" : m === "absent" ? "V" : "";
  const sheets = [...byClass.entries()].map(([cls, rows]) => {
    const cols = [...(dates.get(cls) ?? [])].sort();
    const head = [t("Learner"), ...cols, t("Present"), t("Late"), t("Absent")];
    const body = [...rows.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, r]) => {
        const v = cols.map((c) => r.get(c) ?? null);
        return [
          name,
          ...v.map(sym),
          String(v.filter((x) => x === "present").length),
          String(v.filter((x) => x === "late").length),
          String(v.filter((x) => x === "absent").length),
        ];
      });
    return {
      name: cls.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Class",
      rows: [head, ...body, [], [t("P = present · M = late · V = absent")]],
    };
  });
  if (!sheets.length) sheets.push({ name: month, rows: [[t("No sessions this month.")]] });
  const blob = new Blob([xlsxOf(sheets)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `diem-danh-${month}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ── the staff / teacher page ───────────────────────────────────────────────────────────────
const TABS = [
  { id: "mark", label: "To mark" },
  { id: "excuses", label: "Excuse requests" },
  { id: "rates", label: "Rates" },
  { id: "history", label: "Learner history" },
] as const;
type Tab = (typeof TABS)[number]["id"];
const RANGES = [
  { id: "7", label: "Last 7 days" },
  { id: "30", label: "Last 30 days" },
  { id: "month", label: "This month" },
] as const;

/** AI-1: a K-12 school opens on Attendance Intelligence; classes and sessions one click away */
export function AttendancePage() {
  const t = useT();
  const s = useSignedIn();
  const k12 = usePackages(s).includes("k12");
  const [view, setView] = useState<"intel" | "sessions">("intel");
  if (!k12) return <AttendanceSessions />;
  return (
    <section className="space-y-4">
      <PageHeader
        title="Attendance"
        subtitle="Homeroom days and class periods: the school's rate, who needs someone to look, and each class."
      />
      <div role="tablist" aria-label={t("Attendance")} className={SCROLL_ROW}>
        {(
          [
            ["intel", "Attendance Intelligence"],
            ["sessions", "Classes and sessions"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={view === k}
            onClick={() => setView(k)}
            className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-sm ${
              view === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {view === "intel" ? (
        <AttendanceIntelView />
      ) : (
        <AttendanceClassesView sessions={<AttendanceSessions />} />
      )}
    </section>
  );
}

function AttendanceSessions() {
  const t = useT();
  const s = useSignedIn();
  const [tab, setTab] = useState<Tab>("mark");
  const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("30");
  const [center, setCenter] = useState("");
  const [learner, setLearner] = useState("");
  const [exportMonthValue, setExportMonth] = useState(thisMonth());
  const [exporting, setExporting] = useState(false);
  const today = vnDay(Date.now());
  const from =
    range === "7"
      ? addDays(today, -6)
      : range === "30"
        ? addDays(today, -29)
        : `${today.slice(0, 8)}01`;
  const q = useQuery({
    queryKey: ["attendance", "overview", s.principalId, from, today, center],
    queryFn: () => platformApi.attendanceOverview(s, { from, to: today, center }),
  });
  const o = q.data;
  const toMark = useMemo(
    () => (o ? o.today.filter((x) => x.status === "to_mark").length + o.unmarked.length : 0),
    [o],
  );
  if (q.isLoading) return <Spinner label="Loading attendance" />;
  if (q.isError || !o)
    return <ErrorState message="Could not load attendance." onRetry={() => void q.refetch()} />;
  const pick = learner || o.learners[0]?.learnerId || "";
  return (
    <section className="space-y-5">
      <PageHeader
        title="Attendance"
        subtitle={t(
          o.scope === "center"
            ? "Mark, follow and export attendance for your centers."
            : "Mark and follow attendance for your classes.",
        )}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          className="h-full text-left [&>*]:h-full"
          onClick={() => setTab("mark")}
        >
          <StatTile
            tone={toMark ? "red" : "green"}
            icon="check"
            label={t("To mark")}
            value={toMark}
            hint={t("{n} from earlier days", { n: o.unmarked.length })}
          />
        </button>
        <button
          type="button"
          className="h-full text-left [&>*]:h-full"
          onClick={() => setTab("rates")}
        >
          <StatTile
            tone="green"
            icon="chart"
            label={t("Attendance rate")}
            value={o.totals.pct === null ? "—" : `${o.totals.pct}%`}
            hint={t(RANGES.find((r) => r.id === range)!.label)}
          />
        </button>
        <button
          type="button"
          className="h-full text-left [&>*]:h-full"
          onClick={() => setTab("rates")}
        >
          <StatTile
            tone="orange"
            icon="clock"
            label={t("Absences")}
            value={o.totals.absent}
            hint={t("{n} late", { n: o.totals.late })}
          />
        </button>
        <button
          type="button"
          className="h-full text-left [&>*]:h-full"
          onClick={() => setTab("rates")}
        >
          <StatTile
            tone="blue"
            icon="book"
            label={t("Sessions marked")}
            value={o.totals.sessionsMarked}
            hint={t("{n} classes", { n: o.classes.length })}
          />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={t("Attendance")} className="flex flex-wrap gap-2">
          {TABS.map((x) => (
            <button
              key={x.id}
              role="tab"
              type="button"
              aria-selected={tab === x.id}
              onClick={() => setTab(x.id)}
              className={`rounded-full border px-4 py-1.5 text-sm transition ${
                tab === x.id
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {t(x.label)}
              {x.id === "mark" && toMark ? (
                <span className="ml-1.5 rounded-full bg-danger px-1.5 text-xs text-white">
                  {toMark}
                </span>
              ) : null}
              {x.id === "excuses" && o.excuses.length ? (
                <span className="ml-1.5 rounded-full bg-amber px-1.5 text-xs text-white">
                  {o.excuses.length}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {o.scope === "center" && o.centers.length > 1 ? (
          <select
            aria-label={t("Center")}
            className="rounded-full border border-border bg-surface px-4 py-1.5 text-sm"
            value={center}
            onChange={(e) => setCenter(e.target.value)}
          >
            <option value="">{t("All centers")}</option>
            {o.centers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {tab === "mark" ? (
        <div className="space-y-5">
          <section aria-label={t("Today")} className="space-y-3">
            <h2 className="text-lg font-semibold">{t("Today")}</h2>
            {o.today.length ? (
              <div className="grid gap-3 lg:grid-cols-2">
                {o.today.map((x) => (
                  <SessionCard key={x.id} s={x} />
                ))}
              </div>
            ) : (
              <p className="rounded-ogc-lg border border-border bg-surface p-4 text-sm text-muted shadow-sm">
                {t("No sessions today.")}
              </p>
            )}
          </section>
          {o.unmarked.length ? (
            <section aria-label={t("Not marked yet")} className="space-y-3">
              <h2 className="text-lg font-semibold text-danger">
                {t("Not marked yet")} · {o.unmarked.length}
              </h2>
              <p className="text-xs text-muted">
                {t(
                  "Sessions of the last 30 days without attendance. Absences decide make-ups, so mark them soon.",
                )}
              </p>
              <div className="grid gap-3 lg:grid-cols-2">
                {o.unmarked.map((x) => (
                  <SessionCard key={x.id} s={x} past />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === "excuses" ? (
        <section aria-label={t("Excuse requests")} className="space-y-3">
          <p className="text-xs text-muted">
            {t(
              "Parents and learners ask before the session. Accepted, the lesson goes to Make-ups at once and does not lower the attendance rate.",
            )}
          </p>
          {o.excuses.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {o.excuses.map((x) => (
                <ExcuseCard key={x.id} x={x} />
              ))}
            </div>
          ) : (
            <p className="rounded-ogc-lg border border-border bg-surface p-4 text-sm text-muted shadow-sm">
              {t("No requests waiting.")}
            </p>
          )}
        </section>
      ) : null}

      {tab === "rates" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label={t("Period")} className="flex flex-wrap gap-1.5">
              {RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={range === r.id}
                  onClick={() => setRange(r.id)}
                  className={`rounded-full border px-3 py-1.5 text-xs transition ${
                    range === r.id
                      ? "border-brand bg-brand-weak font-semibold"
                      : "border-border bg-surface text-muted hover:bg-surface-2"
                  }`}
                >
                  {t(r.label)}
                </button>
              ))}
            </div>
            <span className="flex-1" />
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted">{t("Export month")}</span>
              <input
                type="month"
                aria-label={t("Export month")}
                className="rounded-full border border-border bg-surface px-3 py-1.5"
                value={exportMonthValue}
                onChange={(e) => setExportMonth(e.target.value)}
              />
            </label>
            <Button
              variant="ghost"
              disabled={exporting || !o.learners.length}
              onClick={async () => {
                setExporting(true);
                try {
                  await exportMonth(s, o, exportMonthValue, t);
                } finally {
                  setExporting(false);
                }
              }}
            >
              ⬇ {t(exporting ? "Preparing…" : "Excel")}
            </Button>
          </div>
          <section className="overflow-x-auto rounded-ogc-lg border border-border bg-surface p-4 shadow-sm">
            <h2 className="mb-2 font-semibold">{t("By class")}</h2>
            {o.classes.length ? (
              <table className="w-full min-w-[520px] text-sm" aria-label={t("By class")}>
                <thead className="text-left text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th className="py-1.5">{t("Class")}</th>
                    <th>{t("Sessions")}</th>
                    <th>✅</th>
                    <th>⏰</th>
                    <th>❌</th>
                    <th title={t("Excused")}>📝</th>
                    <th>{t("Rate")}</th>
                  </tr>
                </thead>
                <tbody>
                  {o.classes.map((c) => (
                    <tr key={c.classId} className="border-t border-border">
                      <td className="py-2">
                        <span className="font-medium">{c.className}</span>
                        {o.scope === "center" ? (
                          <span className="block text-xs text-muted">{c.centerName}</span>
                        ) : null}
                      </td>
                      <td>{c.sessions}</td>
                      <td>{c.present}</td>
                      <td>{c.late}</td>
                      <td className={c.absent ? "font-semibold text-danger" : ""}>{c.absent}</td>
                      <td>{c.excused}</td>
                      <td>
                        <Pct pct={c.pct} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-muted">{t("No classes yet.")}</p>
            )}
          </section>
          <section className="space-y-2">
            <h2 className="font-semibold">{t("By learner — lowest first")}</h2>
            {o.learners.length ? (
              <ul className="grid gap-2 md:grid-cols-2" aria-label={t("By learner")}>
                {o.learners.map((l) => (
                  <li key={l.learnerId}>
                    <button
                      type="button"
                      onClick={() => {
                        setLearner(l.learnerId);
                        setTab("history");
                      }}
                      className={`flex w-full items-center gap-3 rounded-ogc-lg border bg-surface p-3 text-left text-sm shadow-sm hover:bg-surface-2 ${
                        l.absentStreak >= 2 ? "border-danger" : "border-border"
                      }`}
                    >
                      <Avatar session={s} id={l.learnerId} name={l.name} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{l.name}</span>
                        <span className="block truncate text-xs text-muted">
                          {l.classes.join(", ")} · ✅ {l.present} · ⏰ {l.late} · ❌ {l.absent}
                          {l.excused ? ` · 📝 ${l.excused}` : ""}
                          {l.absentStreak >= 2
                            ? ` · ${t("{n} absences in a row", { n: l.absentStreak })}`
                            : ""}
                        </span>
                      </span>
                      <Pct pct={l.pct} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No learners yet" />
            )}
          </section>
        </div>
      ) : null}

      {tab === "history" ? (
        <section className="space-y-3 rounded-ogc-lg border border-border bg-surface p-4 shadow-sm">
          {o.learners.length ? (
            <>
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted">{t("Learner")}</span>
                <select
                  className="rounded-full border border-border bg-surface px-4 py-1.5"
                  value={pick}
                  onChange={(e) => setLearner(e.target.value)}
                >
                  {[...o.learners]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((l) => (
                      <option key={l.learnerId} value={l.learnerId}>
                        {l.name}
                      </option>
                    ))}
                </select>
              </label>
              {pick ? <LearnerMonth learnerId={pick} /> : null}
            </>
          ) : (
            <p className="text-sm text-muted">{t("No learners yet.")}</p>
          )}
        </section>
      ) : null}
    </section>
  );
}

// ── requests to be excused (EX-1) ──────────────────────────────────────────────────────────
const EXCUSE_STATE: Record<AbsenceExcuse["state"], { label: string; tone: string }> = {
  pending: { label: "Waiting for the center", tone: "bg-amber-weak text-amber-ink" },
  accepted: { label: "Accepted", tone: "bg-success-weak text-success-ink" },
  declined: { label: "Declined", tone: "bg-danger-weak text-danger" },
  withdrawn: { label: "Withdrawn", tone: "bg-surface-2 text-muted" },
};
const EXCUSE_REFUSAL: Record<string, string> = {
  started: "The session has already started.",
  already_requested: "A request for this session is already there.",
  decided: "This request was already decided.",
  not_allowed: "Not allowed.",
  not_found: "Not found.",
  invalid: "Write a short reason.",
  not_on_roster: "Not on this class.",
  not_regular: "Only regular sessions.",
};

function ExcuseCard({ x }: { x: AbsenceExcuse }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const act = useMutation({
    mutationFn: (accept: boolean) => platformApi.decideExcuse(s, x.id, accept, note.trim()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance"] }),
  });
  return (
    <article
      data-tone={1}
      aria-label={`${x.learnerName} · ${x.className}`}
      className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
    >
      <div className="ogc-tone-head relative isolate flex items-center gap-3 p-4">
        <Deco />
        <Avatar
          session={s}
          id={x.learnerId}
          name={x.learnerName}
          size={40}
          fallbackClassName="ogc-tone-solid"
        />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{x.learnerName}</p>
          <p className="truncate text-xs text-muted">
            {x.className} · {x.sessionTitle} · {formatCenterDateTime(x.sessionAt, locale)}
          </p>
        </div>
      </div>
      <div className="space-y-3 p-4 pt-3 text-sm">
        <p>
          “{x.reason}”{" "}
          <span className="text-xs text-muted">
            — {x.submittedBy}, {formatCenterDateTime(x.submittedAt, locale)}
          </span>
        </p>
        <input
          aria-label={t("Note for the family (optional)")}
          placeholder={t("Note for the family (optional)")}
          className="w-full rounded-ogc border border-border bg-surface px-3 py-1.5"
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            aria-label={`${t("Accept")} · ${x.learnerName}`}
            disabled={act.isPending}
            onClick={() => act.mutate(true)}
          >
            {t("Accept")}
          </Button>
          <Button
            variant="ghost"
            aria-label={`${t("Decline")} · ${x.learnerName}`}
            disabled={act.isPending}
            onClick={() => act.mutate(false)}
          >
            {t("Decline")}
          </Button>
          {act.data && !act.data.ok ? (
            <span role="alert" className="text-danger">
              {t(EXCUSE_REFUSAL[act.data.reason] ?? act.data.reason)}
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function AskExcuse({
  learnerId,
  upcoming,
}: {
  learnerId: string;
  upcoming: { sessionId: string; at: string; className: string; title: string }[];
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const ask = useMutation({
    mutationFn: (sessionId: string) =>
      platformApi.askExcuse(s, { sessionId, learnerId, reason: reason.trim() }),
    onSuccess: (r) => {
      if (r.ok) {
        setOpen(null);
        setReason("");
        void qc.invalidateQueries({ queryKey: ["attendance"] });
      }
    },
  });
  const me = useQuery({
    queryKey: ["attendance", "me"],
    queryFn: () => platformApi.myAttendance(s),
  });
  const live = new Set(
    (me.data?.excuses ?? [])
      .filter((x) => x.learnerId === learnerId && (x.state === "pending" || x.state === "accepted"))
      .map((x) => x.sessionId),
  );
  return (
    <section
      data-tone={0}
      aria-label={t("Ask to be excused")}
      className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
    >
      <div className="ogc-tone-head relative isolate p-4">
        <Deco />
        <h2 className="text-base font-semibold">📝 {t("Ask to be excused")}</h2>
        <p className="text-xs text-muted">
          {t("Before the session starts. The center confirms; the lesson can then be made up.")}
        </p>
      </div>
      <ul className="divide-y divide-border px-4 pb-2">
        {upcoming.length ? (
          upcoming.map((u) => (
            <li key={u.sessionId} className="space-y-2 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{formatCenterDateTime(u.at, locale)}</span>
                  <span className="block text-xs text-muted">
                    {u.className} · {u.title}
                  </span>
                </span>
                {live.has(u.sessionId) ? (
                  <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs text-muted">
                    {t("Requested")}
                  </span>
                ) : open === u.sessionId ? null : (
                  <Button
                    variant="ghost"
                    aria-label={`${t("Ask to be excused")} · ${formatCenterDateTime(u.at, locale)}`}
                    onClick={() => {
                      setOpen(u.sessionId);
                      setReason("");
                    }}
                  >
                    {t("Ask to be excused")}
                  </Button>
                )}
              </div>
              {open === u.sessionId ? (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    ask.mutate(u.sessionId);
                  }}
                >
                  <label className="min-w-[14rem] flex-1">
                    <span className="block text-xs text-muted">{t("Reason")}</span>
                    <input
                      className="w-full rounded-ogc border border-border bg-surface px-3 py-1.5"
                      maxLength={300}
                      required
                      value={reason}
                      placeholder={t("e.g. ill, a family trip")}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <Button type="submit" disabled={!reason.trim() || ask.isPending}>
                    {t("Send")}
                  </Button>
                  <button
                    type="button"
                    className="text-sm text-muted hover:underline"
                    onClick={() => setOpen(null)}
                  >
                    {t("Back")}
                  </button>
                  {ask.data && !ask.data.ok ? (
                    <span role="alert" className="w-full text-sm text-danger">
                      {t(EXCUSE_REFUSAL[ask.data.reason] ?? ask.data.reason)}
                    </span>
                  ) : null}
                </form>
              ) : null}
            </li>
          ))
        ) : (
          <li className="py-3 text-sm text-muted">{t("No sessions in the next 14 days.")}</li>
        )}
      </ul>
    </section>
  );
}

function MyExcuses({ list }: { list: AbsenceExcuse[] }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const withdraw = useMutation({
    mutationFn: (id: string) => platformApi.withdrawExcuse(s, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance"] }),
  });
  if (!list.length) return null;
  return (
    <section
      aria-label={t("Your requests")}
      className="rounded-ogc-lg border border-border bg-surface p-4 shadow-sm"
    >
      <h2 className="mb-2 text-base font-semibold">{t("Your requests")}</h2>
      <ul className="divide-y divide-border text-sm">
        {list.map((x) => {
          const st = EXCUSE_STATE[x.state];
          const future = Date.parse(x.sessionAt) > Date.now();
          return (
            <li key={x.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="font-medium">
                  {s.role === "guardian" ? `${x.learnerName} · ` : ""}
                  {formatCenterDateTime(x.sessionAt, locale)}
                </span>
                <span className="block text-xs text-muted">
                  {x.className} · “{x.reason}”
                  {x.decidedNote ? ` · ${t("The center")}: “${x.decidedNote}”` : ""}
                </span>
              </span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.tone}`}>
                {t(st.label)}
              </span>
              {future && (x.state === "pending" || x.state === "accepted") ? (
                <button
                  type="button"
                  className="text-xs font-medium text-muted hover:underline"
                  disabled={withdraw.isPending}
                  onClick={() => withdraw.mutate(x.id)}
                >
                  {t("Withdraw")}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── learners and parents ───────────────────────────────────────────────────────────────────
/** The absences of the last 14 days, shown to the family in the app (AT-1: no push yet). */
export function RecentAbsences({ className = "" }: { className?: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["attendance", "me"],
    queryFn: () => platformApi.myAttendance(s),
  });
  const { active } = useChildren(s);
  const list = (q.data?.learners ?? [])
    .filter((l) => !active || l.id === active)
    .flatMap((l) => l.recentAbsences.map((a) => ({ ...a, name: l.name })));
  if (!list.length) return null;
  return (
    <section
      role="status"
      aria-label={t("Recent absences")}
      className={`rounded-ogc-lg border border-danger bg-danger-weak p-4 text-sm ${className}`}
    >
      <p className="font-semibold text-danger">
        ❗ {t("{n} absences in the last 14 days", { n: list.length })}
      </p>
      <ul className="mt-1 space-y-0.5">
        {list.slice(0, 5).map((a) => (
          <li key={`${a.name}-${a.sessionId}`}>
            {s.role === "guardian" ? <strong>{a.name}</strong> : null}
            {s.role === "guardian" ? " · " : ""}
            {a.className} · {a.title} · {formatCenterDateTime(a.at, locale)}
            {a.excused ? ` · ${t("excused")}` : ""}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">
        {t("Every missed lesson can be made up — see Make-ups.")}
      </p>
    </section>
  );
}

/** K12-2b: the homeroom's daily marks of the last 30 days that were not "present" */
function HomeroomDays({ learner }: { learner?: MyAttendance["learners"][number] }) {
  const t = useT();
  const h = learner?.homeroom;
  if (!h) return null;
  const label = { late: "Late", absent: "Absent", excused: "Excused" } as const;
  return (
    <section
      aria-label={t("Homeroom attendance")}
      className="rounded-ogc-lg border border-border bg-surface p-4 text-sm shadow-sm"
    >
      <h2 className="font-semibold">
        {t("Homeroom attendance")} · {h.name}
      </h2>
      {h.days.length ? (
        <ul className="mt-2 flex flex-wrap gap-2">
          {h.days.map((d) => (
            <li
              key={d.date}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                d.mark === "absent"
                  ? "bg-danger-weak text-danger"
                  : d.mark === "late"
                    ? "bg-amber/15 text-amber"
                    : "bg-brand-weak text-brand"
              }`}
            >
              {new Date(`${d.date}T00:00:00Z`).toLocaleDateString("vi-VN", {
                day: "2-digit",
                month: "2-digit",
                timeZone: "UTC",
              })}{" "}
              · {t(label[d.mark])}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-muted">{t("Present every day of the last 30 days.")}</p>
      )}
    </section>
  );
}

export function MyAttendancePage() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["attendance", "me"],
    queryFn: () => platformApi.myAttendance(s),
  });
  const [child, setChild] = useState("");
  const { active } = useChildren(s); // GU-2: the header's child switcher
  if (q.isLoading) return <Spinner label="Loading attendance" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load attendance." onRetry={() => void q.refetch()} />;
  const learners = q.data.learners;
  const pick = active || child || learners[0]?.id || "";
  return (
    <section className="space-y-5">
      <PageHeader
        title="Attendance"
        subtitle={t(
          s.role === "guardian"
            ? "Your child's sessions, month by month."
            : "Your sessions, month by month.",
        )}
      />
      <RecentAbsences />
      <ClassReports />
      {learners.length > 1 && !active ? (
        <div role="group" aria-label={t("Child")} className="flex flex-wrap gap-2">
          {learners.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={pick === l.id}
              onClick={() => setChild(l.id)}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${
                pick === l.id
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface"
              }`}
            >
              <Avatar session={s} id={l.id} name={l.name} size={24} />
              {l.name}
            </button>
          ))}
        </div>
      ) : null}
      {pick ? <HomeroomDays learner={learners.find((l) => l.id === pick)} /> : null}
      {pick ? (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <AskExcuse
            learnerId={pick}
            upcoming={learners.find((l) => l.id === pick)?.upcoming ?? []}
          />
          <MyExcuses list={q.data.excuses.filter((x) => x.learnerId === pick)} />
        </div>
      ) : null}
      {pick ? (
        <section className="rounded-ogc-lg border border-border bg-surface p-4 shadow-sm">
          <LearnerMonth learnerId={pick} />
        </section>
      ) : (
        <EmptyState title="No learner linked yet" />
      )}
    </section>
  );
}
