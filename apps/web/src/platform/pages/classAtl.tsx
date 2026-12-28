/*
 * RC-3a (owner 28/12): a class's ATL for a report period — the teacher picks 1–2 of IB's ATL
 * skill clusters and records each learner's level, novice … expert. The report card shows them.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ATL_CLUSTERS, ATL_LEVELS, type AtlLevel, type AtlSkill } from "@ogc/contracts";
import { atlCategoryText, atlLevelText, atlSkillText } from "../atlText";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { ApiError, platformApi } from "../client";
import { useSignedIn } from "../App";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";

export function ClassAtlView({ classId }: { classId: string }) {
  const { t, lang } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [period, setPeriod] = useState("");
  const q = useQuery({
    queryKey: ["class-atl", classId, period],
    queryFn: () => platformApi.classAtl(s, classId, period),
    retry: false,
  });
  const [skills, setSkills] = useState<AtlSkill[]>([]);
  const [levels, setLevels] = useState<Record<string, Partial<Record<AtlSkill, AtlLevel | null>>>>(
    {},
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    setSkills(q.data.skills);
    setLevels(Object.fromEntries(q.data.learners.map((l) => [l.id, { ...l.levels }])));
    setMsg(null);
  }, [q.data]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 403)
    return (
      <EmptyState title="The class's teachers, the coordinator and the subject lead record ATL." />
    );
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  if (!v.periods.length)
    return <EmptyState title="No report period yet: the academic manager sets them." />;
  const toggle = (k: AtlSkill) =>
    setSkills(
      skills.includes(k)
        ? skills.filter((x) => x !== k)
        : skills.length < 2
          ? [...skills, k]
          : skills,
    );
  const save = async () => {
    setBusy(true);
    const body = {
      periodId: v.periodId,
      skills,
      levels: v.learners.flatMap((l) =>
        skills.map((k) => ({ learnerId: l.id, skill: k, level: levels[l.id]?.[k] ?? null })),
      ),
    };
    const r = await platformApi.setClassAtl(s, classId, body);
    setBusy(false);
    setMsg(r.ok ? t("Saved.") : t("Could not save: {r}", { r: r.reason }));
    if (r.ok) await qc.invalidateQueries({ queryKey: ["class-atl", classId] });
  };
  return (
    <div className="space-y-4">
      <Card>
        <h3 className="font-semibold">{t("Approaches to learning (ATL)")}</h3>
        <p className="text-sm text-muted">
          {t(
            "For each report period, choose one or two ATL skills for the class and record each learner's level. The report card shows them.",
          )}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <select
            className={INPUT}
            aria-label={t("Report period")}
            value={v.periodId ?? ""}
            onChange={(e) => setPeriod(e.target.value)}
          >
            {v.periods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} · {p.termLabel}
              </option>
            ))}
          </select>
          {v.released ? (
            <span className="text-xs text-amber-ink">
              {t("Cards of this period are released: a change needs a reissue.")}
            </span>
          ) : null}
        </div>
        <div
          className="mt-3 flex flex-wrap gap-2"
          role="group"
          aria-label={t("ATL skills (up to 2)")}
        >
          {ATL_CLUSTERS.map((c) => (
            <label
              key={c.code}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
                skills.includes(c.code) ? "border-brand bg-brand-weak" : "border-border"
              }`}
            >
              <input
                type="checkbox"
                checked={skills.includes(c.code)}
                disabled={!skills.includes(c.code) && skills.length >= 2}
                onChange={() => toggle(c.code)}
              />
              {atlSkillText(lang, c.code)}{" "}
              <span className="text-xs text-muted">· {atlCategoryText(lang, c.category)}</span>
            </label>
          ))}
        </div>
      </Card>
      {skills.length && v.learners.length ? (
        <Card>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-1">{t("Learner")}</th>
                {skills.map((k) => (
                  <th key={k} className="py-1">
                    {atlSkillText(lang, k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.learners.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <td className="py-1 pr-3">{l.name}</td>
                  {skills.map((k) => (
                    <td key={k} className="py-1 pr-3">
                      <select
                        className={INPUT}
                        aria-label={`${l.name} · ${atlSkillText(lang, k)}`}
                        value={levels[l.id]?.[k] ?? ""}
                        onChange={(e) =>
                          setLevels({
                            ...levels,
                            [l.id]: {
                              ...levels[l.id],
                              [k]: (e.target.value || null) as AtlLevel | null,
                            },
                          })
                        }
                      >
                        <option value="">—</option>
                        {ATL_LEVELS.map((x) => (
                          <option key={x} value={x}>
                            {atlLevelText(lang, x)}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      <div className="flex items-center gap-3">
        <Button disabled={busy} onClick={() => void save()}>
          {t("Save ATL")}
        </Button>
        {msg ? (
          <span role="status" className="text-sm text-muted">
            {msg}
          </span>
        ) : null}
      </div>
    </div>
  );
}
