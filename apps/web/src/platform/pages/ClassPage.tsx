// One class for its teacher (real API): sessions and the attendance summary (marked sessions only).
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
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
  if (sessions.isLoading || summary.isLoading) return <Spinner label="Loading class" />;
  if (sessions.isError || summary.isError)
    return <ErrorState message="This class is not available to you." />;
  return (
    <section>
      <PageHeader title="Class" subtitle="Attendance summary counts marked sessions only." />
      <Card className="mb-4">
        <h2 className="mb-2 font-semibold">{t("Sessions")}</h2>
        <ul>
          {(sessions.data ?? []).map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-2 border-t border-border py-2"
            >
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
              <span className="text-sm text-muted">{s.title}</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_TONE[s.status] ?? "bg-surface-2 text-muted"}`}
              >
                {t(STATUS[s.status] ?? s.status)}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <h2 className="mb-2 font-semibold">{t("Attendance summary")}</h2>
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
    </section>
  );
}
