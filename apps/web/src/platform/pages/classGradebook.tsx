/*
 * K12-3a (owner 28/12): a class's gradebook — learners × tasks. This year the results are read from
 * ManageBac each night (read only); teachers grade in OGC once the school moves (K12-3b). A cell
 * reads as its programme grades: MYP criterion levels (A–D, 0–8), DP 1–7 with the points, PYP the
 * grade and its points or strand levels. Grades are personal data: the class's teachers and the
 * academic roles see them.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  gradeFor,
  levelLabel,
  SCALE_RANGE,
  type ClassGradebook,
  type CriterionScale,
  type GradeBoundary,
  type GradebookCell,
  type ResultInput,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { ApiError, platformApi } from "../client";
import { useSignedIn } from "../App";
import { ClassTermGradesView } from "./classTermGrades";
import { ClassAtlView } from "./classAtl";
import { ClassGdptTab, useGdptMarks } from "./classGdpt";

const KIND_TONE: Record<string, string> = {
  summative: "bg-brand-weak text-brand",
  formative: "bg-success-weak text-success-ink",
  other: "bg-surface-2 text-muted",
};
const VN = 7 * 3600_000;
const dayOf = (iso: string) => new Date(Date.parse(iso) + VN).toISOString().slice(0, 10);
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function CellView({
  c,
  scales,
}: {
  c: GradebookCell | undefined;
  scales?: Map<string, CriterionScale>;
}) {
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
            <span className="font-semibold text-success-ink">
              {scales?.get(l.code) === "pyp_5"
                ? levelLabel("pyp_5", l.score).slice(0, 3)
                : levelLabel(scales?.get(l.code), l.score)}
            </span>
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

function TasksGradebook({ classId }: { classId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["class-gradebook", classId],
    queryFn: () => platformApi.classGradebook(s, classId),
    retry: false,
  });
  const [term, setTerm] = useState("");
  const [find, setFind] = useState("");
  const [grading, setGrading] = useState<string | null>(null);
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
      {grading && v.tasks.some((x) => x.id === grading) ? (
        <GradePanel
          v={v}
          task={v.tasks.find((x) => x.id === grading)!}
          cellOf={cellOf}
          onClose={() => setGrading(null)}
        />
      ) : null}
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
                    {x.source === "ogc" && v.canGrade ? (
                      <span className="mt-0.5 flex items-center justify-center gap-1 text-xs">
                        <button
                          type="button"
                          className="font-semibold text-brand hover:underline"
                          onClick={() => setGrading(x.id)}
                        >
                          {t("Grade this task")}
                        </button>
                        <span className={x.publishedAt ? "text-success-ink" : "text-muted"}>
                          {x.publishedAt ? t("published") : t("not published")}
                        </span>
                      </span>
                    ) : null}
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
                      <CellView
                        c={cellOf.get(`${x.id}:${l.id}`)}
                        scales={new Map((x.criteria ?? []).map((c) => [c.code, c.scale]))}
                      />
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

type Task = ClassGradebook["tasks"][number];
type Row = {
  status: ResultInput["status"];
  levels: Record<string, string>;
  points: string;
  mark: string;
  comment: string;
};
const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";

/**
 * K12-3b: grade one OGC task for the class — levels on its criteria, or points (its boundaries
 * give the grade), or a grade; a comment; then publish it to the learners and their families.
 */
function GradePanel({
  v,
  task,
  cellOf,
  onClose,
}: {
  v: ClassGradebook;
  task: Task;
  cellOf: Map<string, GradebookCell>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const crit = task.criteria ?? [];
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      v.learners.map((l) => {
        const c = cellOf.get(`${task.id}:${l.id}`);
        return [
          l.id,
          {
            status: c && c.status !== "submitted" ? c.status : "graded",
            levels: Object.fromEntries((c?.levels ?? []).map((x) => [x.code, String(x.score)])),
            points: c?.points != null ? String(c.points) : "",
            mark: c?.mark ?? "",
            comment: c?.comment ?? "",
          } satisfies Row,
        ];
      }),
    ),
  );
  const [maxPoints, setMaxPoints] = useState(task.maxPoints != null ? String(task.maxPoints) : "");
  const [bounds, setBounds] = useState<GradeBoundary[]>(task.boundaries ?? []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["class-gradebook", v.classId] });
  const run = async (f: () => Promise<{ ok: boolean; reason?: string }>, done: string) => {
    setBusy(true);
    setNote("");
    try {
      const r = await f();
      setNote(r.ok ? t(done) : t(r.reason ?? "Could not save."));
      if (r.ok) await refresh();
    } finally {
      setBusy(false);
    }
  };
  const max = task.maxPoints ?? null;
  const set = (id: string, p: Partial<Row>) =>
    setRows((x) => ({ ...x, [id]: { ...x[id]!, ...p } }));
  const inputs = (): ResultInput[] =>
    v.learners
      .map((l) => ({ l, r: rows[l.id]! }))
      .filter(({ r }) =>
        r.status !== "graded"
          ? true
          : Object.values(r.levels).some((x) => x !== "") ||
            r.points !== "" ||
            r.mark.trim() !== "",
      )
      .map(({ l, r }) => ({
        learnerId: l.id,
        status: r.status,
        ...(r.status === "graded"
          ? {
              levels: Object.entries(r.levels)
                .filter(([, x]) => x !== "")
                .map(([code, x]) => ({ code, score: Number(x) })),
              points: r.points === "" ? null : Number(r.points),
              mark: r.mark.trim() || null,
            }
          : {}),
        comment: r.comment.trim() || null,
      }));
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{t("Grade: {title}", { title: task.title })}</h3>
          <p className="text-xs text-muted">
            {crit.length
              ? t("Levels on the task's criteria.")
              : max !== null
                ? t("Points out of {max}; the boundaries give the grade.", { max })
                : t("A grade (1–7, a letter…) or complete / incomplete.")}{" "}
            {task.publishedAt
              ? t("Published: learners and families see these results.")
              : t("Not published: only teachers see these results.")}
          </p>
        </div>
        <Button variant="ghost" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
      {!crit.length ? (
        <details className="mt-2 rounded-ogc bg-surface-2 p-2 text-sm">
          <summary className="cursor-pointer font-medium">{t("Points and boundaries")}</summary>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-xs">
              {t("Out of")}
              <input
                className={`${INPUT} ml-1 w-20`}
                type="number"
                min={1}
                value={maxPoints}
                onChange={(e) => setMaxPoints(e.target.value)}
              />
            </label>
            {bounds.map((b, i) => (
              <span key={i} className="flex items-center gap-1 text-xs">
                <input
                  className={`${INPUT} w-12`}
                  aria-label={t("Grade (mark)")}
                  value={b.grade}
                  onChange={(e) =>
                    setBounds(bounds.map((x, j) => (j === i ? { ...x, grade: e.target.value } : x)))
                  }
                />
                ≥
                <input
                  className={`${INPUT} w-16`}
                  type="number"
                  min={0}
                  aria-label={t("Lowest points")}
                  value={b.min}
                  onChange={(e) =>
                    setBounds(
                      bounds.map((x, j) => (j === i ? { ...x, min: Number(e.target.value) } : x)),
                    )
                  }
                />
              </span>
            ))}
            <Button
              variant="ghost"
              onClick={() =>
                setBounds(
                  bounds.length
                    ? [...bounds, { grade: "", min: 0 }]
                    : ["7", "6", "5", "4", "3", "2", "1"].map((g) => ({ grade: g, min: 0 })),
                )
              }
            >
              {bounds.length ? t("+ Boundary") : t("Add DP boundaries 1–7")}
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void run(
                  () =>
                    platformApi.classTaskWrite(s, v.classId, `/${task.id}`, {
                      maxPoints: maxPoints ? Number(maxPoints) : null,
                      boundaries: bounds.filter((b) => b.grade.trim()).length
                        ? bounds.filter((b) => b.grade.trim())
                        : null,
                    }),
                  "Saved",
                )
              }
            >
              {t("Save the task")}
            </Button>
          </div>
        </details>
      ) : null}
      <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-sm">
          <tbody>
            {v.learners.map((l) => {
              const r = rows[l.id]!;
              const auto = gradeFor(r.points === "" ? null : Number(r.points), task.boundaries);
              return (
                <tr key={l.id} className="border-t border-border">
                  <th scope="row" className="py-1.5 pr-2 text-left font-medium">
                    {l.name}
                  </th>
                  <td className="py-1.5 pr-2">
                    <select
                      className={INPUT}
                      aria-label={t("Status for {name}", { name: l.name })}
                      value={r.status}
                      onChange={(e) => set(l.id, { status: e.target.value as Row["status"] })}
                    >
                      <option value="graded">{t("Graded")}</option>
                      <option value="na">{t("N/A")}</option>
                      <option value="exempt">{t("No grade needed")}</option>
                      <option value="complete">{t("✓ Complete")}</option>
                      <option value="incomplete">{t("Incomplete")}</option>
                    </select>
                  </td>
                  <td className="py-1.5 pr-2">
                    {r.status === "graded" ? (
                      <span className="flex flex-wrap items-center gap-1">
                        {crit.map((c) => {
                          const rg = SCALE_RANGE[c.scale];
                          return (
                            <label
                              key={c.code}
                              className="flex items-center gap-0.5 text-xs"
                              title={c.name}
                            >
                              {c.code}
                              <select
                                className={INPUT}
                                aria-label={t("{code} for {name}", { code: c.code, name: l.name })}
                                value={r.levels[c.code] ?? ""}
                                onChange={(e) =>
                                  set(l.id, { levels: { ...r.levels, [c.code]: e.target.value } })
                                }
                              >
                                <option value="">—</option>
                                {Array.from(
                                  { length: rg.max - rg.min + 1 },
                                  (_, i) => rg.min + i,
                                ).map((n) => (
                                  <option key={n} value={n}>
                                    {levelLabel(c.scale, n)}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        })}
                        {!crit.length && max !== null ? (
                          <span className="flex items-center gap-1 text-xs">
                            <input
                              className={`${INPUT} w-16`}
                              type="number"
                              min={0}
                              max={max}
                              aria-label={t("Points for {name}", { name: l.name })}
                              value={r.points}
                              onChange={(e) => set(l.id, { points: e.target.value })}
                            />
                            /{max}
                            {auto ? (
                              <span className="font-semibold text-success-ink">→ {auto}</span>
                            ) : null}
                          </span>
                        ) : null}
                        {!crit.length && !task.boundaries?.length ? (
                          <input
                            className={`${INPUT} w-16`}
                            aria-label={t("Grade for {name}", { name: l.name })}
                            placeholder={t("Grade (mark)")}
                            maxLength={20}
                            value={r.mark}
                            onChange={(e) => set(l.id, { mark: e.target.value })}
                          />
                        ) : null}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-1.5">
                    <input
                      className={`${INPUT} w-full min-w-48`}
                      aria-label={t("Comment for {name}", { name: l.name })}
                      placeholder={t("Comment")}
                      maxLength={8000}
                      value={r.comment}
                      onChange={(e) => set(l.id, { comment: e.target.value })}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          disabled={busy || !inputs().length}
          onClick={() =>
            void run(() => platformApi.gradeTask(s, v.classId, task.id, inputs()), "Grades saved")
          }
        >
          {t("Save grades")}
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() =>
            void run(
              () =>
                platformApi.classTaskWrite(s, v.classId, `/${task.id}/publish`, {
                  publish: !task.publishedAt,
                }),
              task.publishedAt ? "Unpublished" : "Published",
            )
          }
        >
          {task.publishedAt ? t("Unpublish") : t("Publish to learners and families")}
        </Button>
        {note ? (
          <span role="status" className="text-sm text-muted">
            {note}
          </span>
        ) : null}
      </div>
    </Card>
  );
}

/**
 * K12-3c: the gradebook's views — task results, and the term grades the teacher sets (with ATL).
 * HB-1: a GDPT THCS / THPT class has its GDPT gradebook in place of term grades and ATL.
 */
export function ClassGradebookTab({ classId }: { classId: string }) {
  const { t } = useI18n();
  const gdpt = useGdptMarks(classId).data?.gdpt === true;
  const [view, setView] = useState<"tasks" | "term" | "atl" | "gdpt">("tasks");
  const views = gdpt ? (["tasks", "gdpt"] as const) : (["tasks", "term", "atl"] as const);
  const label = { tasks: "Tasks", term: "Term grades", atl: "ATL", gdpt: "GDPT gradebook" };
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("Gradebook")} className="flex gap-2">
        {views.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={view === k}
            onClick={() => setView(k)}
            className={`rounded-full border px-4 py-1.5 text-sm ${
              view === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(label[k])}
          </button>
        ))}
      </div>
      {view === "tasks" ? (
        <TasksGradebook classId={classId} />
      ) : view === "gdpt" ? (
        <ClassGdptTab classId={classId} />
      ) : view === "term" ? (
        <ClassTermGradesView classId={classId} />
      ) : (
        <ClassAtlView classId={classId} />
      )}
    </div>
  );
}
