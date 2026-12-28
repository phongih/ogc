/*
 * K12-3a (owner 28/12): a class's gradebook — learners × tasks. This year the results are read from
 * ManageBac each night (read only); teachers grade in OGC once the school moves (K12-3b). A cell
 * reads as its programme grades: MYP criterion levels (A–D, 0–8), DP 1–7 with the points, PYP the
 * grade and its points or strand levels. Grades are personal data: the class's teachers and the
 * academic roles see them.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClassGradebook, GradebookCell } from "@ogc/contracts";
import { Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { ApiError, platformApi } from "../client";
import { useSignedIn } from "../App";

const KIND_TONE: Record<string, string> = {
  summative: "bg-brand-weak text-brand",
  formative: "bg-success-weak text-success-ink",
  other: "bg-surface-2 text-muted",
};
const VN = 7 * 3600_000;
const dayOf = (iso: string) => new Date(Date.parse(iso) + VN).toISOString().slice(0, 10);
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function CellView({ c }: { c: GradebookCell | undefined }) {
  const { t } = useI18n();
  if (!c) return <span className="text-muted">·</span>;
  const pts =
    c.points !== null
      ? `${num(c.points)}${c.maxPoints !== null ? `/${num(c.maxPoints)}` : ""}`
      : null;
  let body: React.ReactNode;
  if (c.status === "graded") {
    body = c.levels.length ? (
      <span className="whitespace-nowrap">
        {c.levels.map((l) => (
          <span key={l.code} className="mr-1.5">
            <span className="text-muted">{l.code}:</span>{" "}
            <span className="font-semibold text-success-ink">{num(l.score)}</span>
          </span>
        ))}
      </span>
    ) : (
      <span className="flex flex-col items-center leading-tight">
        {c.mark ? <span className="font-semibold text-success-ink">{c.mark}</span> : null}
        {pts ? <span className="text-xs text-muted">{t("{p} pts", { p: pts })}</span> : null}
      </span>
    );
  } else
    body = (
      <span
        className={
          c.status === "na" || c.status === "incomplete"
            ? "text-danger"
            : c.status === "complete"
              ? "text-success-ink"
              : "text-muted"
        }
      >
        {t(
          c.status === "na"
            ? "N/A"
            : c.status === "exempt"
              ? "No grade needed"
              : c.status === "complete"
                ? "✓ Complete"
                : c.status === "incomplete"
                  ? "Incomplete"
                  : "Handed in",
        )}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1" title={c.comment ?? undefined}>
      {body}
      {c.comment ? (
        <span aria-label={t("Comment")} className="text-xs text-muted">
          💬
        </span>
      ) : null}
    </span>
  );
}

export function ClassGradebookTab({ classId }: { classId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["class-gradebook", classId],
    queryFn: () => platformApi.classGradebook(s, classId),
    retry: false,
  });
  const [term, setTerm] = useState("");
  const [find, setFind] = useState("");
  const v = q.data;
  const cellOf = useMemo(() => {
    const m = new Map<string, GradebookCell>();
    for (const c of v?.cells ?? []) m.set(`${c.taskId}:${c.learnerId}`, c);
    return m;
  }, [v]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 403)
    return (
      <EmptyState title="Only the class's teachers, its coordinator and the subject's Subject Lead see the gradebook." />
    );
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const tr = v.terms.find((x) => x.id === term);
  const tasks: ClassGradebook["tasks"] = v.tasks.filter(
    (x) => !tr || !x.dueAt || (dayOf(x.dueAt) >= tr.from && dayOf(x.dueAt) <= tr.to),
  );
  const learners = v.learners.filter((l) =>
    l.name.toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()),
  );
  const fmtDay = (iso: string) =>
    new Date(iso).toLocaleDateString(locale === "vi" ? "vi-VN" : "en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "Asia/Ho_Chi_Minh",
    });
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 className="font-semibold">{t("Gradebook")}</h2>
            <p className="text-sm text-muted">
              {t(
                "Read from ManageBac each night (read only) this year. Hover a cell to read its comment.",
              )}
              {v.lastGradedAt
                ? ` ${t("Last grade: {d}.", { d: dayOf(v.lastGradedAt) })}`
                : ` ${t("No grade yet.")}`}
            </p>
            {v.criteria.length ? (
              <p className="mt-1 text-xs text-muted">
                {v.criteria.map((c) => `${c.code}: ${c.name}`).join(" · ")}
              </p>
            ) : null}
          </div>
          <input
            className="rounded-ogc border border-border bg-surface px-3 py-1.5 text-sm"
            aria-label={t("Search by name")}
            placeholder={t("Search by name")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </div>
        {v.terms.length ? (
          <div role="tablist" aria-label={t("Term")} className="mt-3 flex flex-wrap gap-2">
            {[{ id: "", label: t("Whole year") }, ...v.terms].map((x) => (
              <button
                key={x.id || "all"}
                role="tab"
                type="button"
                aria-selected={term === x.id}
                onClick={() => setTerm(x.id)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  term === x.id
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border bg-surface text-muted hover:bg-surface-2"
                }`}
              >
                {x.label}
              </button>
            ))}
          </div>
        ) : null}
      </Card>
      {!tasks.length || !learners.length ? (
        <EmptyState title="No task with grades in this term yet." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="sticky left-0 z-10 min-w-48 bg-surface px-3 py-2 text-left font-semibold">
                  {t("Student")}
                </th>
                {tasks.map((x) => (
                  <th
                    key={x.id}
                    className="min-w-36 px-2 py-2 text-center align-bottom font-normal"
                  >
                    <span className="block text-xs text-muted">
                      {x.dueAt ? fmtDay(x.dueAt) : t("No due date")}
                    </span>
                    <span className="block max-w-44 truncate font-medium" title={x.title}>
                      {x.title}
                    </span>
                    <span
                      className={`mt-0.5 inline-block rounded-full px-2 text-xs ${KIND_TONE[x.kind]}`}
                    >
                      {t(
                        x.kind === "summative"
                          ? "Summative"
                          : x.kind === "formative"
                            ? "Formative"
                            : "Other",
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {learners.map((l) => (
                <tr key={l.id} className="border-b border-border last:border-b-0">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-medium"
                  >
                    {l.name}
                  </th>
                  {tasks.map((x) => (
                    <td key={x.id} className="px-2 py-2 text-center">
                      <CellView c={cellOf.get(`${x.id}:${l.id}`)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
