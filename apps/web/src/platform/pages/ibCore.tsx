/*
 * IB-2 (owner 30/12): MYP Community Engagement and DP CAS, after ManageBac's "Reviewing Community
 * Engagement (MYP) progress" (help centre): the coordinator's roster (tiles by progress indicator,
 * outcomes / hours / A–Z views, approve all, export), and one student's worksheet (experiences
 * with planned hours and learning outcomes, reflections, evidence, meetings, the outcomes reached,
 * the indicator, "completed the programme", term evaluations). The student writes; the advisor and
 * the coordinator review; the family reads.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CAS_STRANDS,
  CORE_NAME,
  CORE_OUTCOMES,
  type CoreExperience,
  type CoreIndicator,
  type CoreKind,
  type CoreRosterRow,
  type CoreWorksheet,
} from "@ogc/contracts";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Spinner,
  StatFilter,
  StatTile,
  useNarrow,
  type StatIconName,
  type StatTone,
} from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";
import { ProjectView } from "./ibProjects";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const IND: Record<CoreIndicator | "tbd", [string, string]> = {
  excellent: ["Excellent", "bg-success-weak text-success-ink"],
  on_track: ["On-track", "bg-brand-weak text-brand-ink"],
  concern: ["Concern", "bg-danger-weak text-danger"],
  tbd: ["To be determined", "bg-surface-2 text-muted"],
};
const IND_TILE: Record<CoreIndicator | "tbd", [StatIconName, StatTone]> = {
  excellent: ["star", "green"],
  on_track: ["check", "blue"],
  concern: ["clock", "red"],
  tbd: ["pointer", "purple"],
};
const STATE: Record<CoreExperience["state"], [string, string]> = {
  proposed: ["Waiting for approval", "bg-amber-weak text-amber-ink"],
  approved: ["Approved", "bg-brand-weak text-brand-ink"],
  needs_revision: ["Needs revision", "bg-danger-weak text-danger"],
  complete: ["Complete", "bg-success-weak text-success-ink"],
};
const ENTRY: Record<string, string> = {
  reflection: "Reflection",
  evidence: "Evidence",
  meeting: "Meeting",
  comment: "Advisor comment",
  note: "Private note (school only)",
};
const plain = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// ── the coordinator's roster ─────────────────────────────────────────────────────────────────
export function CoreRosterView({ kind }: { kind: CoreKind }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const narrow = useNarrow();
  const [view, setView] = useState<"outcomes" | "hours" | "az">("outcomes");
  const [ind, setInd] = useState<CoreIndicator | "tbd" | "">("");
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["ib-core-roster", kind],
    queryFn: () => platformApi.coreRoster(s, kind),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const r = q.data;
  if (!r.yearId) return <EmptyState title={t("No current school year for this programme.")} />;
  const key = (x: CoreRosterRow) => x.indicator ?? "tbd";
  const list = r.rows
    .filter(
      (x) => (!ind || key(x) === ind) && (!find.trim() || plain(x.name).includes(plain(find))),
    )
    .sort((a, b) =>
      view === "outcomes"
        ? b.outcomes - a.outcomes || a.name.localeCompare(b.name)
        : view === "hours"
          ? b.hours - a.hours || a.name.localeCompare(b.name)
          : a.name.localeCompare(b.name),
    );
  const toReview = r.rows.reduce((a, x) => a + x.toReview, 0);
  const exportCsv = () => {
    const head = [
      "Student",
      "Grade",
      "Status",
      `${CORE_NAME[kind]} advisor`,
      "Learning outcomes",
      "Experiences",
      "Reflections",
      "Evidence",
      "Meetings",
      "Planned hours",
      "Hours",
      ...(kind === "cas" ? CAS_STRANDS : []),
    ];
    const rows = r.rows.map((x) => [
      x.name,
      x.grade ?? "",
      x.completed ? "Completed" : IND[key(x)][0],
      x.advisor ?? "",
      String(x.outcomes),
      String(x.experiences),
      String(x.reflections),
      String(x.evidence),
      String(x.meetings),
      String(x.plannedHours),
      String(x.hours),
      ...(kind === "cas" ? CAS_STRANDS.map((st) => String(x.strands[st] ?? 0)) : []),
    ]);
    const csv = [head, ...rows]
      .map((row) => row.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    a.download = `${kind === "ce" ? "community-engagement" : "cas"}-${r.year}.csv`;
    a.click();
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-5">
        {(["excellent", "on_track", "concern", "tbd"] as const).map((k) => (
          <StatFilter
            key={k}
            pressed={ind === k}
            onClick={() => setInd(ind === k ? "" : k)}
            label={t(IND[k][0])}
            value={r.rows.filter((x) => key(x) === k).length}
            icon={IND_TILE[k][0]}
            tone={IND_TILE[k][1]}
          />
        ))}
        <StatTile
          label={t("To review")}
          value={toReview}
          hint={toReview ? t("experiences waiting for approval") : undefined}
          icon="clock"
          tone="orange"
        />
      </div>
      <Card className="!p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${INPUT} w-full rounded-full px-3 sm:w-auto sm:min-w-48 sm:flex-1`}
            placeholder={t("Search students…")}
            aria-label={t("Search students…")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          <span className="flex rounded-full border border-border p-0.5 text-xs">
            {(
              [
                ["outcomes", "Outcomes"],
                ["hours", "Hours"],
                ["az", "A–Z"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                aria-pressed={view === k}
                onClick={() => setView(k)}
                className={`rounded-full px-3 py-1 ${view === k ? "bg-brand text-white" : "text-muted"}`}
              >
                {t(l)}
              </button>
            ))}
          </span>
          {r.canReview && toReview ? (
            <Button
              variant="ghost"
              onClick={async () => {
                const ids = list.filter((x) => x.toReview).map((x) => x.learnerId);
                if (
                  !window.confirm(
                    t("Approve every proposed experience of {n} students?", { n: ids.length }),
                  )
                )
                  return;
                const res = await platformApi.coreApproveAll(s, kind, ids);
                setMsg(
                  res.ok
                    ? t("{n} experiences approved", { n: res.approved })
                    : t("Could not save: {r}", { r: res.reason }),
                );
                await qc.invalidateQueries({ queryKey: ["ib-core-roster", kind] });
              }}
            >
              {t("Mark all approved")}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={exportCsv}>
            {t("Export to Excel")}
          </Button>
        </div>
        {msg ? <p className="mt-2 text-sm text-success-ink">{msg}</p> : null}
        {narrow ? (
          <ul className="mt-3 space-y-2">
            {list.map((x) => (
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
                        {[x.grade, x.advisor].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${x.completed ? IND.excellent[1] : IND[key(x)][1]}`}
                    >
                      {x.completed ? t("Completed") : t(IND[key(x)][0])}
                    </span>
                  </span>
                  <span className="mt-2 flex items-center gap-2 text-xs">
                    <span className="h-1.5 flex-1 rounded-full bg-surface-2">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${(x.outcomes / 7) * 100}%`, background: "#1f9d6b" }}
                      />
                    </span>
                    LO {x.outcomes}/7
                  </span>
                  <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                    <span>
                      {t("Experiences")}: {x.experiences}
                    </span>
                    <span>
                      {t("Hours")}: {x.hours} / {x.plannedHours}
                    </span>
                    {x.toReview ? (
                      <span className="text-amber-ink">
                        {t("{n} to review", { n: x.toReview })}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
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
                  <th className="pr-2">{t("Status")}</th>
                  <th className="pr-2">{t("Learning outcomes")}</th>
                  <th className="pr-2">{t("Experiences")}</th>
                  <th className="pr-2">{t("Hours")}</th>
                  <th className="pr-2">{t("Reflections · evidence · meetings")}</th>
                  {kind === "cas" ? <th className="pr-2">C · A · S</th> : null}
                  <th>{t("Last activity")}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => (
                  <tr
                    key={x.learnerId}
                    className={`cursor-pointer border-t border-border hover:bg-surface-2 ${open === x.learnerId ? "bg-brand-weak" : ""}`}
                    onClick={() => setOpen(open === x.learnerId ? null : x.learnerId)}
                  >
                    <td className="py-2 pr-2">
                      <span className="block font-medium">{x.name}</span>
                      <span className="block text-xs text-muted">
                        {[x.grade, x.advisor].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className="pr-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] ${x.completed ? IND.excellent[1] : IND[key(x)][1]}`}
                      >
                        {x.completed ? t("Completed") : t(IND[key(x)][0])}
                      </span>
                    </td>
                    <td className="pr-2">
                      <span className="flex items-center gap-2">
                        <span className="h-1.5 w-16 rounded-full bg-surface-2">
                          <span
                            className="block h-full rounded-full"
                            style={{ width: `${(x.outcomes / 7) * 100}%`, background: "#1f9d6b" }}
                          />
                        </span>
                        {x.outcomes}/7
                      </span>
                    </td>
                    <td className="pr-2">
                      {x.experiences}
                      {x.toReview ? (
                        <span className="ml-1 rounded-full bg-amber-weak px-1.5 text-[11px] text-amber-ink">
                          {t("{n} to review", { n: x.toReview })}
                        </span>
                      ) : null}
                    </td>
                    <td className="pr-2">
                      {x.hours} / {x.plannedHours}
                    </td>
                    <td className="pr-2">
                      {x.reflections} · {x.evidence} · {x.meetings}
                    </td>
                    {kind === "cas" ? (
                      <td className="pr-2">
                        {CAS_STRANDS.map((st) => x.strands[st] ?? 0).join(" · ")}
                      </td>
                    ) : null}
                    <td className="text-xs text-muted">
                      {x.lastActivity ? new Date(x.lastActivity).toLocaleDateString(locale) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!list.length ? (
              <p className="py-3 text-sm text-muted">{t("No student here.")}</p>
            ) : null}
          </div>
        )}
      </Card>
      {open ? <CoreWorksheetView kind={kind} learnerId={open} /> : null}
    </div>
  );
}

// ── one student's worksheet ──────────────────────────────────────────────────────────────────
export function CoreWorksheetView({ kind, learnerId }: { kind: CoreKind; learnerId: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: ["ib-core", kind, learnerId],
    queryFn: () => platformApi.coreWorksheet(s, kind, learnerId),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404) return null;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const w = q.data;
  return (
    <div className="space-y-3">
      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">
            {t(CORE_NAME[kind])} · {w.learner.name}
          </h3>
          <span className="text-xs text-muted">
            {w.year}
            {w.advisor ? ` · ${t("Advisor")}: ${w.advisor}` : ""}
          </span>
        </div>
        <Progress w={w} />
      </Card>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t("Experiences")}</h3>
          {w.canWrite && !adding ? (
            <Button variant="ghost" onClick={() => setAdding(true)}>
              {t(w.viewer === "learner" ? "+ Propose an experience" : "+ Add an experience")}
            </Button>
          ) : null}
        </div>
        {adding ? <ExperienceForm w={w} onDone={() => setAdding(false)} /> : null}
        {w.progress.completed ? (
          <p className="mt-2 text-xs text-success-ink">
            {t("The student has completed the programme: the worksheet is locked.")}
          </p>
        ) : null}
        <ul className="mt-3 space-y-3">
          {w.experiences.map((x) => (
            <ExperienceCard key={x.id} w={w} x={x} />
          ))}
          {!w.experiences.length ? (
            <li className="text-sm text-muted">{t("No experience yet.")}</li>
          ) : null}
        </ul>
      </Card>
      {w.terms.length ? <Terms w={w} /> : null}
    </div>
  );
}

function useInvalidate(kind: CoreKind, learnerId: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["ib-core", kind, learnerId] }),
      qc.invalidateQueries({ queryKey: ["ib-core-roster", kind] }),
    ]);
}

function Progress({ w }: { w: CoreWorksheet }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const done = useInvalidate(w.kind, w.learner.id);
  const [outcomes, setOutcomes] = useState<string[]>(w.progress.outcomes);
  const [indicator, setIndicator] = useState<CoreIndicator | "">(w.progress.indicator ?? "");
  const [completed, setCompleted] = useState(w.progress.completed);
  const [msg, setMsg] = useState<string | null>(null);
  const targeted = new Set(w.experiences.flatMap((x) => x.outcomes));
  const dirty =
    JSON.stringify([...outcomes].sort()) !== JSON.stringify([...w.progress.outcomes].sort()) ||
    (indicator || null) !== w.progress.indicator ||
    completed !== w.progress.completed;
  return (
    <div className="mt-3">
      <p className="text-xs uppercase tracking-wide text-muted">{t("Learning outcomes")}</p>
      <ul className="mt-1 grid gap-1 sm:grid-cols-2">
        {CORE_OUTCOMES.map((o) => {
          const on = outcomes.includes(o.code);
          return (
            <li key={o.code}>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!w.canReview}
                  checked={on}
                  onChange={(e) =>
                    setOutcomes(
                      e.target.checked
                        ? [...outcomes, o.code]
                        : outcomes.filter((c) => c !== o.code),
                    )
                  }
                />
                <span className={on ? "font-medium text-success-ink" : ""}>
                  {o.code} · {t(o.label)}
                </span>
                {targeted.has(o.code) && !on ? (
                  <span className="text-[10px] text-muted">({t("targeted")})</span>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          {t("Progress")}
          <select
            className={INPUT}
            disabled={!w.canReview}
            value={indicator}
            onChange={(e) => setIndicator(e.target.value as CoreIndicator | "")}
          >
            <option value="">{t("To be determined")}</option>
            {(["excellent", "on_track", "concern"] as const).map((k) => (
              <option key={k} value={k}>
                {t(IND[k][0])}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            disabled={!w.canReview}
            checked={completed}
            onChange={(e) => setCompleted(e.target.checked)}
          />
          {t("Student has completed the programme")}
        </label>
        {w.canReview ? (
          <Button
            variant="ghost"
            disabled={!dirty}
            onClick={async () => {
              const r = await platformApi.coreProgress(s, w.kind, w.learner.id, {
                outcomes,
                indicator: indicator || null,
                completed,
              });
              setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
              if (r.ok) await done();
            }}
          >
            {t("Save progress")}
          </Button>
        ) : null}
        {msg ? <span className="text-xs text-danger">{msg}</span> : null}
      </div>
    </div>
  );
}

function ExperienceForm({
  w,
  x,
  onDone,
}: {
  w: CoreWorksheet;
  x?: CoreExperience;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const done = useInvalidate(w.kind, w.learner.id);
  const [title, setTitle] = useState(x?.title ?? "");
  const [description, setDescription] = useState(x?.description ?? "");
  const [planned, setPlanned] = useState(x?.plannedHours?.toString() ?? "");
  const [hours, setHours] = useState(x?.hours?.toString() ?? "");
  const [startsOn, setStartsOn] = useState(x?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(x?.endsOn ?? "");
  const [outcomes, setOutcomes] = useState<string[]>(x?.outcomes ?? []);
  const [strands, setStrands] = useState<string[]>(x?.strands ?? []);
  const [msg, setMsg] = useState<string | null>(null);
  const toggle = (arr: string[], v: string, set: (a: string[]) => void) =>
    set(arr.includes(v) ? arr.filter((a) => a !== v) : [...arr, v]);
  const body = {
    title: title.trim(),
    ...(description.trim() ? { description: description.trim() } : {}),
    plannedHours: planned ? Number(planned) : null,
    hours: hours ? Number(hours) : null,
    startsOn: startsOn || null,
    endsOn: endsOn || null,
    outcomes,
    ...(w.kind === "cas" ? { strands } : {}),
  };
  return (
    <div className="mt-3 grid gap-2 rounded-ogc border border-border p-3 text-sm sm:grid-cols-2">
      <input
        className={`${INPUT} sm:col-span-2`}
        aria-label={t("Experience")}
        placeholder={t("Experience")}
        maxLength={200}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className={`${INPUT} sm:col-span-2`}
        rows={3}
        aria-label={t("Description and plan")}
        placeholder={t("Description and plan")}
        maxLength={4000}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      {(
        [
          ["Planned hours", planned, setPlanned, "number"],
          ["Hours done", hours, setHours, "number"],
          ["From", startsOn, setStartsOn, "date"],
          ["To", endsOn, setEndsOn, "date"],
        ] as const
      ).map(([l, v, set, type]) => (
        <label key={l} className="flex items-center gap-2">
          <span className="w-28 text-muted">{t(l)}</span>
          <input
            className={`${INPUT} flex-1`}
            type={type}
            min={type === "number" ? 0 : undefined}
            step={type === "number" ? 0.5 : undefined}
            value={v}
            onChange={(e) => set(e.target.value)}
          />
        </label>
      ))}
      {w.kind === "cas" ? (
        <div className="flex flex-wrap gap-3 sm:col-span-2">
          {CAS_STRANDS.map((st) => (
            <label key={st} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={strands.includes(st)}
                onChange={() => toggle(strands, st, setStrands)}
              />
              {t(st[0]!.toUpperCase() + st.slice(1))}
            </label>
          ))}
        </div>
      ) : null}
      <div className="sm:col-span-2">
        <p className="text-xs text-muted">{t("Learning outcomes this experience targets")}</p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {CORE_OUTCOMES.map((o) => (
            <button
              key={o.code}
              type="button"
              aria-pressed={outcomes.includes(o.code)}
              onClick={() => toggle(outcomes, o.code, setOutcomes)}
              className={`rounded-full border px-2.5 py-1 text-xs ${outcomes.includes(o.code) ? "border-brand bg-brand-weak font-semibold" : "border-border text-muted"}`}
            >
              {o.code} {t(o.label)}
            </button>
          ))}
        </div>
      </div>
      {msg ? <p className="text-xs text-danger sm:col-span-2">{msg}</p> : null}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button variant="ghost" onClick={onDone}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={!title.trim()}
          onClick={async () => {
            const r = x
              ? await platformApi.coreAct(s, x.id, { action: "edit", ...body })
              : await platformApi.coreAddExperience(s, w.kind, w.learner.id, body);
            setMsg(r.ok ? null : t("Could not save: {r}", { r: t(r.reason) }));
            if (r.ok) {
              await done();
              onDone();
            }
          }}
        >
          {t(x ? "Save" : w.viewer === "learner" ? "Send for approval" : "Add")}
        </Button>
      </div>
    </div>
  );
}

function ExperienceCard({ w, x }: { w: CoreWorksheet; x: CoreExperience }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const done = useInvalidate(w.kind, w.learner.id);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [entryKind, setEntryKind] = useState(w.viewer === "learner" ? "reflection" : "comment");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (b: object) => {
    const r = await platformApi.coreAct(s, x.id, b);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: t(r.reason) }));
    if (r.ok) {
      setNote("");
      await done();
    }
  };
  const kinds =
    w.viewer === "learner"
      ? ["reflection", "evidence"]
      : w.canReview
        ? ["comment", "meeting", "evidence", "note"]
        : [];
  if (editing)
    return (
      <li>
        <ExperienceForm w={w} x={x} onDone={() => setEditing(false)} />
      </li>
    );
  return (
    <li className="rounded-ogc border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{x.title}</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATE[x.state][1]}`}>
          {t(STATE[x.state][0])}
        </span>
        {x.strands.map((st) => (
          <span key={st} className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px]">
            {t(st[0]!.toUpperCase() + st.slice(1))}
          </span>
        ))}
        <span className="ml-auto text-xs text-muted">
          {x.hours ?? 0} / {x.plannedHours ?? 0} {t("hours")}
          {x.startsOn ? ` · ${x.startsOn}${x.endsOn ? ` → ${x.endsOn}` : ""}` : ""}
        </span>
      </div>
      {x.outcomes.length ? (
        <p className="mt-1 text-xs text-muted">
          {x.outcomes
            .map((c) => `${c} ${t(CORE_OUTCOMES.find((o) => o.code === c)?.label ?? "")}`)
            .join(" · ")}
        </p>
      ) : null}
      {x.description ? <p className="mt-1 whitespace-pre-line">{x.description}</p> : null}
      {x.reviewNote ? (
        <p className="mt-1 rounded-ogc bg-surface-2 px-2 py-1 text-xs">
          {x.reviewedBy}: {x.reviewNote}
        </p>
      ) : null}
      {x.entries.length ? (
        <ul className="mt-2 space-y-1.5 border-l-2 border-border pl-3">
          {x.entries.map((e) => (
            <li key={e.id} className="text-xs">
              <span className="font-semibold">{t(ENTRY[e.kind] ?? e.kind)}</span>
              <span className="text-muted">
                {" "}
                · {e.author} · {new Date(e.at).toLocaleDateString(locale)}
              </span>
              <p className="whitespace-pre-line text-sm">{e.body}</p>
              {e.portfolioPost ? (
                <p className="text-brand-ink">
                  📌 {t("From the portfolio")}: {e.portfolioPost.title}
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
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {x.canEdit ? (
          <button type="button" className="underline" onClick={() => setEditing(true)}>
            {t("Edit")}
          </button>
        ) : null}
        {w.canReview ? (
          <>
            {x.state !== "approved" && x.state !== "complete" ? (
              <button
                type="button"
                className="text-brand-ink underline"
                onClick={() => void act({ action: "approve" })}
              >
                {t("Approve")}
              </button>
            ) : null}
            {x.state !== "complete" ? (
              <button
                type="button"
                className="text-success-ink underline"
                onClick={() => void act({ action: "complete" })}
              >
                {t("Mark complete")}
              </button>
            ) : (
              <button
                type="button"
                className="underline"
                onClick={() => void act({ action: "reopen" })}
              >
                {t("Reopen")}
              </button>
            )}
            <input
              className={`${INPUT} min-w-40 text-xs`}
              aria-label={t("What to revise")}
              placeholder={t("What to revise")}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button
              type="button"
              disabled={!note.trim()}
              className="text-danger underline disabled:opacity-40"
              onClick={() => void act({ action: "revise", note: note.trim() })}
            >
              {t("Ask for a revision")}
            </button>
          </>
        ) : null}
      </div>
      {kinds.length && !w.progress.completed ? (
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
            <input
              className={`${INPUT} min-w-40`}
              aria-label={t("Link (https://…)")}
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          ) : null}
          <Button
            variant="ghost"
            disabled={!body.trim() || (!!url && !/^https:\/\/\S+$/.test(url))}
            onClick={async () => {
              const r = await platformApi.coreEntry(s, x.id, {
                kind: entryKind,
                body: body.trim(),
                ...(url.trim() ? { url: url.trim() } : {}),
              });
              setMsg(r.ok ? null : t("Could not save: {r}", { r: t(r.reason) }));
              if (r.ok) {
                setBody("");
                setUrl("");
                await done();
              }
            }}
          >
            {t("Add")}
          </Button>
        </div>
      ) : null}
      {msg ? <p className="mt-1 text-xs text-danger">{msg}</p> : null}
    </li>
  );
}

function Terms({ w }: { w: CoreWorksheet }) {
  const { t } = useI18n();
  return (
    <Card>
      <h3 className="font-semibold">{t("Term evaluations")}</h3>
      <ul className="mt-2 space-y-2">
        {w.terms.map((term) => (
          <TermRow key={term.id} w={w} term={term} />
        ))}
      </ul>
    </Card>
  );
}

function TermRow({ w, term }: { w: CoreWorksheet; term: CoreWorksheet["terms"][number] }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const done = useInvalidate(w.kind, w.learner.id);
  const [descriptor, setDescriptor] = useState<CoreIndicator | "">(term.descriptor ?? "");
  const [comment, setComment] = useState(term.comment ?? "");
  if (!w.canReview)
    return (
      <li className="text-sm">
        <span className="font-medium">{term.label}</span>:{" "}
        {term.descriptor ? t(IND[term.descriptor][0]) : "—"}
        {term.comment ? <p className="text-muted">{term.comment}</p> : null}
      </li>
    );
  return (
    <li className="flex flex-wrap items-start gap-2 text-sm">
      <span className="w-28 font-medium">{term.label}</span>
      <select
        className={INPUT}
        aria-label={`${t("Descriptor")} · ${term.label}`}
        value={descriptor}
        onChange={(e) => setDescriptor(e.target.value as CoreIndicator | "")}
      >
        <option value="">—</option>
        {(["excellent", "on_track", "concern"] as const).map((k) => (
          <option key={k} value={k}>
            {t(IND[k][0])}
          </option>
        ))}
      </select>
      <textarea
        className={`${INPUT} w-full sm:w-auto sm:min-w-56 sm:flex-1`}
        rows={2}
        aria-label={`${t("Comment")} · ${term.label}`}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <Button
        variant="ghost"
        onClick={async () => {
          const r = await platformApi.coreTerm(s, w.kind, w.learner.id, {
            termId: term.id,
            descriptor: descriptor || null,
            comment,
          });
          if (r.ok) await done();
        }}
      >
        {t("Save")}
      </Button>
    </li>
  );
}

/** Student Profile: the student's CE (MYP) or CAS (DP) worksheet, and their IB projects (IB-3) */
export function ProfileCoreTab({ learnerId }: { learnerId: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const ce = useQuery({
    queryKey: ["ib-core", "ce", learnerId],
    queryFn: () => platformApi.coreWorksheet(s, "ce", learnerId),
    retry: false,
  });
  const cas = useQuery({
    queryKey: ["ib-core", "cas", learnerId],
    queryFn: () => platformApi.coreWorksheet(s, "cas", learnerId),
    retry: false,
  });
  const pr = useQuery({
    queryKey: ["ib-projects", learnerId],
    queryFn: () => platformApi.projects(s, learnerId),
    retry: false,
  });
  const qs = [ce, cas];
  if ([...qs, pr].some((q) => q.isLoading)) return <Spinner label="Loading" />;
  const kinds = (["ce", "cas"] as const).filter((_, i) => qs[i]!.data);
  if (!kinds.length && !pr.data?.projects.length)
    return <EmptyState title={t("The IB core and projects are for IB students.")} />;
  return (
    <div className="space-y-4">
      {kinds.map((k) => (
        <CoreWorksheetView key={k} kind={k} learnerId={learnerId} />
      ))}
      {pr.data?.projects.map((w) => (
        <ProjectView key={w.kind} w={w} />
      ))}
    </div>
  );
}
