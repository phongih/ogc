/*
 * Decision Engine (staff) — Observe → Detect → Decide → Act, as in EduOS. Owner decisions
 * 21/11: actions are limited to a log entry, an in-app notification (teacher / staff) and the
 * existing "Learners needing support" queue; staff enable / pause rules and tune thresholds,
 * priority, cooldown and actions; no free-form rules yet.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Rule, RuleAction, RuleCategory, RuleUpdate } from "@ogc/contracts";
import { QUEUE_KINDS, RULE_PARAMS } from "@ogc/contracts";
import { formatCenterDateTime } from "../../lib/centerTime";
import { Button, EmptyState, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { useT } from "../../i18n";
import { useEngineApi } from "./engineApi";

const TABS = ["Rules", "Events", "Action Log", "Job Status"] as const;
type Tab = (typeof TABS)[number];
const CATEGORY: Record<RuleCategory, string> = {
  learning: "Learning",
  attendance: "Attendance & make-up",
  operations: "Operations",
  engagement: "Engagement",
};
/* UI-6 (owner 23/12): the dashboard's style — tiles, pill tabs, a toned card per category. */
const CATEGORY_TONE: Record<RuleCategory, 0 | 1 | 2 | 3> = {
  learning: 0,
  attendance: 1,
  operations: 3,
  engagement: 2,
};
const CATEGORY_ICON: Record<RuleCategory, string> = {
  learning: "📘",
  attendance: "🗓️",
  operations: "🧾",
  engagement: "✨",
};
const PRIORITY_CHIP: Record<string, string> = {
  P1: "bg-danger-weak text-danger",
  P2: "bg-amber-weak text-amber-ink",
  P3: "bg-surface-2 text-muted",
};
const ACTION: Record<RuleAction, string> = {
  log_only: "log only",
  notify_teacher: "notify teacher",
  notify_staff: "notify staff",
  support_queue: "learners needing support",
};

function Deco() {
  return (
    <svg
      className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
      width={140}
      height={140}
      viewBox="0 0 140 140"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.2}
      aria-hidden="true"
    >
      {[20, 34, 48, 62].map((r) => (
        <circle key={r} cx={70} cy={70} r={r} />
      ))}
    </svg>
  );
}

export function DecisionEngineView() {
  const t = useT();
  const api = useEngineApi();
  const [tab, setTab] = useState<Tab>("Rules");
  const rules = useQuery({ queryKey: [...api.key, "rules"], queryFn: () => api.listRules() });
  const job = useQuery({
    queryKey: [...api.key, "job"],
    queryFn: () => api.getJobStatus(),
    enabled: !!rules.data,
  });
  if (rules.isLoading) return <Spinner label="Loading the Decision Engine" />;
  if (rules.isError)
    return (
      <ErrorState message="Could not load the Decision Engine." onRetry={() => rules.refetch()} />
    );
  if (!rules.data) return <EmptyState title="The Decision Engine is for center staff" />;
  const active = rules.data.filter((r) => r.enabled).length;
  const urgent = rules.data.filter((r) => r.enabled && r.priority === "P1").length;
  const notifying = rules.data.filter(
    (r) => r.enabled && r.actions.some((a) => a === "notify_teacher" || a === "notify_staff"),
  ).length;
  return (
    <section className="space-y-5">
      <PageHeader
        title="Decision Engine"
        subtitle={[t("Observe → Detect → Decide → Act"), api.note].filter(Boolean).join(" · ")}
      />
      <p className="rounded-ogc-lg border border-border bg-surface px-4 py-3 text-sm text-muted shadow-sm">
        🤝{" "}
        {t(
          "The engine only logs, notifies teachers / staff in the app, and lists learners in “Learners needing support”. It never assigns work, changes scores or moves lessons — people decide.",
        )}
      </p>
      {api.Banner ? <api.Banner /> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button type="button" className="text-left" onClick={() => setTab("Rules")}>
          <StatTile
            tone={active ? "green" : "orange"}
            icon="check"
            label={t("Active rules")}
            value={`${active}/${rules.data.length}`}
            hint={active ? t("watching every minute a page is open") : t("turn on the rules you want")}
          />
        </button>
        <button type="button" className="text-left" onClick={() => setTab("Events")}>
          <StatTile
            tone="blue"
            icon="users"
            label={t("Notify people")}
            value={notifying}
            hint={t("active rules that send in-app notices")}
          />
        </button>
        <button type="button" className="text-left" onClick={() => setTab("Events")}>
          <StatTile
            tone="purple"
            icon="star"
            label={t("Urgent rules (P1)")}
            value={urgent}
            hint={t("active, checked first")}
          />
        </button>
        <button type="button" className="text-left" onClick={() => setTab("Job Status")}>
          <StatTile
            tone="pink"
            icon="chart"
            label={t("Last run")}
            value={
              job.data?.lastRunAt
                ? new Date(job.data.lastRunAt).toLocaleTimeString("vi-VN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: "Asia/Ho_Chi_Minh",
                  })
                : "—"
            }
            hint={job.data?.lastRunAt ? formatCenterDateTime(job.data.lastRunAt) : t("not yet")}
          />
        </button>
      </div>
      <div role="tablist" aria-label="Decision Engine" className="flex flex-wrap gap-2">
        {TABS.map((x) => (
          <button
            key={x}
            role="tab"
            type="button"
            aria-selected={tab === x}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${
              tab === x
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
            onClick={() => setTab(x)}
          >
            {t(x)}
          </button>
        ))}
      </div>
      {tab === "Rules" ? <RulesTab rules={rules.data} /> : null}
      {tab === "Events" ? <EventsTab /> : null}
      {tab === "Action Log" ? <ActionsTab /> : null}
      {tab === "Job Status" ? <JobTab /> : null}
      {api.back ? (
        <Link to={api.back.to} className="inline-block text-sm text-brand">
          ← {api.back.label}
        </Link>
      ) : null}
    </section>
  );
}

function RulesTab({ rules }: { rules: Rule[] }) {
  const t = useT();
  const api = useEngineApi();
  const { canManage, actionsLocked } = api.useAccess();
  const cats = [...new Set(rules.map((r) => r.category))];
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">
        {t("{n} rules · {m} active", { n: rules.length, m: rules.filter((r) => r.enabled).length })}
      </p>
      {rules.length && !rules.some((r) => r.enabled) ? (
        <p role="note" className="rounded-ogc-lg border border-amber bg-amber-weak text-amber-ink px-4 py-3 text-sm">
          {t("All rules are paused. Turn on the ones your center wants — each only notifies people in the app.")}
        </p>
      ) : null}
      {cats.map((c) => (
        <section
          key={c}
          aria-label={CATEGORY[c]}
          data-tone={CATEGORY_TONE[c]}
          className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
        >
          <header className="ogc-tone-head relative isolate flex items-center gap-3 p-4">
            <Deco />
            <span className="ogc-tone-solid inline-flex h-10 w-10 items-center justify-center rounded-xl text-lg" aria-hidden="true">
              {CATEGORY_ICON[c]}
            </span>
            <div>
              <h2 className="text-lg font-semibold">{t(CATEGORY[c])}</h2>
              <p className="text-xs text-muted">
                {t("{n} rules · {m} active", {
                  n: rules.filter((r) => r.category === c).length,
                  m: rules.filter((r) => r.category === c && r.enabled).length,
                })}
              </p>
            </div>
          </header>
          <div className="divide-y divide-border">
            {rules
              .filter((r) => r.category === c)
              .map((r) => (
                <RuleCard key={r.id} rule={r} canManage={canManage} actionsLocked={actionsLocked} />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function RuleCard({
  rule,
  canManage,
  actionsLocked,
}: {
  rule: Rule;
  canManage: boolean;
  actionsLocked: boolean;
}) {
  const t = useT();
  const qc = useQueryClient();
  const api = useEngineApi();
  const [draft, setDraft] = useState<Required<RuleUpdate>>({
    enabled: rule.enabled,
    priority: rule.priority,
    cooldownMin: rule.cooldownMin,
    params: { ...rule.params },
    actions: [...rule.actions],
  });
  const save = useMutation({
    mutationFn: (patch: RuleUpdate) => api.updateRule(rule.id, patch),
    onSuccess: () => api.onChanged(qc),
  });
  const dirty =
    draft.priority !== rule.priority ||
    draft.cooldownMin !== rule.cooldownMin ||
    JSON.stringify(draft.params) !== JSON.stringify(rule.params) ||
    JSON.stringify([...draft.actions].sort()) !== JSON.stringify([...rule.actions].sort());
  const allowed = (Object.keys(ACTION) as RuleAction[]).filter(
    (a) => a !== "support_queue" || QUEUE_KINDS.includes(rule.kind),
  );
  const input =
    "w-20 rounded-ogc border border-border bg-surface px-2 py-1 text-sm focus:border-brand focus:outline-none";

  return (
    <div className={`space-y-3 p-4 ${rule.enabled ? "" : "opacity-80"}`} data-rule={rule.kind}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t(rule.name)}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${PRIORITY_CHIP[rule.priority] ?? ""}`}>
              {rule.priority}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs ${
                rule.enabled ? "bg-success-weak text-success-ink" : "bg-surface-2 text-muted"
              }`}
            >
              {t(rule.enabled ? "Active" : "Paused")}
            </span>
          </p>
          <p className="mt-0.5 text-sm text-muted">{t(rule.description)}</p>
        </div>
        <button
          type="button"
          aria-pressed={rule.enabled}
          disabled={!canManage || save.isPending}
          onClick={() => save.mutate({ enabled: !rule.enabled })}
          aria-label={`${rule.enabled ? "Pause" : "Enable"} ${rule.name}`}
          title={t(rule.enabled ? "Pause" : "Enable")}
          className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${
            rule.enabled ? "bg-brand" : "bg-surface-2 ring-1 ring-inset ring-border"
          }`}
        >
          <span
            className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
              rule.enabled ? "left-6" : "left-1"
            }`}
          />
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-xl bg-surface-2 p-3 text-sm">
        {Object.entries(RULE_PARAMS[rule.kind]).map(([k, spec]) => (
          <label key={k}>
            <span className="block text-xs text-muted">{t(spec.label)}</span>
            <input
              aria-label={`${rule.name}: ${spec.label}`}
              type="number"
              min={spec.min}
              max={spec.max}
              className={input}
              value={draft.params[k]}
              disabled={!canManage}
              onChange={(e) =>
                setDraft((d) => ({ ...d, params: { ...d.params, [k]: Number(e.target.value) } }))
              }
            />
          </label>
        ))}
        <label>
          <span className="block text-xs text-muted">{t("priority")}</span>
          <select
            aria-label={`${rule.name}: priority`}
            className="rounded-ogc border border-border bg-surface px-2 py-1 text-sm"
            value={draft.priority}
            disabled={!canManage}
            onChange={(e) =>
              setDraft((d) => ({ ...d, priority: e.target.value as Rule["priority"] }))
            }
          >
            {["P1", "P2", "P3"].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="block text-xs text-muted">{t("cooldown (min)")}</span>
          <input
            aria-label={`${rule.name}: cooldown`}
            type="number"
            className={input}
            value={draft.cooldownMin}
            disabled={!canManage}
            onChange={(e) => setDraft((d) => ({ ...d, cooldownMin: Number(e.target.value) }))}
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${rule.name}: actions`}>
          {allowed.map((a) => {
            const on = draft.actions.includes(a);
            return (
              <label
                key={a}
                className={`relative cursor-pointer rounded-full border px-3 py-1 text-xs transition ${
                  on ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface text-muted"
                }`}
              >
                <input
                  type="checkbox"
                  className="absolute inset-0 cursor-pointer opacity-0"
                  disabled={!canManage || actionsLocked}
                  checked={on}
                  onChange={() =>
                    setDraft((d) => ({
                      ...d,
                      actions: on ? d.actions.filter((x) => x !== a) : [...d.actions, a],
                    }))
                  }
                />
                → {t(ACTION[a])}
              </label>
            );
          })}
        </div>
      </div>
      {actionsLocked ? (
        <p className="text-xs text-muted">{t("Actions are read-only under your access policy.")}</p>
      ) : null}
      {dirty && canManage ? (
        <Button
          aria-label={`Save ${rule.name}`}
          onClick={() =>
            save.mutate({
              priority: draft.priority,
              cooldownMin: draft.cooldownMin,
              params: draft.params,
              actions: draft.actions,
            })
          }
        >
          {t("Save changes")}
        </Button>
      ) : null}
      {save.data && !save.data.ok ? (
        <p role="alert" className="text-sm text-danger">
          {t("Not saved:")}{" "}
          {save.data.detail ??
            (save.data.reason === "access_policy"
              ? t("your access policy does not allow this")
              : save.data.reason)}
        </p>
      ) : null}
    </div>
  );
}

function EventsTab() {
  const t = useT();
  const api = useEngineApi();
  const q = useQuery({
    queryKey: [...api.key, "events"],
    queryFn: () => api.listEvents(),
    refetchOnMount: "always",
  });
  if (q.isLoading) return <Spinner label="Loading events" />;
  if (!q.data || q.data.length === 0)
    return <EmptyState title="No events yet" hint="Rules fire when their condition is true." />;
  return (
    <ul className="space-y-2" aria-label="Engine events">
      {q.data.map((e) => (
        <li
          key={e.id}
          className="flex gap-3 rounded-ogc-lg border border-border bg-surface p-3 text-sm shadow-sm"
        >
          <span className={`h-fit shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${PRIORITY_CHIP[e.priority] ?? ""}`}>
            {e.priority}
          </span>
          <div className="min-w-0 flex-1">
            <p>
              <span className="font-medium">{t(e.ruleName)}</span>{" "}
              <span className="text-xs text-muted">· {formatCenterDateTime(e.at)}</span>
            </p>
            <p className="text-muted">
              {e.subject.label} — {e.evidence}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ActionsTab() {
  const t = useT();
  const api = useEngineApi();
  const q = useQuery({ queryKey: [...api.key, "actions"], queryFn: () => api.listActions() });
  if (q.isLoading) return <Spinner label="Loading the action log" />;
  if (!q.data || q.data.length === 0) return <EmptyState title="No actions yet" />;
  return (
    <div className="overflow-x-auto rounded-ogc-lg border border-border bg-surface p-4 shadow-sm">
      <table className="w-full text-sm" aria-label="Action log">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-muted">
            <th className="pb-2 font-medium">{t("When")}</th>
            <th className="pb-2 font-medium">{t("Rule")}</th>
            <th className="pb-2 font-medium">{t("Action")}</th>
            <th className="pb-2 font-medium">{t("To")}</th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((a) => (
            <tr key={a.id} className="border-t border-border">
              <td className="whitespace-nowrap py-2 pr-3 text-muted">{formatCenterDateTime(a.at)}</td>
              <td className="py-2 pr-3">{t(a.ruleName)}</td>
              <td className="py-2 pr-3">{t(ACTION[a.action])}</td>
              <td className="py-2">{a.target}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function JobTab() {
  const t = useT();
  const api = useEngineApi();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [...api.key, "job"],
    queryFn: () => api.getJobStatus(),
    refetchOnMount: "always",
  });
  const run = useMutation({
    mutationFn: () => api.runNow(),
    onSuccess: () => api.onChanged(qc),
  });
  const j = q.data;
  return (
    <section
      data-tone={3}
      className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm"
    >
      <header className="ogc-tone-head relative isolate p-4">
        <Deco />
        <h2 className="text-lg font-semibold">{t("Job Status")}</h2>
        <p className="text-xs text-muted">
          {t("The job runs when a page asks and the last run is older than {n}s ({note}).", {
            n: j?.intervalSec ?? 60,
            note: api.jobNote,
          })}
        </p>
      </header>
      <div className="space-y-3 p-4">
        {j ? (
          <dl className="grid gap-3 sm:grid-cols-3" aria-label="Job status">
            <div className="rounded-xl bg-surface-2 px-3 py-2">
              <dt className="text-xs text-muted">{t("Last run")}</dt>
              <dd className="font-semibold">{j.lastRunAt ? formatCenterDateTime(j.lastRunAt) : t("not yet")}</dd>
            </div>
            <div className="rounded-xl bg-surface-2 px-3 py-2">
              <dt className="text-xs text-muted">{t("Runs")}</dt>
              <dd className="font-semibold">{j.runs}</dd>
            </div>
            <div className="rounded-xl bg-surface-2 px-3 py-2">
              <dt className="text-xs text-muted">{t("Last result")}</dt>
              <dd className="font-semibold">
                {t("{a} detected · {b} new events · {c} in cooldown", {
                  a: j.lastDetected,
                  b: j.lastNewEvents,
                  c: j.lastSkippedCooldown,
                })}
              </dd>
            </div>
          </dl>
        ) : null}
        <Button onClick={() => run.mutate()} disabled={run.isPending}>
          {t("Run now")}
        </Button>
      </div>
    </section>
  );
}
