/*
 * SP-3: Student Profile › Assignments — the learner's tasks this school year, from ManageBac (and
 * OGC's own tasks), after EduOS's tab (code only). Tiles, a bar per class, the task list with
 * filters. "Past due" only when the task takes an online hand-in; paper or in-class work is "no
 * online hand-in". The family sees the states; ManageBac's marks stay in ManageBac.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AssignmentState, StudentAssignments } from "@ogc/contracts";
import { Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

type Filter = "all" | "to_do" | "handed_in" | "graded" | "past_due" | "no_handin";
const STATE: Record<AssignmentState, [string, string]> = {
  graded: ["Graded", "bg-success-weak text-success-ink"],
  handed_in: ["Handed in", "bg-[#efe9fb] text-[#5b3fa8]"],
  past_due: ["Past due", "bg-danger-weak text-danger"],
  no_handin: ["No online hand-in", "bg-surface-2 text-muted"],
  to_do: ["To do", "bg-brand-weak text-brand-ink"],
  exempt: ["Not required", "bg-surface-2 text-muted"],
};
const BAR: [keyof StudentAssignments["classes"][number], string][] = [
  ["graded", "#1f9d6b"],
  ["handedIn", "#7c5cd6"],
  ["pastDue", "#e5484d"],
  ["noHandin", "#c4c9d4"],
  ["toDo", "#8fb8f0"],
];
const MONTH = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const PAGE = 30;

export function StudentAssignmentsTab({ learnerId, side }: { learnerId: string; side: string }) {
  const t = useT();
  const s = useSignedIn();
  const [filter, setFilter] = useState<Filter>("all");
  const [cls, setCls] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const q = useQuery({
    queryKey: ["student-assignments", learnerId],
    queryFn: () => platformApi.studentAssignments(s, learnerId),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const a = q.data;
  if (!a.tasks.length)
    return <EmptyState title={t("No tasks in this student's classes this year yet.")} />;
  const tl = a.tiles;
  const avg = (x: { value: number; scale: "level" | "grade" } | null) =>
    x ? `${x.value.toFixed(1)}${x.scale === "level" ? " / 8" : " / 7"}` : "—";
  const list = a.tasks.filter(
    (x) => (filter === "all" || x.state === filter) && (!cls || x.classId === cls),
  );
  const tiles: [string, string, string, string][] = [
    [
      t("To do"),
      String(tl.toDo),
      tl.dueThisWeek ? t("{n} due this week", { n: tl.dueThisWeek }) : t("nothing due this week"),
      "text-brand-ink",
    ],
    [t("Handed in"), String(tl.handedIn), t("waiting for a grade"), "text-[#5b3fa8]"],
    [
      t("Graded"),
      String(tl.graded),
      tl.average
        ? t(tl.average.scale === "level" ? "average level {v}" : "average grade {v}", {
            v: avg(tl.average),
          })
        : "",
      "text-success-ink",
    ],
    [
      t("Past due"),
      String(tl.pastDue),
      t("+{n} with no online hand-in", { n: tl.noHandin }),
      tl.pastDue ? "text-danger" : "",
    ],
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([k, v, h, c]) => (
          <Card key={k}>
            <p className="text-xs uppercase tracking-wide text-muted">{k}</p>
            <p className={`mt-1 text-3xl font-semibold ${c}`}>{v}</p>
            {h ? <p className="text-xs text-muted">{h}</p> : null}
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">{t("By class")}</h3>
          <p className="text-xs text-muted">
            {t("{n} classes · tap one to filter", { n: a.classes.length })}
          </p>
        </div>
        <ul className="mt-3 divide-y divide-border">
          {a.classes.map((c) => (
            <li key={c.classId}>
              <button
                type="button"
                aria-pressed={cls === c.classId}
                onClick={() => {
                  setCls(cls === c.classId ? null : c.classId);
                  setShown(PAGE);
                }}
                className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-ogc px-2 py-2 text-left hover:bg-surface-2 sm:grid-cols-[minmax(0,14rem)_1fr_6rem_7rem] ${
                  cls === c.classId ? "bg-brand-weak" : ""
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{c.subject}</span>
                  <span className="block truncate text-xs text-muted">{c.name}</span>
                </span>
                <span
                  className="hidden h-2 w-full gap-0.5 overflow-hidden rounded-full bg-surface-2 sm:flex"
                  title={`${t("Graded")} ${c.graded} · ${t("Handed in")} ${c.handedIn} · ${t("Past due")} ${c.pastDue} · ${t("No online hand-in")} ${c.noHandin} · ${t("To do")} ${c.toDo}`}
                >
                  {BAR.map(([k, col]) => {
                    const n = c[k] as number;
                    return n ? (
                      <span
                        key={k}
                        className="h-full first:rounded-l-full last:rounded-r-full"
                        style={{ width: `${(n / c.tasks) * 100}%`, background: col }}
                      />
                    ) : null;
                  })}
                </span>
                <span
                  className={`hidden text-right text-xs sm:block ${c.pastDue ? "text-danger" : "text-muted"}`}
                >
                  {c.pastDue ? t("{n} past due", { n: c.pastDue }) : t("{n} tasks", { n: c.tasks })}
                </span>
                <span className="text-right">
                  <span className="block text-sm font-semibold">{avg(c.average)}</span>
                  {c.criteria.length ? (
                    <span className="block text-[11px] text-muted">
                      {c.criteria.map((x) => `${x.code} ${x.mean}`).join(" · ")}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
          {(
            [
              ["Graded", "#1f9d6b"],
              ["Handed in", "#7c5cd6"],
              ["Past due", "#e5484d"],
              ["No online hand-in", "#c4c9d4"],
              ["To do", "#8fb8f0"],
            ] as const
          ).map(([k, col]) => (
            <span key={k} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ background: col }} />
              {t(k)}
            </span>
          ))}
          <span className="ml-auto">
            {t("MYP: mean criterion level (1–8) · DP: mean grade (1–7)")}
          </span>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-2 font-semibold">{t("Tasks")}</h3>
          {(
            [
              ["all", "All"],
              ["to_do", "To do"],
              ["handed_in", "Handed in"],
              ["graded", "Graded"],
              ["past_due", "Past due"],
              ["no_handin", "No online hand-in"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => {
                setFilter(k);
                setShown(PAGE);
              }}
              className={`rounded-full border px-3 py-1 text-xs ${
                filter === k
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {t(label)}
            </button>
          ))}
          <span className="ml-auto text-xs text-muted">{t("{n} tasks", { n: list.length })}</span>
        </div>
        <ul className="mt-3 space-y-2">
          {list.slice(0, shown).map((x) => {
            const [label, chip] = STATE[x.state];
            const mark = x.levels.length
              ? x.levels.map((l) => `${l.code} ${l.score}`).join(" · ")
              : x.mark
                ? x.mark
                : x.points !== null
                  ? `${x.points}${x.maxPoints ? ` / ${x.maxPoints}` : ""}`
                  : null;
            return (
              <li
                key={x.id}
                className="flex items-center gap-3 rounded-ogc border border-border px-3 py-2"
              >
                <span
                  className={`flex w-12 shrink-0 flex-col items-center rounded-ogc py-1 ${
                    x.state === "graded" ? "bg-success-weak" : "bg-surface-2"
                  }`}
                >
                  {x.dueAt ? (
                    <>
                      <span className="text-[10px] font-semibold text-muted">
                        {MONTH[Number(x.dueAt.slice(5, 7)) - 1]}
                      </span>
                      <span className="text-lg leading-none">{Number(x.dueAt.slice(8, 10))}</span>
                    </>
                  ) : (
                    <span className="text-xs text-muted">—</span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{x.title}</span>
                  <span className="block truncate text-xs text-muted">
                    {x.subject} ·{" "}
                    {t(
                      x.kind === "summative"
                        ? "summative"
                        : x.kind === "formative"
                          ? "formative"
                          : "task",
                    )}
                    {x.dueAt
                      ? ` · ${t("due {d}", { d: `${x.dueAt.slice(8, 10)}/${x.dueAt.slice(5, 7)}` })}`
                      : ""}
                  </span>
                </span>
                {x.state === "graded" ? (
                  <span className="text-right text-xs">
                    {mark ? (
                      <span className="block text-sm font-semibold">{mark}</span>
                    ) : (
                      <span className="block text-muted">
                        {side === "school" ? t("no mark recorded") : t("mark in ManageBac")}
                      </span>
                    )}
                    {x.levels.length ? (
                      <span className="block text-muted">{t("criterion levels")}</span>
                    ) : null}
                  </span>
                ) : null}
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${chip}`}>
                  {t(label)}
                </span>
              </li>
            );
          })}
          {!list.length ? <li className="text-sm text-muted">{t("No task here.")}</li> : null}
        </ul>
        {list.length > shown ? (
          <div className="mt-3 text-center">
            <button
              type="button"
              className="rounded-full border border-border px-4 py-1 text-sm hover:bg-surface-2"
              onClick={() => setShown(shown + PAGE * 2)}
            >
              {t("Show more ({n})", { n: list.length - shown })}
            </button>
          </div>
        ) : null}
      </Card>
      <p className="text-xs text-muted">
        {t(
          "From ManageBac, the published tasks of this student's current classes. Past due = the task takes an online hand-in and nothing was handed in; paper or in-class work has no online hand-in and is not counted as past due. Feedback and handed-in work stay in ManageBac.",
        )}
      </p>
    </div>
  );
}
