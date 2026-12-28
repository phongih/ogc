/*
 * K12-3b (owner 28/12): a learner's results, and a guardian's children's — only the tasks their
 * teacher has published. Criterion levels by name (PYP's five levels, MYP's 0–8), the grade with
 * its points, the teacher's comment.
 */
import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { formatCenterDate } from "../../lib/centerTime";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { useChildren } from "../children";

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function MyResultsPage() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({ queryKey: ["my-results"], queryFn: () => platformApi.myResults(s) });
  const { active } = useChildren(s); // the header's child switcher
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const learners = q.data.learners.filter((l) => !active || l.id === active);
  return (
    <section className="space-y-5">
      <PageHeader
        title="Results"
        subtitle="The results of tasks your teachers have published, with their comments."
      />
      {learners.map((l) => (
        <div key={l.id} className="space-y-3">
          {q.data.learners.length > 1 ? <h2 className="font-semibold">{l.name}</h2> : null}
          {!l.results.length ? (
            <EmptyState title="No published result yet." />
          ) : (
            l.results.map((r) => (
              <Card key={r.taskId}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{r.title}</h3>
                    <p className="text-xs text-muted">
                      {r.subject} · {r.className}
                      {r.dueAt ? ` · ${formatCenterDate(r.dueAt, locale)}` : ""}
                    </p>
                  </div>
                  <span className="rounded-full bg-brand-weak px-2 py-0.5 text-xs text-brand">
                    {t(
                      r.kind === "summative"
                        ? "Summative"
                        : r.kind === "formative"
                          ? "Formative"
                          : "Other",
                    )}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-sm">
                  {r.status !== "graded" ? (
                    <span className="text-muted">
                      {t(
                        r.status === "na"
                          ? "N/A"
                          : r.status === "exempt"
                            ? "No grade needed"
                            : r.status === "complete"
                              ? "✓ Complete"
                              : r.status === "incomplete"
                                ? "Incomplete"
                                : "Handed in",
                      )}
                    </span>
                  ) : null}
                  {r.levels.map((x) => (
                    <span key={x.code} className="rounded-ogc bg-surface-2 px-2 py-1">
                      <span className="text-muted">
                        {x.code} · {x.name}:
                      </span>{" "}
                      <span className="font-semibold">{x.label}</span>
                    </span>
                  ))}
                  {r.mark ? (
                    <span className="rounded-ogc bg-success-weak px-2 py-1 font-semibold text-success-ink">
                      {r.mark}
                    </span>
                  ) : null}
                  {r.points !== null ? (
                    <span className="rounded-ogc bg-surface-2 px-2 py-1">
                      {t("{p} pts", {
                        p: `${num(r.points)}${r.maxPoints !== null ? `/${num(r.maxPoints)}` : ""}`,
                      })}
                    </span>
                  ) : null}
                </div>
                {r.comment ? <p className="mt-2 whitespace-pre-line text-sm">{r.comment}</p> : null}
              </Card>
            ))
          )}
        </div>
      ))}
    </section>
  );
}
