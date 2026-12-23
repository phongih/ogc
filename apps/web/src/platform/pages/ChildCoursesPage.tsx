// C-4 (owner 21/12): a guardian sees each linked child's courses — progress, due dates and the
// reminder from 3 days before a due date. Read-only.
import { useQuery } from "@tanstack/react-query";
import { Card, Chip, EmptyState, ErrorState, PageHeader, ProgressBar, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { DueChip, DueReminder } from "../../features/learner/due";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { useChildren } from "../children";

export function ChildCoursesPage() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["child-courses", s.principalId],
    queryFn: () => platformApi.childCourses(s),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError)
    return <ErrorState message="Could not load the courses." onRetry={() => q.refetch()} />;
  const { active } = useChildren(s); // GU-2
  const kids = (q.data ?? []).filter((k) => !active || k.learnerId === active);
  return (
    <section className="space-y-5">
      <PageHeader
        title="My child's courses"
        subtitle="Progress and due dates, as your child sees them."
      />
      {kids.length === 0 ? <EmptyState title="No child is linked to your account yet." /> : null}
      {kids.map((k) => (
        <div key={k.learnerId} className="space-y-3">
          {kids.length > 1 ? <h2 className="text-lg font-semibold">{k.name}</h2> : null}
          <DueReminder courses={k.courses} who={k.name} />
          {k.courses.length === 0 ? (
            <p className="text-sm text-muted">{t("{name} has no course yet.", { name: k.name })}</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {k.courses.map((c) => (
                <Card key={c.ref}>
                  <p className="font-semibold">{c.title}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {c.className ? (
                      <Chip icon="users">{c.className}</Chip>
                    ) : (
                      <Chip tone="info">{t("Given directly")}</Chip>
                    )}
                    <DueChip c={c} />
                  </div>
                  <div className="my-3">
                    <ProgressBar pct={c.pct} label={t("{title} progress", { title: c.title })} />
                  </div>
                  <p className="text-sm text-muted">
                    {t("{n} of {total} lessons done", {
                      n: c.completedLessons,
                      total: c.lessons.length,
                    })}
                  </p>
                </Card>
              ))}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
