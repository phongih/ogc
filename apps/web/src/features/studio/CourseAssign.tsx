/*
 * C-4 (owner 21/12): on a published course's page — give it to single learners with a due date,
 * and see everyone's progress (class followers and learners it was given to), with "overdue".
 * Staff give it to learners of their centers, a teacher to the learners of their own classes.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CourseProgressStatus } from "@ogc/contracts";
import { Button, Chip, StatTile, type ChipTone } from "../../ui";
import { formatCenterDate } from "../../lib/centerTime";
import { useI18n } from "../../i18n";
import { dueLabel } from "../learner/due";
import { useCourseStudioApi } from "./courseStudioApi";

const STATUS: Record<CourseProgressStatus, [string, ChipTone]> = {
  not_started: ["Not started", "plain"],
  started: ["Started", "info"],
  completed: ["Completed", "success"],
};
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export function CourseAssign({ courseRef }: { courseRef: string }) {
  const { t, locale } = useI18n();
  const api = useCourseStudioApi();
  const assign = api.assignments!;
  const qc = useQueryClient();
  const key = ["course-assign", courseRef];
  const q = useQuery({ queryKey: key, queryFn: () => assign.view(courseRef) });
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [find, setFind] = useState("");
  const [due, setDue] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const done = async (r: { ok: boolean; added?: number; detail?: string }, ok: string) => {
    setMsg(r.ok ? ok : (r.detail ?? t("Could not do that. Please try again.")));
    if (r.ok) await qc.invalidateQueries({ queryKey: key });
  };
  const give = useMutation({
    mutationFn: () => assign.assign(courseRef, [...picked], due || null),
    onSuccess: async (r) => {
      await done(r, t("Given to {n} learners.", { n: r.added ?? 0 }));
      if (r.ok) {
        setPicked(new Set());
        setOpen(false);
      }
    },
  });
  const step = useMutation({
    mutationFn: (x: { id: string; due?: string | null; revoke?: boolean }) =>
      x.revoke ? assign.revoke(courseRef, x.id) : assign.setDue(courseRef, x.id, x.due ?? null),
    onSuccess: (r) => done(r, t("Saved.")),
  });
  const v = q.data;
  const shown = useMemo(
    () => (v?.candidates ?? []).filter((c) => plain(`${c.name} ${c.classes.join(" ")}`).includes(plain(find.trim()))),
    [v, find],
  );
  if (!v || (!v.canAssign && v.progress.length === 0)) return null;
  const p = v.progress;
  const started = p.filter((r) => r.status !== "not_started").length;
  const completed = p.filter((r) => r.status === "completed").length;
  const overdue = p.filter((r) => r.overdue).length;
  const byId = new Map(v.assignments.map((a) => [a.learnerId, a]));

  return (
    <section aria-label={t("Learners and progress")} className="space-y-4 rounded-ogc-lg border border-border bg-surface p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{t("Learners and progress")}</h2>
        <span className="flex-1" />
        {v.canAssign ? (
          <Button className="!px-4 !py-2" onClick={() => setOpen((x) => !x)} aria-expanded={open}>
            {t(open ? "Close" : "Give to learners")}
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("Learners")} value={p.length} icon="users" tone="blue" />
        <StatTile label={t("Started")} value={started} icon="chart" tone="purple" />
        <StatTile label={t("Completed")} value={completed} hint={p.length ? `${Math.round((completed / p.length) * 100)}%` : undefined} icon="check" tone="green" />
        <StatTile label={t("Overdue")} value={overdue} icon="clock" tone={overdue ? "orange" : "blue"} />
      </div>

      {open ? (
        <div className="space-y-3 rounded-2xl bg-surface-2 p-4">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[12rem] flex-1">
              <span className="text-xs text-muted">{t("Find a learner or class")}</span>
              <input className="w-full rounded-full border border-border bg-surface px-4 py-2" value={find} onChange={(e) => setFind(e.target.value)} />
            </label>
            <label>
              <span className="text-xs text-muted">{t("Due date (optional)")}</span>
              <input type="date" aria-label={t("Due date")} min={v.today} className="block rounded-full border border-border bg-surface px-4 py-2" value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
            <Button className="!px-5 !py-2" disabled={picked.size === 0 || give.isPending} onClick={() => give.mutate()}>
              {t("Give to {n}", { n: picked.size })}
            </Button>
          </div>
          {shown.length ? (
            <ul aria-label={t("Learners to choose")} className="grid max-h-72 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {shown.map((c) => (
                <li key={c.learnerId}>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-surface px-3 py-2 hover:ring-1 hover:ring-border">
                    <input
                      type="checkbox"
                      checked={picked.has(c.learnerId)}
                      onChange={(e) =>
                        setPicked((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(c.learnerId);
                          else n.delete(c.learnerId);
                          return n;
                        })
                      }
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{c.name}</span>
                      <span className="block truncate text-xs text-muted">{c.classes.join(", ")}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{t("Nobody else to choose.")}</p>
          )}
          {shown.length > 1 ? (
            <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => setPicked(new Set(shown.map((c) => c.learnerId)))}>
              {t("Choose all shown ({n})", { n: shown.length })}
            </button>
          ) : null}
        </div>
      ) : null}
      {msg ? <p role="status" className="text-sm text-muted">{msg}</p> : null}

      {p.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm" aria-label={t("Progress")}>
            <thead>
              <tr className="text-left text-xs text-muted">
                {["Learner", "Through", "Status", "Lessons", "Due by", "Last activity", ""].map((h, i) => (
                  <th key={i} scope="col" className="py-2 pr-3 font-medium">{h ? t(h) : ""}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.map((r) => {
                const a = byId.get(r.learnerId);
                const [label, tone] = STATUS[r.status];
                return (
                  <tr key={r.learnerId} className="border-t border-border">
                    <td className="py-2 pr-3 font-medium">{r.name}</td>
                    <td className="py-2 pr-3 text-muted">{r.via.split(" · ").map((x) => (x === "Assigned" ? t("Given directly") : x.replace(/^Class: /, `${t("Class")}: `))).join(" · ")}</td>
                    <td className="py-2 pr-3"><Chip tone={tone}>{t(label)}</Chip></td>
                    <td className="py-2 pr-3 tabular-nums">{r.totalLessons ? `${r.completedLessons}/${r.totalLessons}` : "—"}</td>
                    <td className="py-2 pr-3">
                      {a?.mine ? (
                        <input
                          type="date"
                          aria-label={t("Due date for {name}", { name: r.name })}
                          min={v.today}
                          defaultValue={a.dueOn ?? ""}
                          className={`rounded-full border px-2.5 py-1 text-xs ${r.overdue ? "border-danger text-danger" : "border-border"} bg-surface`}
                          onBlur={(e) => (e.target.value || null) !== a.dueOn && step.mutate({ id: a.id, due: e.target.value || null })}
                        />
                      ) : r.dueOn ? (
                        <span className={r.overdue ? "font-semibold text-danger" : ""}>{dueLabel(r.dueOn, locale)}</span>
                      ) : (
                        "—"
                      )}
                      {r.overdue ? <span className="ml-1.5 text-xs font-semibold text-danger">{t("overdue")}</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-muted">{r.lastActivityAt ? formatCenterDate(r.lastActivityAt, locale) : "—"}</td>
                    <td className="py-2 text-right">
                      {a?.mine ? (
                        <button
                          type="button"
                          className="rounded-full px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-weak"
                          onClick={() => window.confirm(t("Take this course back from {name}?", { name: r.name })) && step.mutate({ id: a.id, revoke: true })}
                        >
                          {t("Take back")}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted">
          {t("No learner has this course yet. Give it to learners, or link it to a class in Course Studio.")}
        </p>
      )}
    </section>
  );
}
