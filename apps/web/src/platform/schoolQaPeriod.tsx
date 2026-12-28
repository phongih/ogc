/*
 * QA-1a (owner 28/12): the QA measures of a term — §5.2 for every term, §5.3 for a semester —
 * per class (per grade for the learners' load, per subject × grade for parallel classes), the
 * classes to follow up first. Thresholds are versioned: QA or the academic manager sets a new
 * version from a date; a term is measured with the version of its first day.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  QaLevel,
  QaPeriodMetric,
  QaPeriodMetricKey,
  QaPeriodThresholds,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../ui";
import { useI18n } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { Problem, useSchoolWrite } from "./schoolKit";

const LEVEL: Record<QaLevel, { cls: string; label: string }> = {
  green: { cls: "bg-success-weak text-success-ink", label: "On track" },
  amber: { cls: "bg-amber-weak text-amber-ink", label: "Remind" },
  red: { cls: "bg-danger-weak text-danger", label: "Follow up" },
};
export const METRIC: Record<QaPeriodMetricKey, { title: string; hint: string; pct?: boolean }> = {
  planWeeks: {
    title: "Plan covers the school weeks",
    hint: "Share of the class's school weeks in the term with a unit of its plan running.",
    pct: true,
  },
  summative: {
    title: "Summative tasks",
    hint: "Summative tasks due in the term, per class.",
  },
  formativeRatio: {
    title: "Formative : summative",
    hint: "Formative tasks for each summative one.",
  },
  weeklyLoad: {
    title: "Learners' load per week",
    hint: "Per grade: the most summative tasks one learner has due in a week (week, learners).",
  },
  unitReview: {
    title: "Units reviewed before teaching",
    hint: "Units starting in the term with a comment (subject lead, coordinator) before they start.",
    pct: true,
  },
  gradedOnTime: {
    title: "Summative graded on time",
    hint: "Summative results graded within the set days of the due date.",
    pct: true,
  },
  mypCriteria: {
    title: "MYP: each criterion assessed",
    hint: "Each criterion of the subject assessed by a summative task this semester (missing ones listed).",
    pct: true,
  },
  gradebookComplete: {
    title: "Gradebook complete",
    hint: "Summative tasks already due, graded for the whole class.",
    pct: true,
  },
  reflection: {
    title: "Reflection after the unit",
    hint: "Units ended in the term with a reflection written.",
    pct: true,
  },
  parallel: {
    title: "Parallel classes alike",
    hint: "Per subject and grade: how far apart the classes' summative counts are.",
  },
};

export function QaPeriodView() {
  const { t } = useI18n();
  const s = useSignedIn();
  const [programme, setProgramme] = useState("");
  const [term, setTerm] = useState("");
  const [editing, setEditing] = useState(false);
  const q = useQuery({
    queryKey: ["school", "qa-period", programme, term],
    queryFn: () => platformApi.qaPeriod(s, { programme, term }),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const cur = v.terms.find((x) => x.id === v.term);
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">{t("QA by term")}</h2>
          <select
            className="rounded-ogc border border-border bg-surface px-2 py-1 text-sm"
            aria-label={t("Programme")}
            value={v.programme ?? ""}
            onChange={(e) => {
              setProgramme(e.target.value);
              setTerm("");
            }}
          >
            {v.programmes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            className="rounded-ogc border border-border bg-surface px-2 py-1 text-sm"
            aria-label={t("Term")}
            value={v.term ?? ""}
            onChange={(e) => setTerm(e.target.value)}
          >
            {v.terms.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label} ({x.from} → {x.to}){x.semester ? ` · ${t("semester")}` : ""}
              </option>
            ))}
          </select>
        </div>
        <p className="mt-2 text-sm text-muted">
          {t(
            "Measured per class with the evidence, to follow up; no teacher is scored or ranked. A semester (a term holding quarters) adds the semester's measures.",
          )}
        </p>
        <p className="mt-1 text-xs text-muted">
          {t("Thresholds: version {v}", { v: v.thresholds.version })}
          {cur ? ` · ${t("in force on {d}", { d: cur.from })}` : ""}
          {v.canSetThresholds ? (
            <button
              type="button"
              className="ml-2 font-semibold text-brand hover:underline"
              onClick={() => setEditing(!editing)}
            >
              {t("Set new thresholds")}
            </button>
          ) : null}
        </p>
        {v.versions.length ? (
          <p className="mt-1 text-xs text-muted">
            {v.versions
              .map(
                (x) =>
                  `${x.version} · ${t("from {d}", { d: x.from })}${x.current ? ` (${t("in force")})` : ""}`,
              )
              .join("; ")}
          </p>
        ) : null}
        {editing ? <ThresholdForm base={v.thresholds} onDone={() => setEditing(false)} /> : null}
      </Card>
      {!v.metrics.length ? (
        <EmptyState title="No term to measure yet." />
      ) : (
        v.metrics.map((m) => <MetricCard key={m.key} m={m} />)
      )}
    </div>
  );
}

function MetricCard({ m }: { m: QaPeriodMetric }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const meta = METRIC[m.key];
  const shown = all ? m.items : m.items.filter((i) => i.level === "red" || i.level === "amber");
  const value = (v: number | null) =>
    v === null
      ? "—"
      : meta.pct
        ? `${Math.round(v * 100)}%`
        : Number.isInteger(v)
          ? String(v)
          : v.toFixed(1);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{t(meta.title)}</h3>
        <span className="text-xs text-muted">
          {m.scope === "semester" ? t("§5.3 semester") : t("§5.2 term")}
        </span>
        <span className="ml-auto flex flex-wrap gap-1 text-xs">
          {(["red", "amber", "green"] as const).map((l) => (
            <span key={l} className={`rounded-full px-2 py-0.5 ${LEVEL[l].cls}`}>
              {t(LEVEL[l].label)} {m.counts[l]}
            </span>
          ))}
          {m.counts.none ? (
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-muted">
              {t("Not measured")} {m.counts.none}
            </span>
          ) : null}
        </span>
      </div>
      <p className="text-xs text-muted">{t(meta.hint)}</p>
      {shown.length ? (
        <table className="mt-2 w-full text-sm">
          <tbody>
            {shown.map((i) => (
              <tr key={i.id} className="border-t border-border">
                <td className="py-1 pr-3">
                  <span className="font-medium">{i.name}</span>
                  {i.teachers.length ? (
                    <span className="block text-xs text-muted">{i.teachers.join(", ")}</span>
                  ) : null}
                </td>
                <td className="py-1 pr-3 font-semibold">{value(i.value)}</td>
                <td className="py-1 pr-3 text-xs text-muted">{i.detail}</td>
                <td className="py-1 text-right">
                  {i.level ? (
                    <span className={`rounded-full px-2 py-0.5 text-xs ${LEVEL[i.level].cls}`}>
                      {t(LEVEL[i.level].label)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted">{t("Not measured")}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-2 text-sm text-muted">{t("Nothing to follow up.")}</p>
      )}
      {m.items.length ? (
        <button
          type="button"
          className="mt-2 text-xs font-semibold text-brand hover:underline"
          onClick={() => setAll(!all)}
        >
          {all ? t("Only what needs a follow-up") : t("Show all ({n})", { n: m.items.length })}
        </button>
      ) : null}
    </Card>
  );
}

type Range = { green: number; amber: number };
const RANGES: { key: keyof QaPeriodThresholds; label: string; pct?: boolean }[] = [
  { key: "planWeeks", label: "Plan covers the school weeks", pct: true },
  { key: "formativeRatio", label: "Formative : summative" },
  { key: "weeklyLoad", label: "Learners' load per week (at most)" },
  { key: "unitReview", label: "Units reviewed before teaching", pct: true },
  { key: "gradedOnTime", label: "Summative graded on time", pct: true },
  { key: "gradebookComplete", label: "Gradebook complete", pct: true },
  { key: "reflection", label: "Reflection after the unit", pct: true },
  { key: "parallel", label: "Parallel classes alike (at most apart)" },
];

function ThresholdForm({ base, onDone }: { base: QaPeriodThresholds; onDone: () => void }) {
  const { t } = useI18n();
  const save = useSchoolWrite();
  const qc = useQueryClient();
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const [version, setVersion] = useState("");
  const [from, setFrom] = useState(today);
  const [vals, setVals] = useState(base);
  useEffect(() => setVals(base), [base]);
  const setRange = (k: keyof QaPeriodThresholds, which: keyof Range, pct: boolean, x: string) =>
    setVals({
      ...vals,
      [k]: { ...(vals[k] as Range), [which]: pct ? Number(x) / 100 : Number(x) },
    });
  const num = "w-20 rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
  return (
    <div className="mt-3 space-y-2 rounded-ogc border border-border p-3 text-sm">
      <p className="text-xs text-muted">
        {t(
          "A new version applies to terms starting on or after its date; a version in force is never changed.",
        )}
      </p>
      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-1">
          {t("Version")}
          <input
            className="rounded-ogc border border-border bg-surface px-2 py-1 text-sm"
            maxLength={40}
            value={version}
            placeholder="2027-01-v1"
            onChange={(e) => setVersion(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-1">
          {t("In force from")}
          <input
            className="rounded-ogc border border-border bg-surface px-2 py-1 text-sm"
            type="date"
            min={today}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
      </div>
      <table>
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="pr-3" />
            <th className="pr-3">{t("On track")}</th>
            <th>{t("Remind")}</th>
          </tr>
        </thead>
        <tbody>
          {RANGES.map((r) => {
            const v = vals[r.key] as Range;
            return (
              <tr key={r.key}>
                <td className="pr-3">
                  {t(r.label)}
                  {r.pct ? " (%)" : ""}
                </td>
                {(["green", "amber"] as const).map((w) => (
                  <td key={w} className="pr-3">
                    <input
                      className={num}
                      type="number"
                      step="any"
                      min={0}
                      aria-label={`${t(r.label)} · ${t(w === "green" ? "On track" : "Remind")}`}
                      value={r.pct ? Math.round(v[w] * 100) : v[w]}
                      onChange={(e) => setRange(r.key, w, !!r.pct, e.target.value)}
                    />
                  </td>
                ))}
              </tr>
            );
          })}
          <tr>
            <td className="pr-3">{t("Summative tasks per term (at least)")}</td>
            <td>
              <input
                className={num}
                type="number"
                min={0}
                value={vals.summativeMin}
                onChange={(e) => setVals({ ...vals, summativeMin: Number(e.target.value) })}
              />
            </td>
          </tr>
          <tr>
            <td className="pr-3">{t("Days to grade after the due date")}</td>
            <td>
              <input
                className={num}
                type="number"
                min={1}
                value={vals.gradingDays}
                onChange={(e) => setVals({ ...vals, gradingDays: Number(e.target.value) })}
              />
            </td>
          </tr>
        </tbody>
      </table>
      <div className="flex items-center gap-2">
        <Button
          disabled={!version.trim() || save.isPending}
          onClick={() => {
            const { version: _v, ...rest } = vals;
            void _v;
            save.mutate(
              { path: "/qa/thresholds", body: { version: version.trim(), from, ...rest } },
              {
                onSuccess: async (r) => {
                  if (r.ok) {
                    await qc.invalidateQueries({ queryKey: ["school", "qa-period"] });
                    onDone();
                  }
                },
              },
            );
          }}
        >
          {t("Save the version")}
        </Button>
        <Problem r={save.data} />
      </div>
    </div>
  );
}
