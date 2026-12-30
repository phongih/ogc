/*
 * WF-2c (owner 30/12): Workforce › Hiring, after EduOS's Hiring Pipeline (code only). Positions
 * (from the chosen plan's hires and gaps, or by hand) and their candidates by stage, with a log.
 * Candidates' details are personal data: only staff who manage the workforce see this tab; those
 * not hired are erased 12 months after the position is filled or closed. OGC sends nothing to
 * candidates.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  K12_HIRING_SOURCES,
  K12_HIRING_STAGES,
  type K12Candidate,
  type K12HiringStage,
  type K12HiringView,
  type K12Position,
  type K12PositionStatus,
  type K12Urgency,
} from "@ogc/contracts";
import {
  Button,
  Card,
  ErrorState,
  SCROLL_ROW,
  Spinner,
  StatFilter,
  StatTile,
  useNarrow,
} from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const STAGE: Record<K12HiringStage, { label: string; chip: string }> = {
  new: { label: "New", chip: "bg-brand-weak text-brand" },
  screening: { label: "Screening", chip: "bg-surface-2 text-ink" },
  interview: { label: "Interview", chip: "bg-amber-weak text-amber-ink" },
  offer: { label: "Job offer", chip: "bg-purple-100 text-purple-800" },
  hired: { label: "Hired", chip: "bg-success-weak text-success-ink" },
  rejected: { label: "Not selected", chip: "bg-danger-weak text-danger" },
  withdrawn: { label: "Withdrew", chip: "bg-surface-2 text-muted" },
};
const BAR: Record<K12HiringStage, string> = {
  new: "#2f6fed",
  screening: "#7c8cf8",
  interview: "#f2a600",
  offer: "#9b59b6",
  hired: "#2fb344",
  rejected: "#e5484d",
  withdrawn: "#adb5bd",
};
const ACTIVE: K12HiringStage[] = ["new", "screening", "interview", "offer", "hired"];
const URGENCY: Record<K12Urgency, { label: string; chip: string }> = {
  normal: { label: "Normal", chip: "bg-surface-2 text-muted" },
  high: { label: "High", chip: "bg-amber-weak text-amber-ink" },
  critical: { label: "Critical", chip: "bg-danger-weak text-danger" },
};
const STATUS: Record<K12PositionStatus, string> = {
  open: "Open",
  on_hold: "On hold",
  filled: "Filled",
  closed: "Closed",
};
const SOURCE: Record<(typeof K12_HIRING_SOURCES)[number], string> = {
  referral: "Referral",
  website: "School website",
  agency: "Agency",
  job_board: "Job board",
  direct: "Applied directly",
  other: "Other",
};
const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} ${d.toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" })}`;
};
/** a datetime-local value (Việt Nam time) ↔ ISO */
const toLocal = (iso: string | null) =>
  iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 16) : "";
const fromLocal = (v: string) => (v ? new Date(`${v}:00+07:00`).toISOString() : null);

export function WorkforceHiring() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["k12-hiring"], queryFn: () => platformApi.k12Hiring(s) });
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [show, setShow] = useState<"live" | "all">("live");
  const [msg, setMsg] = useState<string | null>(null);
  const v = q.data;
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const refresh = () => qc.invalidateQueries({ queryKey: ["k12-hiring"] });
  const list = v.positions.filter(
    (p) => show === "all" || p.status === "open" || p.status === "on_hold",
  );
  const T = v.totals;
  const fromSuggestion = async (x: K12HiringView["suggestions"][number]) => {
    const r = await platformApi.k12PositionCreate(s, {
      title: x.label || t("Teacher of {g} ({p})", { g: x.group, p: x.programme }),
      area: x.area,
      fte: Math.min(1, x.fte),
      urgency: "normal",
      hireBy: null,
      reason: x.kind === "gap" ? t("Gap in the plan: {n} FTE", { n: x.fte }) : null,
      scenarioId: x.scenarioId,
      hireId: x.hireId,
    });
    setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
    if (r.ok) {
      await refresh();
      setPicked(r.id);
    }
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatFilter
          label={t("Open positions")}
          value={T.open}
          icon="building"
          tone="blue"
          pressed={show === "live"}
          onClick={() => setShow(show === "live" ? "all" : "live")}
        />
        <StatTile
          label={t("Candidates in progress")}
          value={T.candidates}
          icon="users"
          tone="purple"
        />
        <StatTile label={t("Interviews")} value={T.interviews} icon="clock" tone="orange" />
        <StatTile label={t("Offers")} value={T.offers} icon="star" tone="pink" />
        <StatTile label={t("Hired")} value={T.hired} icon="check" tone="green" />
      </div>

      {v.plan ? (
        v.suggestions.length ? (
          <Card>
            <h3 className="font-semibold">{t("From the chosen plan: {n}", { n: v.plan.name })}</h3>
            <ul className="mt-2 divide-y divide-border text-sm">
              {v.suggestions.map((x) => (
                <li
                  key={`${x.kind}|${x.area}|${x.hireId}`}
                  className="flex flex-wrap items-center gap-2 py-1.5"
                >
                  <span className="text-[11px] uppercase tracking-wide text-muted">
                    {x.programme}
                  </span>
                  <span className="font-medium">{x.group}</span>
                  <span className="text-xs text-muted">
                    {x.kind === "hire"
                      ? `${x.label || t("New teacher")} · FTE ${x.fte}`
                      : t("gap of {n} FTE with no position", { n: x.fte })}
                  </span>
                  <span className="flex-1" />
                  <Button variant="ghost" onClick={() => fromSuggestion(x)}>
                    + {t("Open a position")}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        ) : null
      ) : (
        <p className="text-xs text-muted">
          {t("Mark a plan as chosen in Next year to see its hires and gaps here.")}
        </p>
      )}
      {msg ? <p className="text-xs text-danger">{msg}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{t("Positions")}</h3>
        <div className={SCROLL_ROW}>
          {(
            [
              ["live", "Open and on hold"],
              ["all", "All"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={show === k}
              onClick={() => setShow(k)}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs ${
                show === k
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted"
              }`}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {!adding ? (
          <Button variant="ghost" onClick={() => setAdding(true)}>
            + {t("New position")}
          </Button>
        ) : null}
      </div>
      {adding ? (
        <PositionForm
          areas={v.areas}
          onDone={async (id) => {
            setAdding(false);
            if (id) {
              await refresh();
              setPicked(id);
            }
          }}
        />
      ) : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <ul className="min-w-0 space-y-2">
          {list.map((p) => (
            <li key={p.id}>
              <PositionCard p={p} on={picked === p.id} onPick={() => setPicked(p.id)} />
            </li>
          ))}
          {!list.length ? <li className="text-sm text-muted">{t("No position yet.")}</li> : null}
        </ul>
        <div className="min-w-0">
          {picked && v.positions.some((p) => p.id === picked) ? (
            <PositionPanel
              key={picked}
              id={picked}
              areas={v.areas}
              onGone={() => setPicked(null)}
            />
          ) : (
            <Card>
              <p className="text-sm text-muted">{t("Pick a position to see its candidates.")}</p>
            </Card>
          )}
        </div>
      </div>
      <p className="text-xs text-muted">
        {t(
          "Candidates' details are personal data: only people who manage the workforce see them. Candidates not hired are erased 12 months after the position is filled or closed. OGC sends nothing to candidates.",
        )}
      </p>
    </div>
  );
}

function PositionCard({ p, on, onPick }: { p: K12Position; on: boolean; onPick: () => void }) {
  const { t } = useI18n();
  const total = K12_HIRING_STAGES.reduce((x, k) => x + p.stages[k], 0);
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const late = p.hireBy && p.hireBy < today && (p.status === "open" || p.status === "on_hold");
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPick}
      className={`w-full rounded-ogc border bg-surface p-3 text-left text-sm shadow-sm ${
        on ? "border-brand ring-2 ring-brand-weak" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{p.title}</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${URGENCY[p.urgency].chip}`}>
          {t(URGENCY[p.urgency].label)}
        </span>
        <span className="ml-auto text-xs text-muted">{t(STATUS[p.status])}</span>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        {p.area ?? t("No subject group")} · FTE {p.fte}
        {p.hireBy ? (
          <span className={late ? "text-danger" : ""}> · {t("hire by {d}", { d: p.hireBy })}</span>
        ) : null}
        {p.nextInterview ? ` · ${t("interview {d}", { d: when(p.nextInterview) })}` : ""}
      </p>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-surface-2">
        {total
          ? ACTIVE.map((k) =>
              p.stages[k] ? (
                <span
                  key={k}
                  style={{ width: `${(p.stages[k] / total) * 100}%`, background: BAR[k] }}
                  title={`${t(STAGE[k].label)}: ${p.stages[k]}`}
                />
              ) : null,
            )
          : null}
      </div>
      <p className="mt-1 text-[11px] text-muted">
        {total
          ? ACTIVE.filter((k) => p.stages[k])
              .map((k) => `${t(STAGE[k].label)} ${p.stages[k]}`)
              .join(" · ")
          : t("No candidate yet")}
      </p>
    </button>
  );
}

function PositionForm({
  areas,
  p,
  onDone,
}: {
  areas: string[];
  p?: K12Position;
  onDone: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [f, setF] = useState({
    title: p?.title ?? "",
    area: p?.area ?? "",
    fte: String(p?.fte ?? 1),
    urgency: (p?.urgency ?? "normal") as K12Urgency,
    hireBy: p?.hireBy ?? "",
    reason: p?.reason ?? "",
    status: (p?.status ?? "open") as K12PositionStatus,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const ok = f.title.trim() && Number(f.fte) > 0 && Number(f.fte) <= 1;
  const body = {
    title: f.title.trim(),
    area: f.area || null,
    fte: Number(f.fte),
    urgency: f.urgency,
    hireBy: f.hireBy || null,
    reason: f.reason.trim() || null,
  };
  return (
    <Card>
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-muted">{t("Position")}</span>
          <input
            className={INPUT}
            value={f.title}
            maxLength={120}
            onChange={(e) => setF({ ...f, title: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Subject group")}</span>
          <select
            className={INPUT}
            value={f.area}
            onChange={(e) => setF({ ...f, area: e.target.value })}
          >
            <option value="">{t("No subject group")}</option>
            {[...new Set([...(p?.area ? [p.area] : []), ...areas])].map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">FTE</span>
            <input
              className={`${INPUT} w-20`}
              type="number"
              min={0.05}
              max={1}
              step={0.05}
              value={f.fte}
              onChange={(e) => setF({ ...f, fte: e.target.value })}
            />
          </label>
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-xs text-muted">{t("Urgency")}</span>
            <select
              className={INPUT}
              value={f.urgency}
              onChange={(e) => setF({ ...f, urgency: e.target.value as K12Urgency })}
            >
              {(Object.keys(URGENCY) as K12Urgency[]).map((u) => (
                <option key={u} value={u}>
                  {t(URGENCY[u].label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Hire by")}</span>
          <input
            className={INPUT}
            type="date"
            value={f.hireBy}
            onChange={(e) => setF({ ...f, hireBy: e.target.value })}
          />
        </label>
        {p ? (
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Status")}</span>
            <select
              className={INPUT}
              value={f.status}
              onChange={(e) => setF({ ...f, status: e.target.value as K12PositionStatus })}
            >
              {(Object.keys(STATUS) as K12PositionStatus[]).map((x) => (
                <option key={x} value={x}>
                  {t(STATUS[x])}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-muted">{t("Reason")}</span>
          <input
            className={INPUT}
            value={f.reason}
            maxLength={500}
            onChange={(e) => setF({ ...f, reason: e.target.value })}
          />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          disabled={!ok}
          onClick={async () => {
            const r = p
              ? await platformApi.k12PositionSave(s, p.id, { ...body, status: f.status })
              : await platformApi.k12PositionCreate(s, body);
            if (!r.ok) return setMsg(t("Could not save: {r}", { r: r.reason }));
            onDone(p ? p.id : (r as unknown as { id: string }).id);
          }}
        >
          {t("Save")}
        </Button>
        <Button variant="ghost" onClick={() => onDone(null)}>
          {t("Cancel")}
        </Button>
        {msg ? <span className="text-xs text-danger">{msg}</span> : null}
      </div>
    </Card>
  );
}

function PositionPanel({ id, areas, onGone }: { id: string; areas: string[]; onGone: () => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const narrow = useNarrow();
  const q = useQuery({
    queryKey: ["k12-position", id],
    queryFn: () => platformApi.k12Position(s, id),
  });
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [stage, setStage] = useState<K12HiringStage | "all">("all");
  const v = q.data;
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["k12-position", id] }),
      qc.invalidateQueries({ queryKey: ["k12-hiring"] }),
    ]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const p = v.position;
  const closed = p.status === "filled" || p.status === "closed";
  const groups: [string, K12HiringStage[]][] = narrow
    ? [["", stage === "all" ? [...K12_HIRING_STAGES] : [stage]]]
    : [
        ...ACTIVE.map((k) => [k, [k]] as [string, K12HiringStage[]]),
        ["out", ["rejected", "withdrawn"]],
      ];
  return (
    <div className="space-y-3 lg:sticky lg:top-4">
      {editing ? (
        <PositionForm
          areas={areas}
          p={p}
          onDone={async (x) => {
            setEditing(false);
            if (x) await refresh();
          }}
        />
      ) : (
        <Card>
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold">{p.title}</p>
              <p className="text-xs text-muted">
                {p.area ?? t("No subject group")} · FTE {p.fte} · {t(STATUS[p.status])}
                {p.hireBy ? ` · ${t("hire by {d}", { d: p.hireBy })}` : ""}
              </p>
              {p.reason ? <p className="mt-1 text-xs">{p.reason}</p> : null}
              <p className="mt-1 text-[11px] text-muted">
                {t("Opened by {n} · {d}", { n: p.createdBy, d: p.createdAt.slice(0, 10) })}
                {v.eraseOn
                  ? ` · ${t("candidates not hired are erased on {d}", { d: v.eraseOn })}`
                  : ""}
              </p>
            </div>
            <button type="button" className="text-xs underline" onClick={() => setEditing(true)}>
              {t("Edit")}
            </button>
            <button
              type="button"
              className="text-xs text-danger underline"
              onClick={async () => {
                if (!window.confirm(t("Delete this position and its candidates?"))) return;
                const r = await platformApi.k12PositionDelete(s, id);
                if (r.ok) {
                  await qc.invalidateQueries({ queryKey: ["k12-hiring"] });
                  onGone();
                }
              }}
            >
              {t("Delete")}
            </button>
          </div>
        </Card>
      )}
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">
            {t("Candidates")} ({v.candidates.length})
          </h3>
          <span className="flex-1" />
          {!closed && !adding ? (
            <Button variant="ghost" onClick={() => setAdding(true)}>
              + {t("Add a candidate")}
            </Button>
          ) : null}
        </div>
        {adding ? (
          <CandidateForm
            positionId={id}
            onDone={async (ok) => {
              setAdding(false);
              if (ok) await refresh();
            }}
          />
        ) : null}
        {narrow ? (
          <div className={`${SCROLL_ROW} mt-2`}>
            {(["all", ...K12_HIRING_STAGES] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={stage === k}
                onClick={() => setStage(k)}
                className={`shrink-0 rounded-full border px-3 py-1 text-xs ${
                  stage === k
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border text-muted"
                }`}
              >
                {k === "all" ? t("All") : t(STAGE[k].label)} (
                {k === "all"
                  ? v.candidates.length
                  : v.candidates.filter((c) => c.stage === k).length}
                )
              </button>
            ))}
          </div>
        ) : null}
        <div className={narrow ? "mt-2 space-y-2" : "mt-3 grid grid-cols-6 gap-2"}>
          {groups.map(([key, stages]) => {
            const cs = v.candidates.filter((c) => stages.includes(c.stage));
            return (
              <div
                key={key || "all"}
                className={narrow ? "space-y-2" : "min-w-0 rounded-ogc bg-surface-2 p-1.5"}
              >
                {!narrow ? (
                  <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {key === "out" ? t("Not continuing") : t(STAGE[key as K12HiringStage].label)} (
                    {cs.length})
                  </p>
                ) : null}
                <ul className="space-y-1.5">
                  {cs.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => setOpen(open === c.id ? null : c.id)}
                        aria-pressed={open === c.id}
                        className={`w-full rounded-ogc border bg-surface p-2 text-left text-xs ${
                          open === c.id ? "border-brand" : "border-border"
                        }`}
                      >
                        <p className="truncate font-medium">{c.name}</p>
                        <p className="truncate text-[11px] text-muted">
                          {narrow ? `${t(STAGE[c.stage].label)} · ` : ""}
                          {t(SOURCE[c.source])}
                        </p>
                        {c.interviewAt ? (
                          <p className="text-[11px] text-amber-ink">🗓 {when(c.interviewAt)}</p>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>
      {open && v.candidates.some((c) => c.id === open) ? (
        <CandidatePanel
          key={open}
          c={v.candidates.find((c) => c.id === open)!}
          onChange={refresh}
          onGone={async () => {
            setOpen(null);
            await refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function CandidateForm({
  positionId,
  c,
  onDone,
}: {
  positionId?: string;
  c?: K12Candidate;
  onDone: (ok: boolean) => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [f, setF] = useState({
    name: c?.name ?? "",
    email: c?.email ?? "",
    phone: c?.phone ?? "",
    source: c?.source ?? ("referral" as K12Candidate["source"]),
    cvUrl: c?.cvUrl ?? "",
    note: "",
  });
  const [msg, setMsg] = useState<string | null>(null);
  const cvOk = !f.cvUrl.trim() || f.cvUrl.trim().startsWith("https://");
  const body = {
    name: f.name.trim(),
    email: f.email.trim() || null,
    phone: f.phone.trim() || null,
    source: f.source,
    cvUrl: f.cvUrl.trim() || null,
  };
  return (
    <div className="mt-2 grid gap-2 rounded-ogc border border-border p-2 text-sm sm:grid-cols-2">
      {(
        [
          ["name", "Full name", "text"],
          ["email", "E-mail", "email"],
          ["phone", "Phone", "tel"],
          ["cvUrl", "CV link (https)", "url"],
        ] as const
      ).map(([k, label, type]) => (
        <label key={k} className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t(label)}</span>
          <input
            className={INPUT}
            type={type}
            value={f[k]}
            onChange={(e) => setF({ ...f, [k]: e.target.value })}
          />
        </label>
      ))}
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted">{t("Source")}</span>
        <select
          className={INPUT}
          value={f.source}
          onChange={(e) => setF({ ...f, source: e.target.value as K12Candidate["source"] })}
        >
          {K12_HIRING_SOURCES.map((x) => (
            <option key={x} value={x}>
              {t(SOURCE[x])}
            </option>
          ))}
        </select>
      </label>
      {!c ? (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Note")}</span>
          <input
            className={INPUT}
            value={f.note}
            maxLength={1000}
            onChange={(e) => setF({ ...f, note: e.target.value })}
          />
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <Button
          disabled={!f.name.trim() || !cvOk}
          onClick={async () => {
            const r = c
              ? await platformApi.k12CandidateSave(s, c.id, body)
              : await platformApi.k12CandidateAdd(s, positionId!, {
                  ...body,
                  note: f.note.trim() || null,
                });
            if (!r.ok) return setMsg(t("Could not save: {r}", { r: r.reason }));
            onDone(true);
          }}
        >
          {t("Save")}
        </Button>
        <Button variant="ghost" onClick={() => onDone(false)}>
          {t("Cancel")}
        </Button>
        {!cvOk ? (
          <span className="text-xs text-danger">{t("The CV link must start with https://")}</span>
        ) : null}
        {msg ? <span className="text-xs text-danger">{msg}</span> : null}
      </div>
    </div>
  );
}

function CandidatePanel({
  c,
  onChange,
  onGone,
}: {
  c: K12Candidate;
  onChange: () => Promise<unknown>;
  onGone: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [stage, setStage] = useState<K12HiringStage>(c.stage);
  const [at, setAt] = useState(toLocal(c.interviewAt));
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const changed = stage !== c.stage || at !== toLocal(c.interviewAt) || text.trim();
  return (
    <Card>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{c.name}</p>
          <p className="text-xs text-muted">
            <span className={`rounded-full px-2 py-0.5 ${STAGE[c.stage].chip}`}>
              {t(STAGE[c.stage].label)}
            </span>{" "}
            {t(SOURCE[c.source])} · {t("added {d}", { d: c.addedAt.slice(0, 10) })}
          </p>
          <p className="mt-1 flex flex-wrap gap-3 text-xs">
            {c.email ? (
              <a className="underline" href={`mailto:${c.email}`}>
                {c.email}
              </a>
            ) : null}
            {c.phone ? (
              <a className="underline" href={`tel:${c.phone.replace(/[^0-9+]/g, "")}`}>
                {c.phone}
              </a>
            ) : null}
            {c.cvUrl ? (
              <a className="underline" href={c.cvUrl} target="_blank" rel="noreferrer noopener">
                {t("Open CV")}
              </a>
            ) : null}
          </p>
        </div>
        <button type="button" className="text-xs underline" onClick={() => setEditing(!editing)}>
          {t("Edit")}
        </button>
        <button
          type="button"
          className="text-xs text-danger underline"
          onClick={async () => {
            if (!window.confirm(t("Erase this candidate and the log now?"))) return;
            const r = await platformApi.k12CandidateErase(s, c.id);
            if (r.ok) await onGone();
          }}
        >
          {t("Erase")}
        </button>
      </div>
      {editing ? (
        <CandidateForm
          c={c}
          onDone={async (ok) => {
            setEditing(false);
            if (ok) await onChange();
          }}
        />
      ) : null}
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Stage")}</span>
          <select
            className={INPUT}
            value={stage}
            onChange={(e) => setStage(e.target.value as K12HiringStage)}
          >
            {K12_HIRING_STAGES.map((k) => (
              <option key={k} value={k}>
                {t(STAGE[k].label)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Interview (Việt Nam time)")}</span>
          <input
            className={INPUT}
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-muted">{t("Note")}</span>
          <textarea
            className={INPUT}
            rows={2}
            maxLength={1000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          disabled={!changed}
          onClick={async () => {
            const r = await platformApi.k12CandidateEvent(s, c.id, {
              ...(stage !== c.stage ? { stage } : {}),
              ...(at !== toLocal(c.interviewAt) ? { interviewAt: fromLocal(at) } : {}),
              ...(text.trim() ? { text: text.trim() } : {}),
            });
            if (!r.ok) return setMsg(t("Could not save: {r}", { r: r.reason }));
            setText("");
            setMsg(null);
            await onChange();
          }}
        >
          {t("Save")}
        </Button>
        {stage === "hired" && c.stage !== "hired" ? (
          <span className="text-xs text-muted">
            {t("After hiring, invite the teacher on the Members page.")}
          </span>
        ) : null}
        {msg ? <span className="text-xs text-danger">{msg}</span> : null}
      </div>
      <ol className="mt-3 space-y-1.5 border-t border-border pt-2 text-xs">
        {c.events.map((e) => (
          <li key={e.id}>
            <span className="text-muted">
              {when(e.at)} · {e.by}:
            </span>{" "}
            {e.kind === "added"
              ? t("added")
              : e.kind === "stage"
                ? `→ ${t(STAGE[e.stage ?? "new"].label)}`
                : e.kind === "interview"
                  ? e.atTime
                    ? t("interview set for {d}", { d: when(e.atTime) })
                    : t("interview cleared")
                  : ""}
            {e.text ? <span className="block whitespace-pre-wrap">{e.text}</span> : null}
          </li>
        ))}
      </ol>
    </Card>
  );
}
