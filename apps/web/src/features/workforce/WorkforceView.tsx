/*
 * Workforce · Teacher Load (owner decisions 22/11). Teaching hours in the next 7 days from OGC's
 * own schedule, against each teacher's target; bands as % of target (staff tune). SYNTHETIC.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Employment,
  LoadBand,
  TeacherLoad,
  WorkforceResult,
  WorkforceSettings,
} from "@ogc/contracts";
import { formatCenterDate } from "../../lib/centerTime";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { pctText } from "./LoadHintView";
import { useWorkforceApi } from "./workforceApi";
import { useI18n, useT } from "../../i18n";

const BAND_LABEL: Record<LoadBand, string> = {
  under: "Has room",
  meet: "On target",
  over: "Over target",
};
const BAND_STYLE: Record<LoadBand, string> = {
  under: "border-border text-muted",
  meet: "border-brand text-brand",
  over: "border-danger text-danger",
};
const KIND_LABEL = {
  class: "class teacher",
  substitute: "substitute",
  makeup: "make-up",
  prep: "Course prep",
} as const;
const REFUSAL: Record<string, string> = {
  not_staff: "Only center staff can do this.",
  not_found: "Not found.",
  invalid: "Not valid",
  access_policy: "Your access policy does not allow this.",
};

function useAction() {
  const api = useWorkforceApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (run: () => Promise<WorkforceResult>) => run(),
    onSuccess: () => api.onChanged(qc),
  });
}
function Refused({ r }: { r: WorkforceResult | undefined }) {
  const t = useT();
  if (!r || r.ok) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {t(REFUSAL[r.reason] ?? r.reason)}
      {r.detail ? `: ${r.detail}` : ""}
    </p>
  );
}

export function WorkforceView() {
  const { t, locale } = useI18n();
  const api = useWorkforceApi();
  const q = useQuery({
    queryKey: [...api.key, "workforce"],
    queryFn: () => api.getOverview(),
  });
  if (q.isLoading) return <Spinner label="Loading workforce" />;
  if (q.isError)
    return <ErrorState message="Could not load workforce." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Workforce is for center staff" />;
  const o = q.data;
  return (
    <section className="space-y-4">
      <PageHeader title="Workforce" subtitle={api.subtitle} />
      <p className="text-xs text-muted">
        {t(
          "Teaching hours from {from} to {to} (next 7 days), from the live schedule: each session's real length; a substitute's session counts for the substitute. Suggestions elsewhere never assign anyone; going over target only warns.",
          { from: formatCenterDate(o.windowFrom, locale), to: formatCenterDate(o.windowTo, locale) },
        )}
      </p>
      {api.Banner ? <api.Banner /> : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label={t("Utilization")}
          value={<span data-testid="utilization">{pctText(o.utilizationPct)}</span>}
          hint={t("{n} of {total} target hours", { n: o.totalHours, total: o.totalTargetHours })}
        />
        <StatTile
          label={t("Over target")}
          value={<span data-testid="band-over">{o.bands.over}</span>}
          hint={t("above {pct}%", { pct: o.settings.overPct })}
        />
        <StatTile
          label={t("On target")}
          value={<span data-testid="band-meet">{o.bands.meet}</span>}
          hint={`${o.settings.underPct}–${o.settings.overPct}%`}
        />
        <StatTile
          label={t("Has room")}
          value={<span data-testid="band-under">{o.bands.under}</span>}
          hint={t("below {pct}%", { pct: o.settings.underPct })}
        />
      </div>
      <ul className="space-y-2" aria-label={t("Teacher load")}>
        {o.teachers.map((x) => (
          <li key={x.teacherId}>
            <TeacherRow t={x} />
          </li>
        ))}
      </ul>
      <Thresholds key={JSON.stringify(o.settings)} settings={o.settings} />
      {api.back ? (
        <Link to={api.back.to} className="inline-block text-sm text-brand">
          {api.back.label}
        </Link>
      ) : null}
    </section>
  );
}

function TeacherRow({ t }: { t: TeacherLoad }) {
  const tr = useT();
  const api = useWorkforceApi();
  const act = useAction();
  const can = api.useCanManage();
  const [open, setOpen] = useState(false);
  const [emp, setEmp] = useState<Employment>(t.employment);
  const [hours, setHours] = useState(String(t.targetHours));
  const width = Math.min(100, t.pct ?? 0);
  return (
    <Card className="space-y-2">
      <section aria-label={`Load of ${t.name}`} className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p>
            <span className="font-medium">{t.name}</span>{" "}
            <span className="text-sm text-muted">
              · {tr(t.employment === "full_time" ? "full-time" : "part-time")} ·{" "}
              {tr(t.classes === 1 ? "{n} class" : "{n} classes", { n: t.classes })}
            </span>
          </p>
          <span className="flex items-center gap-3 text-sm">
            <span data-testid={`load-${t.name}`}>
              {tr("{n} of {total} h", { n: t.hours, total: t.targetHours })} · {pctText(t.pct)}
            </span>
            <span className={`rounded-full border px-2 py-0.5 text-xs ${BAND_STYLE[t.band]}`}>
              {tr(BAND_LABEL[t.band])}
            </span>
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-border" aria-hidden="true">
          <div
            className={`h-2 rounded-full ${t.band === "over" ? "bg-danger" : "bg-brand"}`}
            style={{ width: `${width}%` }}
          />
        </div>
        <button
          type="button"
          className="text-sm text-brand underline"
          aria-expanded={open}
          onClick={() => setOpen((x) => !x)}
        >
          {tr(open ? "Hide · {label}" : "Details · {label}", { label: t.name })}
        </button>
        {open ? (
          <div className="space-y-2 border-t border-border pt-2 text-sm">
            {t.breakdown.length ? (
              <ul aria-label={`Sessions of ${t.name}`}>
                {t.breakdown.map((b, i) => (
                  <li key={i}>
                    {b.label} · {tr(KIND_LABEL[b.kind])} ·{" "}
                    {b.kind === "prep"
                      ? tr("{n} h / week", { n: b.hours })
                      : `${tr(b.sessions === 1 ? "{n} session" : "{n} sessions", { n: b.sessions })} · ${b.hours} h`}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">{tr("No sessions in the next 7 days.")}</p>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <select
                aria-label={`Employment of ${t.name}`}
                disabled={!can}
                className="rounded-ogc border border-border bg-surface p-1"
                value={emp}
                onChange={(e) => setEmp(e.target.value as Employment)}
              >
                <option value="full_time">{tr("Full-time")}</option>
                <option value="part_time">{tr("Part-time")}</option>
              </select>
              <label>
                <span className="block text-xs text-muted">{tr("Target hours / week")}</span>
                <input
                  aria-label={`Target hours of ${t.name}`}
                  type="number"
                  step="0.5"
                  disabled={!can}
                  className="w-24 rounded-ogc border border-border bg-surface p-1"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                />
              </label>
              <Button
                variant="ghost"
                disabled={!can}
                onClick={() => act.mutate(() => api.setTarget(t.teacherId, emp, Number(hours)))}
              >
                {tr("Save target · {name}", { name: t.name })}
              </Button>
            </div>
            <Refused r={act.data} />
          </div>
        ) : null}
      </section>
    </Card>
  );
}

function Thresholds({ settings }: { settings: WorkforceSettings }) {
  const t = useT();
  const api = useWorkforceApi();
  const act = useAction();
  const can = api.useCanManage();
  const [s, setS] = useState(settings);
  const num = "w-20 rounded-ogc border border-border bg-surface p-1";
  return (
    <Card className="space-y-2">
      <h2 className="font-medium">{t("Thresholds (% of each teacher's target)")}</h2>
      <div className="flex flex-wrap items-end gap-4 text-sm">
        <label>
          <span className="block">{t("Has room below")}</span>
          <input
            aria-label="Has room below"
            type="number"
            disabled={!can}
            className={num}
            value={s.underPct}
            onChange={(e) => setS({ ...s, underPct: Number(e.target.value) })}
          />
        </label>
        <label>
          <span className="block">{t("Over target above")}</span>
          <input
            aria-label="Over target above"
            type="number"
            disabled={!can}
            className={num}
            value={s.overPct}
            onChange={(e) => setS({ ...s, overPct: Number(e.target.value) })}
          />
        </label>
        <Button disabled={!can} onClick={() => act.mutate(() => api.updateSettings(s))}>
          {t("Save thresholds")}
        </Button>
      </div>
      <Refused r={act.data} />
    </Card>
  );
}
