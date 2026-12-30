/*
 * IB-3 (owner 30/12): the IB projects by milestones — DP Extended Essay and TOK, MYP Personal and
 * Community Projects, the PYP Exhibition. The coordinator's roster (milestones done, next
 * deadline, overdue, supervisor, grades; deadlines per milestone; export), and one student's
 * project (title / question, milestones, reflections, evidence from the portfolio, meetings,
 * comments, private notes, grades and status). The student ticks their milestones and writes;
 * the supervisor and the coordinator review; the family reads.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  PROJECT_GRADES,
  PROJECT_NAME,
  PROJECT_STEPS,
  type ProjectKind,
  type ProjectRosterRow,
  type ProjectWorksheet,
} from "@ogc/contracts";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Spinner,
  StatFilter,
  useNarrow,
  type StatIconName,
  type StatTone,
} from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const STATUS: Record<ProjectRosterRow["status"], [string, string]> = {
  not_started: ["Not started", "bg-surface-2 text-muted"],
  in_progress: ["In progress", "bg-brand-weak text-brand-ink"],
  submitted: ["Submitted", "bg-amber-weak text-amber-ink"],
  complete: ["Complete", "bg-success-weak text-success-ink"],
};
const TILE: Record<ProjectRosterRow["status"] | "overdue", [StatIconName, StatTone]> = {
  not_started: ["pointer", "purple"],
  in_progress: ["chart", "blue"],
  submitted: ["book", "orange"],
  complete: ["check", "green"],
  overdue: ["clock", "red"],
};
const ENTRY: Record<string, string> = {
  reflection: "Reflection",
  evidence: "Evidence",
  meeting: "Meeting",
  comment: "Supervisor comment",
  note: "Private note (school only)",
};
const plain = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

// ── the coordinator's roster ─────────────────────────────────────────────────────────────────
export function ProjectRosterView({ kind }: { kind: ProjectKind }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const narrow = useNarrow();
  const [status, setStatus] = useState<ProjectRosterRow["status"] | "overdue" | "">("");
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [deadlines, setDeadlines] = useState(false);
  const q = useQuery({
    queryKey: ["ib-projects-roster", kind],
    queryFn: () => platformApi.projectRoster(s, kind),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const r = q.data;
  if (!r.yearId) return <EmptyState title={t("No current school year for this programme.")} />;
  const grades = PROJECT_GRADES[kind];
  const list = r.rows.filter(
    (x) =>
      (!status || (status === "overdue" ? x.overdue > 0 : x.status === status)) &&
      (!find.trim() || plain(`${x.name} ${x.title ?? ""}`).includes(plain(find))),
  );
  const exportCsv = () => {
    const head = [
      "Student",
      "Grade",
      "Supervisor",
      ...(kind === "cp" || kind === "exhibition" ? ["Group"] : []),
      "Title",
      "Status",
      "Milestones",
      "Next milestone",
      "Due",
      "Overdue",
      "Meetings",
      ...grades.map((g) => g.label),
    ];
    const rows = r.rows.map((x) => [
      x.name,
      x.grade ?? "",
      x.supervisor ?? "",
      ...(kind === "cp" || kind === "exhibition" ? [x.group ?? ""] : []),
      x.title ?? "",
      STATUS[x.status][0],
      `${x.done}/${x.total}`,
      x.next?.label ?? "",
      x.next?.dueOn ?? "",
      String(x.overdue),
      String(x.meetings),
      ...grades.map((g) => String(x.grades[g.key] ?? "")),
    ]);
    const csv = [head, ...rows]
      .map((row) => row.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    a.download = `${PROJECT_NAME[kind].toLowerCase().replace(/\s+/g, "-")}-${r.year}.csv`;
    a.click();
  };
  const tiles = [
    ...(["not_started", "in_progress", "submitted", "complete"] as const).map(
      (k) => [k, STATUS[k][0], r.rows.filter((x) => x.status === k).length] as const,
    ),
    ["overdue", "Overdue", r.rows.filter((x) => x.overdue > 0).length] as const,
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-5">
        {tiles.map(([k, l, n]) => (
          <StatFilter
            key={k}
            pressed={status === k}
            onClick={() => setStatus(status === k ? "" : k)}
            label={t(l)}
            value={n}
            icon={TILE[k][0]}
            tone={TILE[k][1]}
          />
        ))}
      </div>
      <Card className="!p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${INPUT} w-full rounded-full px-3 sm:w-auto sm:min-w-48 sm:flex-1`}
            placeholder={t("Search students or titles…")}
            aria-label={t("Search students or titles…")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          {r.canSetDeadlines ? (
            <Button variant="ghost" onClick={() => setDeadlines(!deadlines)}>
              {t("Deadlines")}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={exportCsv}>
            {t("Export to Excel")}
          </Button>
        </div>
        {deadlines ? <DeadlinesForm kind={kind} yearId={r.yearId} initial={r.deadlines} /> : null}
        {narrow ? (
          <ul className="mt-3 space-y-2">
            {list.map((x) => {
              const late = !!x.next?.dueOn && x.next.dueOn < today();
              return (
                <li key={x.learnerId}>
                  <button
                    type="button"
                    aria-expanded={open === x.learnerId}
                    onClick={() => setOpen(open === x.learnerId ? null : x.learnerId)}
                    className={`w-full rounded-ogc border p-3 text-left text-sm ${open === x.learnerId ? "border-brand bg-brand-weak" : "border-border"}`}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block font-medium">{x.name}</span>
                        <span className="block truncate text-xs text-muted">
                          {[x.grade, x.supervisor, x.group].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${STATUS[x.status][1]}`}
                      >
                        {t(STATUS[x.status][0])}
                      </span>
                    </span>
                    {x.title ? <span className="mt-1 block truncate">{x.title}</span> : null}
                    <span className="mt-2 flex items-center gap-2 text-xs">
                      <span className="h-1.5 flex-1 rounded-full bg-surface-2">
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${(x.done / Math.max(1, x.total)) * 100}%`,
                            background: "#1f9d6b",
                          }}
                        />
                      </span>
                      {x.done}/{x.total}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-x-3 text-xs">
                      {x.next ? (
                        <span className={late ? "text-danger" : "text-muted"}>
                          {t(x.next.label)}
                          {x.next.dueOn
                            ? ` · ${new Date(x.next.dueOn).toLocaleDateString(locale)}`
                            : ""}
                        </span>
                      ) : (
                        <span className="text-success-ink">{t("All done")}</span>
                      )}
                      {x.overdue ? (
                        <span className="text-danger">{t("{n} overdue", { n: x.overdue })}</span>
                      ) : null}
                      {grades.some((g) => x.grades[g.key] !== undefined) ? (
                        <span className="text-muted">
                          {grades.map((g) => x.grades[g.key] ?? "–").join(" · ")}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
            {!list.length ? (
              <li className="py-3 text-sm text-muted">{t("No student here.")}</li>
            ) : null}
          </ul>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-2 pr-2">{t("Student")}</th>
                  <th className="pr-2">{t("Project title")}</th>
                  <th className="pr-2">{t("Status")}</th>
                  <th className="pr-2">{t("Milestones")}</th>
                  <th className="pr-2">{t("Next milestone")}</th>
                  <th className="pr-2">{t("Meetings")}</th>
                  {grades.length ? <th className="pr-2">{t("Project grades")}</th> : null}
                  <th>{t("Last activity")}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => {
                  const late = !!x.next?.dueOn && x.next.dueOn < today();
                  return (
                    <tr
                      key={x.learnerId}
                      className={`cursor-pointer border-t border-border hover:bg-surface-2 ${open === x.learnerId ? "bg-brand-weak" : ""}`}
                      onClick={() => setOpen(open === x.learnerId ? null : x.learnerId)}
                    >
                      <td className="py-2 pr-2">
                        <span className="block font-medium">{x.name}</span>
                        <span className="block text-xs text-muted">
                          {[x.grade, x.supervisor, x.group].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      <td className="max-w-56 truncate pr-2" title={x.title ?? ""}>
                        {x.title ?? <span className="text-muted">—</span>}
                      </td>
                      <td className="pr-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS[x.status][1]}`}
                        >
                          {t(STATUS[x.status][0])}
                        </span>
                      </td>
                      <td className="pr-2">
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 w-16 rounded-full bg-surface-2">
                            <span
                              className="block h-full rounded-full"
                              style={{
                                width: `${(x.done / Math.max(1, x.total)) * 100}%`,
                                background: "#1f9d6b",
                              }}
                            />
                          </span>
                          {x.done}/{x.total}
                        </span>
                      </td>
                      <td className="pr-2 text-xs">
                        {x.next ? (
                          <>
                            <span className="block">{t(x.next.label)}</span>
                            {x.next.dueOn ? (
                              <span className={late ? "text-danger" : "text-muted"}>
                                {new Date(x.next.dueOn).toLocaleDateString(locale)}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-success-ink">{t("All done")}</span>
                        )}
                        {x.overdue ? (
                          <span className="ml-1 rounded-full bg-danger-weak px-1.5 text-[11px] text-danger">
                            {t("{n} overdue", { n: x.overdue })}
                          </span>
                        ) : null}
                      </td>
                      <td className="pr-2">{x.meetings}</td>
                      {grades.length ? (
                        <td className="pr-2">
                          {grades.map((g) => x.grades[g.key] ?? "–").join(" · ")}
                        </td>
                      ) : null}
                      <td className="text-xs text-muted">
                        {x.lastActivity ? new Date(x.lastActivity).toLocaleDateString(locale) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!list.length ? (
              <p className="py-3 text-sm text-muted">{t("No student here.")}</p>
            ) : null}
          </div>
        )}
      </Card>
      {open ? <ProjectSheet key={open} kind={kind} learnerId={open} /> : null}
    </div>
  );
}

function DeadlinesForm({
  kind,
  yearId,
  initial,
}: {
  kind: ProjectKind;
  yearId: string;
  initial: Record<string, string>;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [v, setV] = useState<Record<string, string>>(initial);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="mt-3 rounded-ogc border border-border p-3">
      <p className="text-xs text-muted">
        {t("The programme's deadline for each milestone this year; students see them.")}
      </p>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {PROJECT_STEPS[kind].map((st) => (
          <li key={st.code} className="flex items-center justify-between gap-2 text-sm">
            <span>{t(st.label)}</span>
            <input
              type="date"
              className={INPUT}
              aria-label={t(st.label)}
              value={v[st.code] ?? ""}
              onChange={(e) => setV({ ...v, [st.code]: e.target.value })}
            />
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center gap-2">
        <Button
          variant="ghost"
          onClick={async () => {
            const res = await platformApi.projectDeadlines(s, kind, {
              yearId,
              deadlines: Object.fromEntries(
                PROJECT_STEPS[kind].map((st) => [st.code, v[st.code] || null]),
              ),
            });
            setMsg(res.ok ? t("Saved") : t("Could not save: {r}", { r: res.reason }));
            if (res.ok) await qc.invalidateQueries({ queryKey: ["ib-projects-roster", kind] });
          }}
        >
          {t("Save deadlines")}
        </Button>
        {msg ? <span className="text-xs text-muted">{msg}</span> : null}
      </div>
    </div>
  );
}

/** one student's project of this kind (the roster's drawer) */
function ProjectSheet({ kind, learnerId }: { kind: ProjectKind; learnerId: string }) {
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["ib-projects", learnerId],
    queryFn: () => platformApi.projects(s, learnerId),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  const w = q.data?.projects.find((p) => p.kind === kind);
  return w ? <ProjectView w={w} /> : null;
}

function useInvalidate(kind: ProjectKind, learnerId: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["ib-projects", learnerId] }),
      qc.invalidateQueries({ queryKey: ["ib-projects-roster", kind] }),
    ]);
}

export function ProjectView({ w }: { w: ProjectWorksheet }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const done = useInvalidate(w.kind, w.learner.id);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (body: object) => {
    const r = await platformApi.projectAct(s, w.kind, w.learner.id, body);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: t(r.reason) }));
    if (r.ok) await done();
    return r.ok;
  };
  const now = today();
  const doneCount = w.steps.filter((x) => x.doneAt).length;
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          {t(PROJECT_NAME[w.kind])} · {w.learner.name}
        </h3>
        <span className="text-xs text-muted">
          {w.year}
          {w.supervisor
            ? ` · ${t(w.kind === "exhibition" ? "Mentor" : "Supervisor")}: ${w.supervisor}`
            : ""}
          {" · "}
          {doneCount}/{w.steps.length}
        </span>
      </div>
      <Details w={w} act={act} />
      <p className="mt-3 text-xs uppercase tracking-wide text-muted">{t("Milestones")}</p>
      <ol className="mt-1 space-y-1">
        {w.steps.map((st) => {
          const mayTick = w.canReview || (w.canWrite && st.by === "learner");
          const late = !st.doneAt && !!st.dueOn && st.dueOn < now;
          return (
            <li key={st.code} className="flex flex-wrap items-center gap-2 text-sm">
              <input
                type="checkbox"
                aria-label={t(st.label)}
                disabled={!mayTick}
                checked={!!st.doneAt}
                onChange={(e) =>
                  void act({ action: e.target.checked ? "step" : "unstep", code: st.code })
                }
              />
              <span className={st.doneAt ? "text-success-ink" : ""}>{t(st.label)}</span>
              {st.by === "advisor" ? (
                <span className="rounded-full bg-surface-2 px-1.5 text-[10px] text-muted">
                  {t(w.kind === "exhibition" ? "mentor" : "supervisor")}
                </span>
              ) : null}
              <span className={`ml-auto text-xs ${late ? "text-danger" : "text-muted"}`}>
                {st.doneAt
                  ? `${new Date(st.doneAt).toLocaleDateString(locale)}${st.doneBy ? ` · ${st.doneBy}` : ""}`
                  : st.dueOn
                    ? `${t("due")} ${new Date(st.dueOn).toLocaleDateString(locale)}`
                    : ""}
              </span>
            </li>
          );
        })}
      </ol>
      {PROJECT_GRADES[w.kind].length || w.canReview ? <Review w={w} act={act} /> : null}
      <Entries w={w} act={act} />
      {msg ? <p className="mt-1 text-xs text-danger">{msg}</p> : null}
    </Card>
  );
}

type Act = (body: object) => Promise<boolean>;

function Details({ w, act }: { w: ProjectWorksheet; act: Act }) {
  const { t } = useI18n();
  const [title, setTitle] = useState(w.title ?? "");
  const [question, setQuestion] = useState(w.question ?? "");
  const [subject, setSubject] = useState(w.subject ?? "");
  const [group, setGroup] = useState(w.group ?? "");
  const hasGroup = w.kind === "cp" || w.kind === "exhibition";
  const qLabel =
    w.kind === "ee"
      ? "Research question"
      : w.kind === "tok"
        ? "Essay title / exhibition prompt"
        : w.kind === "exhibition"
          ? "Central idea"
          : "Goal";
  if (!w.canWrite)
    return (
      <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-muted">{t("Project title")}</dt>
        <dd>{w.title ?? "—"}</dd>
        <dt className="text-muted">{t(qLabel)}</dt>
        <dd className="whitespace-pre-line">{w.question ?? "—"}</dd>
        {w.kind === "ee" ? (
          <>
            <dt className="text-muted">{t("Subject")}</dt>
            <dd>{w.subject ?? "—"}</dd>
          </>
        ) : null}
        {hasGroup ? (
          <>
            <dt className="text-muted">{t("Group")}</dt>
            <dd>{w.group ?? "—"}</dd>
          </>
        ) : null}
      </dl>
    );
  const dirty =
    title !== (w.title ?? "") ||
    question !== (w.question ?? "") ||
    subject !== (w.subject ?? "") ||
    group !== (w.group ?? "");
  return (
    <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
      <input
        className={INPUT}
        aria-label={t("Project title")}
        placeholder={t("Project title")}
        maxLength={300}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      {w.kind === "ee" ? (
        <input
          className={INPUT}
          aria-label={t("Subject")}
          placeholder={t("Subject")}
          maxLength={120}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        />
      ) : hasGroup ? (
        <input
          className={INPUT}
          aria-label={t("Group")}
          placeholder={t("Group")}
          maxLength={120}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        />
      ) : (
        <span />
      )}
      <textarea
        className={`${INPUT} sm:col-span-2`}
        rows={2}
        aria-label={t(qLabel)}
        placeholder={t(qLabel)}
        maxLength={1000}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
      />
      {dirty ? (
        <div>
          <Button
            variant="ghost"
            onClick={() => void act({ action: "details", title, question, subject, group })}
          >
            {t("Save")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Review({ w, act }: { w: ProjectWorksheet; act: Act }) {
  const { t } = useI18n();
  const grades = PROJECT_GRADES[w.kind];
  const [status, setStatus] = useState(w.status);
  const [g, setG] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(w.grades).map(([k, v]) => [k, String(v)])),
  );
  const label = { in_progress: "In progress", submitted: "Submitted", complete: "Complete" };
  if (!w.canReview)
    return (
      <p className="mt-3 text-sm">
        <span className="text-muted">{t("Status")}:</span> {t(label[w.status])}
        {grades.map((x) =>
          w.grades[x.key] !== undefined ? (
            <span key={x.key} className="ml-3">
              <span className="text-muted">{t(x.label)}:</span> {w.grades[x.key]}
            </span>
          ) : null,
        )}
      </p>
    );
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2">
        {t("Status")}
        <select
          className={INPUT}
          value={status}
          onChange={(e) => setStatus(e.target.value as ProjectWorksheet["status"])}
        >
          {(["in_progress", "submitted", "complete"] as const).map((k) => (
            <option key={k} value={k}>
              {t(label[k])}
            </option>
          ))}
        </select>
      </label>
      {grades.map((x) => (
        <label key={x.key} className="flex items-center gap-2">
          {t(x.label)}
          <select
            className={INPUT}
            value={g[x.key] ?? ""}
            onChange={(e) => setG({ ...g, [x.key]: e.target.value })}
          >
            <option value="">—</option>
            {(x.scale === "letter"
              ? ["A", "B", "C", "D", "E"]
              : Array.from({ length: x.scale === "ten" ? 11 : 9 }, (_, i) => String(i))
            ).map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
      ))}
      <Button
        variant="ghost"
        onClick={() =>
          void act({
            action: "review",
            status,
            grades: Object.fromEntries(
              grades
                .filter((x) => g[x.key])
                .map((x) => [x.key, x.scale === "letter" ? g[x.key]! : Number(g[x.key])]),
            ),
          })
        }
      >
        {t("Save")}
      </Button>
    </div>
  );
}

function Entries({ w, act }: { w: ProjectWorksheet; act: Act }) {
  const { t, locale } = useI18n();
  const kinds =
    w.viewer === "learner" && w.canWrite
      ? ["reflection", "evidence"]
      : w.canReview
        ? ["meeting", "comment", "evidence", "note"]
        : [];
  const [entryKind, setEntryKind] = useState(kinds[0] ?? "reflection");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [item, setItem] = useState("");
  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wide text-muted">{t("Journal")}</p>
      {w.entries.length ? (
        <ul className="mt-1 space-y-1.5 border-l-2 border-border pl-3">
          {w.entries.map((e) => (
            <li key={e.id} className="text-xs">
              <span className="font-semibold">{t(ENTRY[e.kind] ?? e.kind)}</span>
              <span className="text-muted">
                {" "}
                · {e.author} · {new Date(e.at).toLocaleDateString(locale)}
              </span>
              <p className="whitespace-pre-line text-sm">{e.body}</p>
              {e.portfolioItem ? (
                <p className="text-brand-ink">
                  {t("Portfolio")}: {e.portfolioItem.title}
                </p>
              ) : null}
              {e.url ? (
                <a
                  href={e.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-brand-ink underline"
                >
                  {e.url}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted">{t("Nothing written yet.")}</p>
      )}
      {kinds.length ? (
        <div className="mt-2 flex flex-wrap items-start gap-2">
          <select
            className={INPUT}
            aria-label={t("Kind")}
            value={entryKind}
            onChange={(e) => setEntryKind(e.target.value)}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t(ENTRY[k]!)}
              </option>
            ))}
          </select>
          <textarea
            className={`${INPUT} w-full sm:w-auto sm:min-w-56 sm:flex-1`}
            rows={2}
            aria-label={t(ENTRY[entryKind]!)}
            placeholder={t(ENTRY[entryKind]!)}
            maxLength={8000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          {entryKind === "evidence" ? (
            <>
              <input
                className={`${INPUT} w-full sm:w-auto sm:min-w-40`}
                aria-label={t("Link (https://…)")}
                placeholder="https://"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              {w.portfolio.length ? (
                <select
                  className={`${INPUT} w-full sm:w-auto sm:max-w-56`}
                  aria-label={t("From the portfolio")}
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                >
                  <option value="">{t("From the portfolio…")}</option>
                  {w.portfolio.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              ) : null}
            </>
          ) : null}
          <Button
            variant="ghost"
            disabled={!body.trim() || (!!url && !/^https:\/\/\S+$/.test(url))}
            onClick={async () => {
              const ok = await act({
                action: "entry",
                kind: entryKind,
                body: body.trim(),
                ...(entryKind === "evidence" && url.trim() ? { url: url.trim() } : {}),
                ...(entryKind === "evidence" && item ? { portfolioItemId: item } : {}),
              });
              if (ok) {
                setBody("");
                setUrl("");
                setItem("");
              }
            }}
          >
            {t("Add")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
