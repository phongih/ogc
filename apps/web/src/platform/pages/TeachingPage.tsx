// Teacher home (real API): sessions waiting for attendance, then my classes.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { formatCenterDateTime } from "../../lib/centerTime";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { useI18n } from "../../i18n";
import { SelfStudyToConfirmView } from "../../features/makeup/SelfStudyToConfirmView";
import { PlatformMakeupApi } from "../makeup";
import { EngineNotificationsView } from "../../features/engine/EngineNotificationsView";
import { PlatformNotificationsApi } from "../engine";
import { MissionReviewCard } from "../missions";
import { SpeakingReviewCard } from "../speaking";

export function TeachingPage() {
  const { t, locale } = useI18n();
  const session = useSignedIn();
  const toMark = useQuery({ queryKey: ["to-mark"], queryFn: () => platformApi.toMark(session) });
  const classes = useQuery({
    queryKey: ["my-classes"],
    queryFn: () => platformApi.myClasses(session),
  });
  if (toMark.isLoading || classes.isLoading) return <Spinner label="Loading" />;
  if (toMark.isError || classes.isError)
    return (
      <ErrorState
        message="Could not load your classes."
        onRetry={() => {
          void toMark.refetch();
          void classes.refetch();
        }}
      />
    );
  return (
    <section>
      <PageHeader title="Teaching" subtitle="Times are center time (Asia/Ho_Chi_Minh)." />
      <div className="mb-4">
        <PlatformNotificationsApi>
          <EngineNotificationsView />
        </PlatformNotificationsApi>
      </div>
      <div className="mb-4">
        <SpeakingReviewCard />
        <MissionReviewCard />
      </div>
      <div className="mb-4">
        <PlatformMakeupApi>
          <SelfStudyToConfirmView />
        </PlatformMakeupApi>
      </div>
      <Card className="mb-4">
        <h2 className="mb-2 font-semibold">{t("To mark")}</h2>
        {toMark.data?.length ? (
          <ul>
            {toMark.data.map((s) => (
              <li key={s.id} className="border-t border-border py-2">
                <Link
                  className="flex flex-wrap items-center justify-between gap-2 rounded-ogc px-2 py-1 hover:bg-surface-2"
                  to={`/sessions/${encodeURIComponent(s.id)}`}
                >
                  <span className="font-medium">{s.title}</span>
                  <span className="text-sm text-muted">{formatCenterDateTime(s.at, locale)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Nothing to mark." />
        )}
      </Card>
      <Card>
        <h2 className="mb-2 font-semibold">{t("My classes")}</h2>
        {classes.data?.length ? (
          <ul>
            {classes.data.map((c) => (
              <li key={c.classId} className="border-t border-border py-2">
                <Link
                  className="flex flex-wrap items-center justify-between gap-2 rounded-ogc px-2 py-1 hover:bg-surface-2"
                  to={`/classes/${encodeURIComponent(c.classId)}`}
                >
                  <span className="font-medium text-brand">{c.className}</span>
                  <span className="text-sm text-muted">
                    {c.centerName} · {t("{n} learners", { n: c.learnerCount })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No classes." />
        )}
      </Card>
    </section>
  );
}
