// One class (real API): who teaches it, sessions to mark, coming up and past, and the attendance
// summary (marked sessions only). Owner 26/12: also for staff, co-teachers and coordinators.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ClassAttendanceTab,
  ClassMembersTab,
  ClassPeriodAttendanceView,
  ClassTasksTab,
  ClassUnitsTab,
} from "./classTabs";
import { ClassGradebookTab } from "./classGradebook";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { formatCenterDateTime } from "../../lib/centerTime";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { useI18n } from "../../i18n";

const STATUS: Record<string, string> = {
  upcoming: "upcoming",
  to_mark: "to mark",
  marked: "marked",
  cancelled: "cancelled",
};
const STATUS_TONE: Record<string, string> = {
  upcoming: "bg-surface-2 text-muted",
  to_mark: "bg-amber-weak text-amber-ink",
  marked: "bg-success-weak text-success-ink",
  cancelled: "bg-danger-weak text-danger",
};

const STEP = 10;
const TABS = [
  { id: "overview", label: "Overview" },
  { id: "units", label: "Units" },
  { id: "tasks", label: "Tasks" },
  { id: "gradebook", label: "Gradebook" },
  { id: "attendance", label: "Attendance" },
  { id: "members", label: "Members" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export function ClassPage() {
  const { t, locale } = useI18n();
  const session = useSignedIn();
  const id = useParams().id ?? "";
  const sessions = useQuery({
    queryKey: ["class-sessions", id],
    queryFn: () => platformApi.classSessions(session, id),
  });
  const summary = useQuery({
    queryKey: ["class-summary", id],
    queryFn: () => platformApi.classSummary(session, id),
  });
  const info = useQuery({
    queryKey: ["class-info", id],
    queryFn: () => platformApi.classInfo(session, id),
  });
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.some((x) => x.id === params.get("tab"))
    ? (params.get("tab") as Tab)
    : "overview";
  // SP-2c: a ManageBac class's period attendance (read only)
  const period = useQuery({
    queryKey: ["class-period-attendance", id],
    queryFn: () => platformApi.classPeriodAttendance(session, id),
    enabled: tab === "attendance",
    retry: false,
  });
  const [ahead, setAhead] = useState(STEP);
  const [back, setBack] = useState(STEP);
  if (sessions.isLoading || summary.isLoading) return <Spinner label="Loading class" />;
  if (sessions.isError || summary.isError)
    return <ErrorState message="This class is not available to you." />;
  const all = sessions.data ?? [];
  // owner 26/12: what needs doing first, then what is next (soonest first), then the past
  const toMark = all.filter((s) => s.status === "to_mark");
  const upcoming = all.filter((s) => s.status === "upcoming").reverse();
  const past = all.filter((s) => s.status === "marked" || s.status === "cancelled");
  const c = info.data;
  const meta = c
    ? [
        c.school
          ? `${c.school.programme} · ${c.school.subject}${c.school.grade ? ` · ${c.school.grade}` : ""} · ${c.school.year}`
          : null,
        c.centerName,
        c.room ? `${t("Room")} ${c.room}` : null,
      ].filter(Boolean)
    : [];
  const row = (s: (typeof all)[number]) => (
    <li key={s.id} className="flex flex-wrap items-center gap-2 border-t border-border py-2">
      {s.status === "to_mark" || s.status === "marked" ? (
        <Link
          className="font-medium text-brand underline"
          to={`/sessions/${encodeURIComponent(s.id)}`}
        >
          {formatCenterDateTime(s.at, locale)}
        </Link>
      ) : (
        <span>{formatCenterDateTime(s.at, locale)}</span>
      )}
      <span className="min-w-0 truncate text-sm text-muted">{s.title}</span>
      <span
        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_TONE[s.status] ?? "bg-surface-2 text-muted"}`}
      >
        {t(STATUS[s.status] ?? s.status)}
      </span>
    </li>
  );
  const more = (shown: number, total: number, onMore: () => void) =>
    total > shown ? (
      <button type="button" className="mt-2 text-sm text-brand underline" onClick={onMore}>
        {t("Show {n} more", { n: Math.min(STEP, total - shown) })} ({shown}/{total})
      </button>
    ) : null;
  return (
    <section className="min-w-0">
      <PageHeader title={c?.name ?? t("Class")} subtitle={meta.join(" · ") || undefined} />
      <div role="tablist" aria-label={t("Class")} className="mb-4 flex flex-wrap gap-2">
        {TABS.filter(
          (x) => (x.id !== "units" && x.id !== "tasks" && x.id !== "gradebook") || !c || c.school,
        ).map((x) => (
          <button
            key={x.id}
            role="tab"
            type="button"
            aria-selected={tab === x.id}
            onClick={() => setParams(x.id === "overview" ? {} : { tab: x.id }, { replace: true })}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${
              tab === x.id
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(x.label)}
            {x.id === "overview" && toMark.length ? ` (${toMark.length})` : ""}
          </button>
        ))}
      </div>
      {tab === "overview" ? (
        <>
          {c ? (
            <Card className="mb-4">
              <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted">{t("Teacher")}</dt>
                  <dd className="font-medium">{c.teacherName ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted">{t("Co-teachers")}</dt>
                  <dd className="font-medium">
                    {c.coTeachers.length ? c.coTeachers.map((x) => x.name).join(", ") : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">{t("Students")}</dt>
                  <dd className="font-medium">{c.learners}</dd>
                </div>
              </dl>
            </Card>
          ) : null}
          {toMark.length ? (
            <Card className="mb-4">
              <h2 className="mb-2 font-semibold">
                {t("To mark")} ({toMark.length})
              </h2>
              <ul>{toMark.map(row)}</ul>
            </Card>
          ) : null}
          <Card className="mb-4">
            <h2 className="mb-2 font-semibold">{t("Coming up")}</h2>
            {upcoming.length ? (
              <>
                <ul>{upcoming.slice(0, ahead).map(row)}</ul>
                {more(ahead, upcoming.length, () => setAhead(ahead + STEP))}
              </>
            ) : (
              <p className="text-sm text-muted">{t("No session coming up.")}</p>
            )}
          </Card>
          {past.length ? (
            <Card className="mb-4">
              <h2 className="mb-2 font-semibold">{t("Past sessions")}</h2>
              <ul>{past.slice(0, back).map(row)}</ul>
              {more(back, past.length, () => setBack(back + STEP))}
            </Card>
          ) : null}
        </>
      ) : tab === "units" ? (
        <ClassUnitsTab classId={id} />
      ) : tab === "tasks" ? (
        <ClassTasksTab classId={id} />
      ) : tab === "gradebook" ? (
        <ClassGradebookTab classId={id} />
      ) : tab === "attendance" ? (
        <>
          {period.data && period.data.daysRead > 0 ? (
            <div className="mb-4">
              <ClassPeriodAttendanceView v={period.data} />
            </div>
          ) : null}
          {period.data &&
          period.data.daysRead > 0 &&
          !(summary.data ?? []).some((r) => r.marked > 0) ? null : (
            <>
              <ClassAttendanceTab classId={id} summary={summary.data ?? []} />
              <div className="mt-4">
                <Card>
                  <h2 className="font-semibold">{t("Attendance summary")}</h2>
                  <p className="mb-2 text-xs text-muted">
                    {t("Attendance summary counts marked sessions only.")}
                  </p>
                  {summary.data?.length ? (
                    <div className="-mx-2 overflow-x-auto">
                      <table className="w-full min-w-[520px] text-sm">
                        <thead>
                          <tr className="text-left text-muted">
                            <th className="px-2 py-1 font-medium">{t("Learner")}</th>
                            <th className="px-2 py-1 font-medium">{t("Present")}</th>
                            <th className="px-2 py-1 font-medium">{t("Late")}</th>
                            <th className="px-2 py-1 font-medium">{t("Absent")}</th>
                            <th className="px-2 py-1 font-medium">{t("Attended")}</th>
                            <th className="px-2 py-1 font-medium">{t("Absent streak")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {summary.data.map((r) => (
                            <tr key={r.learnerId} className="border-t border-border">
                              <td className="px-2 py-2 font-medium">{r.displayName}</td>
                              <td className="px-2 py-2">{r.present}</td>
                              <td className="px-2 py-2">{r.late}</td>
                              <td className="px-2 py-2">{r.absent}</td>
                              <td className="px-2 py-2">
                                {r.attendedPct === null ? "—" : `${r.attendedPct}%`}
                              </td>
                              <td
                                className={`px-2 py-2 ${r.absentStreak >= 2 ? "font-semibold text-danger" : ""}`}
                              >
                                {r.absentStreak}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <EmptyState title="No learners." />
                  )}
                </Card>
              </div>
            </>
          )}
        </>
      ) : (
        <ClassMembersTab info={c} summary={summary.data ?? []} />
      )}
    </section>
  );
}
