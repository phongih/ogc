// K12 class page (owner 26/12, after ManageBac's class page): the Units, Attendance and Members tabs.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AttendanceSummaryRow, ClassInfo, ClassUnit, ClassUnitsView } from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { formatCenterDateTime } from "../../lib/centerTime";
import { useI18n } from "../../i18n";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { LearnerAvatar } from "./StudentsPage";

const DAY = 86_400_000;

/** Where each unit sits in the school year: week numbers counted from the year's first day. */
function placeUnits(v: ClassUnitsView) {
  const start = v.yearStartsOn ? Date.parse(`${v.yearStartsOn}T00:00:00Z`) : null;
  const end = v.yearEndsOn ? Date.parse(`${v.yearEndsOn}T00:00:00Z`) : null;
  const totalWeeks =
    start !== null && end !== null ? Math.max(1, Math.ceil((end - start) / DAY / 7)) : 40;
  let cum = 0;
  const placed = v.units.map((u) => {
    // K12-MB-4: a ManageBac unit starts on its own date; an OGC unit follows the one before
    const own =
      start !== null && u.startsOn
        ? Math.floor((Date.parse(`${u.startsOn}T00:00:00Z`) - start) / DAY / 7)
        : null;
    const from = own !== null && own >= 0 ? own : cum;
    cum = Math.max(cum, from + (u.weeks ?? 0));
    return {
      u,
      fromWeek: from + 1,
      toWeek: from + (u.weeks ?? 0),
      startsAt: start !== null ? start + from * 7 * DAY : null,
      endsAt: start !== null && u.weeks ? start + (from + u.weeks) * 7 * DAY - DAY : null,
    };
  });
  const planned = v.units.reduce((n, u) => n + (u.weeks ?? 0), 0);
  return { placed, totalWeeks, start, planned };
}

const TONES = [
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#9333ea",
  "#dc2626",
  "#0891b2",
  "#4f46e5",
  "#ca8a04",
];

export function ClassUnitsTab({ classId }: { classId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["class-units", classId],
    queryFn: () => platformApi.classUnits(s, classId),
  });
  const [view, setView] = useState<"grid" | "weeks" | "year">("grid");
  const [choosing, setChoosing] = useState(false);
  const [pick, setPick] = useState("");
  const [msg, setMsg] = useState("");
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  if (!v.k12)
    return <EmptyState title="Units are planned for the subject classes of a K-12 school." />;
  const fmt = (ms: number | null) =>
    ms === null
      ? "—"
      : new Date(ms).toLocaleDateString(locale === "vi" ? "vi-VN" : "en-GB", {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        });
  const save = async (ref: string | null) => {
    const r = await platformApi.setClassCourse(s, classId, ref).catch(() => null);
    setMsg(r?.ok ? "" : t("Could not save."));
    if (r?.ok) setChoosing(false);
    await qc.invalidateQueries({ queryKey: ["class-units", classId] });
  };
  const chooser = (
    <div className="flex flex-wrap items-center gap-2">
      <select
        className="min-w-0 max-w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm"
        value={pick || v.course?.ref || ""}
        onChange={(e) => setPick(e.target.value)}
        aria-label={t("Course")}
      >
        <option value="">{t("Choose a course")}</option>
        {v.options.map((o) => (
          <option key={o.ref} value={o.ref}>
            {o.title}
            {o.grade ? ` · ${o.grade}` : ""} · {o.ownerName}
          </option>
        ))}
      </select>
      <Button disabled={!(pick || v.course?.ref)} onClick={() => void save(pick || v.course!.ref)}>
        {t("Save")}
      </Button>
      {v.course ? (
        <Button variant="ghost" onClick={() => void save(null)}>
          {t("Stop following")}
        </Button>
      ) : null}
      {msg ? <span className="text-sm text-danger">{msg}</span> : null}
    </div>
  );
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted">{t("The class follows")}</p>
            {v.course ? (
              <p className="font-semibold">
                {v.course.title}
                <span className="font-normal text-muted"> · {v.course.ownerName}</span>
              </p>
            ) : (
              <p className="text-sm text-muted">
                {t("No course yet: choose the subject's course whose units this class follows.")}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {v.course && v.canOpen ? (
              <Link
                to={`/courses/${encodeURIComponent(v.course.ref)}`}
                className="rounded-full border border-border px-4 py-2 text-sm font-medium hover:bg-surface-2"
              >
                {t("Open the unit plan")}
              </Link>
            ) : null}
            {v.canChoose && v.course && !choosing ? (
              <Button variant="ghost" onClick={() => setChoosing(true)}>
                {t("Change course")}
              </Button>
            ) : null}
          </div>
        </div>
        {v.canChoose && (!v.course || choosing) ? (
          <div className="mt-3">
            {v.options.length ? (
              chooser
            ) : (
              <p className="text-sm text-muted">
                {t(
                  "The subject has no course yet: create one in Courses with this subject and grade.",
                )}
              </p>
            )}
          </div>
        ) : null}
      </Card>
      {v.course ? (
        v.units.length ? (
          <>
            <div role="tablist" aria-label={t("View")} className="flex flex-wrap gap-2">
              {(["grid", "weeks", "year"] as const).map((x) => (
                <button
                  key={x}
                  role="tab"
                  type="button"
                  aria-selected={view === x}
                  onClick={() => setView(x)}
                  className={`rounded-full border px-4 py-1.5 text-sm ${
                    view === x
                      ? "border-brand bg-brand-weak font-semibold"
                      : "border-border bg-surface text-muted hover:bg-surface-2"
                  }`}
                >
                  {t(x === "grid" ? "Grid" : x === "weeks" ? "Weeks" : "Year")}
                </button>
              ))}
            </div>
            <UnitsView v={v} view={view} fmt={fmt} />
          </>
        ) : (
          <EmptyState title="The course has no unit yet." />
        )
      ) : null}
    </div>
  );
}

function UnitsView({
  v,
  view,
  fmt,
}: {
  v: ClassUnitsView;
  view: "grid" | "weeks" | "year";
  fmt: (ms: number | null) => string;
}) {
  const { t } = useI18n();
  const { placed, totalWeeks, start, planned } = placeUnits(v);
  const weeks = (u: ClassUnit) => (u.weeks ? t("{n} weeks", { n: u.weeks }) : t("Weeks not set"));
  if (view === "grid")
    return (
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {placed.map((p, i) => (
          <li key={p.u.id} className="min-w-0">
            <Card className="h-full">
              <div
                className="mb-2 h-1.5 rounded-full"
                style={{ background: TONES[i % TONES.length] }}
              />
              <h3 className="font-semibold">{p.u.title}</h3>
              {p.u.source === "managebac" ? (
                <span className="mt-1 inline-block rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">
                  {t("From ManageBac")}
                </span>
              ) : null}
              <p className="mt-1 text-xs text-muted">
                {p.u.weeks ? `${t("Starts week {n}", { n: p.fromWeek })} · ${fmt(p.startsAt)}` : ""}
                {p.u.weeks ? " · " : ""}
                {weeks(p.u)}
                {p.u.comments ? ` · ${t("{n} comments", { n: p.u.comments })}` : ""}
              </p>
              {p.u.glance.length ? (
                <dl className="mt-3 space-y-1.5 text-sm">
                  {p.u.glance.slice(0, 4).map((g) => (
                    <div key={g.title}>
                      <dt className="text-xs text-muted">{g.title}</dt>
                      <dd className="line-clamp-2">{g.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>
    );
  if (view === "weeks")
    return (
      <Card>
        <ul>
          {placed.map((p, i) => (
            <li
              key={p.u.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-2 first:border-t-0"
            >
              <span
                className="inline-block h-3 w-3 shrink-0 rounded-full"
                style={{ background: TONES[i % TONES.length] }}
              />
              <span className="w-28 shrink-0 text-sm font-medium">
                {p.u.weeks
                  ? p.fromWeek === p.toWeek
                    ? t("Week {n}", { n: p.fromWeek })
                    : t("Weeks {a}–{b}", { a: p.fromWeek, b: p.toWeek })
                  : "—"}
              </span>
              <span className="w-36 shrink-0 text-xs text-muted">
                {p.u.weeks ? `${fmt(p.startsAt)} – ${fmt(p.endsAt)}` : ""}
              </span>
              <span className="min-w-0 flex-1 truncate">{p.u.title}</span>
              <span className="text-xs text-muted">{weeks(p.u)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted">
          {t("{a} of {b} weeks of the school year planned.", { a: planned, b: totalWeeks })}
        </p>
      </Card>
    );
  // year: the units laid along the school year's weeks, with the months under them
  const months: { label: string; at: number }[] = [];
  if (start !== null) {
    const d = new Date(start);
    d.setUTCDate(1);
    for (let i = 0; i < 13; i++) {
      const at = (d.getTime() - start) / DAY / 7 / totalWeeks;
      if (at >= 0 && at < 1)
        months.push({
          label: d.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }),
          at,
        });
      d.setUTCMonth(d.getUTCMonth() + 1);
    }
  }
  return (
    <Card>
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="relative h-24">
            {placed
              .filter((p) => p.u.weeks)
              .map((p, i) => (
                <div
                  key={p.u.id}
                  title={`${p.u.title} · ${t("{n} weeks", { n: p.u.weeks ?? 0 })}`}
                  className="absolute overflow-hidden rounded-ogc px-2 py-1 text-xs font-medium text-white"
                  style={{
                    left: `${((p.fromWeek - 1) / totalWeeks) * 100}%`,
                    width: `${Math.min(1, (p.u.weeks ?? 0) / totalWeeks) * 100}%`,
                    top: i % 2 ? 48 : 0,
                    height: 44,
                    background: TONES[v.units.indexOf(p.u) % TONES.length],
                  }}
                >
                  <span className="line-clamp-2">{p.u.title}</span>
                </div>
              ))}
          </div>
          <div className="relative mt-2 h-5 border-t border-border">
            {months.map((m) => (
              <span
                key={m.at}
                className="absolute top-1 text-xs text-muted"
                style={{ left: `${m.at * 100}%` }}
              >
                {m.label}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">
        {t("{a} of {b} weeks of the school year planned.", { a: planned, b: totalWeeks })}
      </p>
    </Card>
  );
}

const CELL: Record<string, { sym: string; cls: string; label: string }> = {
  present: { sym: "✓", cls: "bg-success-weak text-success-ink", label: "Present" },
  late: { sym: "L", cls: "bg-amber-weak text-amber-ink", label: "Late" },
  absent: { sym: "✕", cls: "bg-danger-weak text-danger", label: "Absent" },
  excused: { sym: "E", cls: "bg-surface-2 text-muted", label: "Excused" },
};

export function ClassAttendanceTab({
  classId,
  summary,
}: {
  classId: string;
  summary: AttendanceSummaryRow[];
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["class-attendance-grid", classId],
    queryFn: () => platformApi.classAttendanceGrid(s, classId),
  });
  const pct = new Map(summary.map((r) => [r.learnerId, r]));
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const g = q.data;
  if (!g.rows.length) return <EmptyState title="No learners." />;
  return (
    <Card>
      <h2 className="font-semibold">{t("Latest sessions")}</h2>
      <p className="mb-3 text-xs text-muted">
        {t("The last {n} sessions held; tap a date to mark or correct it.", {
          n: g.sessions.length,
        })}
      </p>
      {g.sessions.length ? (
        <div className="-mx-2 overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr className="text-left text-muted">
                <th className="sticky left-0 z-10 bg-surface px-2 py-1 font-medium">
                  {t("Learner")}
                </th>
                {g.sessions.map((x) => (
                  <th key={x.id} className="px-1 py-1 text-center text-xs font-medium">
                    <Link
                      to={`/sessions/${encodeURIComponent(x.id)}`}
                      className={`underline ${x.status === "to_mark" ? "text-amber-ink" : "text-brand"}`}
                      title={formatCenterDateTime(x.at, locale)}
                    >
                      {new Date(x.at).toLocaleDateString(locale === "vi" ? "vi-VN" : "en-GB", {
                        day: "2-digit",
                        month: "2-digit",
                      })}
                    </Link>
                  </th>
                ))}
                <th className="px-2 py-1 text-right font-medium">{t("Attended")}</th>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r) => {
                const sum = pct.get(r.learnerId);
                return (
                  <tr key={r.learnerId} className="border-t border-border">
                    <td className="sticky left-0 z-10 max-w-[12rem] truncate bg-surface px-2 py-1.5 font-medium">
                      {r.displayName}
                    </td>
                    {r.marks.map((m, i) => (
                      <td key={g.sessions[i]!.id} className="px-1 py-1 text-center">
                        {m ? (
                          <span
                            title={t(CELL[m]!.label)}
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-semibold ${CELL[m]!.cls}`}
                          >
                            {CELL[m]!.sym}
                          </span>
                        ) : (
                          <span className="text-muted">·</span>
                        )}
                      </td>
                    ))}
                    <td
                      className={`px-2 py-1.5 text-right ${sum && sum.attendedPct !== null && sum.attendedPct < 80 ? "font-semibold text-danger" : ""}`}
                    >
                      {sum?.attendedPct === null || !sum ? "—" : `${sum.attendedPct}%`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted">{t("No session held yet.")}</p>
      )}
      <p className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
        {Object.values(CELL).map((c) => (
          <span key={c.label} className="inline-flex items-center gap-1">
            <span
              className={`inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold ${c.cls}`}
            >
              {c.sym}
            </span>
            {t(c.label)}
          </span>
        ))}
      </p>
    </Card>
  );
}

export function ClassMembersTab({
  info,
  summary,
}: {
  info: ClassInfo | undefined;
  summary: AttendanceSummaryRow[];
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  return (
    <div className="space-y-4">
      {info ? (
        <Card>
          <h2 className="mb-2 font-semibold">{t("Teachers")}</h2>
          <ul className="space-y-1 text-sm">
            <li>
              <span className="font-medium">{info.teacherName ?? "—"}</span>{" "}
              <span className="text-muted">· {t("Teacher")}</span>
            </li>
            {info.coTeachers.map((c) => (
              <li key={c.name}>
                <span className="font-medium">{c.name}</span>{" "}
                <span className="text-muted">
                  ·{" "}
                  {t(
                    c.role === "co_teacher"
                      ? "Co-teacher"
                      : c.role === "observer"
                        ? "Observer"
                        : "Student teacher",
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card>
        <h2 className="mb-3 font-semibold">
          {t("Students")} ({summary.length})
        </h2>
        {summary.length ? (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {summary.map((r) => (
              <li
                key={r.learnerId}
                className="flex min-w-0 items-center gap-3 rounded-ogc border border-border p-2"
              >
                <LearnerAvatar id={r.learnerId} name={r.displayName} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.displayName}</p>
                  <p className="text-xs text-muted">
                    {r.attendedPct === null
                      ? t("nothing marked yet")
                      : `${t("Attended")} ${r.attendedPct}%`}
                  </p>
                </div>
                {s.role === "staff" || s.role === "teacher" ? (
                  <Link
                    to={`/letters?learner=${encodeURIComponent(r.learnerId)}`}
                    className="shrink-0 text-xs text-brand underline"
                  >
                    {t("Letter")}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No learners." />
        )}
      </Card>
    </div>
  );
}

const KIND_TONE: Record<string, string> = {
  summative: "bg-danger-weak text-danger",
  formative: "bg-brand-weak text-brand",
  other: "bg-surface-2 text-muted",
};

/** K12-MB-4: the class's coursework from ManageBac (read only), upcoming first, then past. */
export function ClassTasksTab({ classId }: { classId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["class-tasks", classId],
    queryFn: () => platformApi.classTasks(s, classId),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [kind, setKind] = useState<"all" | "formative" | "summative">("all");
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const all = q.data.filter((x) => kind === "all" || x.kind === kind);
  if (!q.data.length)
    return <EmptyState title="No task yet. Tasks come from ManageBac with the sync." />;
  const now = Date.now();
  const upcoming = all.filter((x) => x.dueAt && Date.parse(x.dueAt) >= now - DAY);
  const past = all.filter((x) => x.dueAt && Date.parse(x.dueAt) < now - DAY).reverse();
  const undated = all.filter((x) => !x.dueAt);
  const list = (title: string, items: typeof all) =>
    items.length ? (
      <Card>
        <h2 className="mb-2 font-semibold">
          {t(title)} ({items.length})
        </h2>
        <ul>
          {items.map((x) => (
            <li key={x.id} className="border-t border-border py-2 first:border-t-0">
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-2 text-left"
                aria-expanded={open === x.id}
                onClick={() => setOpen(open === x.id ? null : x.id)}
              >
                <span className="min-w-0 flex-1 font-medium">{x.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs ${KIND_TONE[x.kind]}`}>
                  {t(
                    x.kind === "summative"
                      ? "Summative"
                      : x.kind === "formative"
                        ? "Formative"
                        : "Other",
                  )}
                </span>
                {x.category ? <span className="text-xs text-muted">{x.category}</span> : null}
                <span className="text-xs text-muted">
                  {x.dueAt ? formatCenterDateTime(x.dueAt, locale) : t("No due date")}
                </span>
              </button>
              {open === x.id ? (
                <p className="mt-2 whitespace-pre-line text-sm text-muted">
                  {x.notes || t("No description.")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    ) : null;
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("Tasks")} className="flex flex-wrap gap-2">
        {(["all", "formative", "summative"] as const).map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={kind === k}
            onClick={() => setKind(k)}
            className={`rounded-full border px-4 py-1.5 text-sm ${
              kind === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(k === "all" ? "All" : k === "formative" ? "Formative" : "Summative")}
          </button>
        ))}
      </div>
      {list("Upcoming", upcoming)}
      {list("Past", past)}
      {list("No due date", undated)}
      <p className="text-xs text-muted">
        {t("Tasks come from ManageBac (published ones); grades come with the gradebook.")}
      </p>
    </div>
  );
}
