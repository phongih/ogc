/*
 * K12-3c (owner 28/12): a class's term grades — the teacher sets them, OGC suggests. Per learner:
 * a level per criterion (MYP 0–8, PYP's five levels), MYP's total /32 and its 1–7 grade by the
 * year's boundaries; DP a 1–7 grade; a comment. OGC's suggestion is the level met most often in
 * the term's (summative) results, never an average; the evidence shows on hover.
 */
import { ClassTermEvidence } from "./classTermEvidence";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { gradeFor, levelLabel, SCALE_RANGE } from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { ApiError, platformApi } from "../client";
import { useSignedIn } from "../App";

type Draft = { levels: Record<string, string>; grade: string; comment: string };
const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";

export function ClassTermGradesView({ classId }: { classId: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [term, setTerm] = useState("");
  const q = useQuery({
    queryKey: ["class-term-grades", classId, term],
    queryFn: () => platformApi.classTermGrades(s, classId, term),
    retry: false,
  });
  const v = q.data;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!v) return;
    setDrafts(
      Object.fromEntries(
        v.rows.map((r) => [
          r.learnerId,
          {
            levels: Object.fromEntries(
              Object.entries(r.levels).map(([c, x]) => [c, x.set === null ? "" : String(x.set)]),
            ),
            grade: r.grade.set ?? "",
            comment: r.comment ?? "",
          },
        ]),
      ),
    );
  }, [v]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 403)
    return (
      <EmptyState title="Only the class's teachers, its coordinator and the subject's Subject Lead see the gradebook." />
    );
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  if (!v.term) return <EmptyState title="The school year has no term yet." />;
  const myp = v.gradeScale === "myp";
  const dp = v.gradeScale === "dp";
  const set = (id: string, p: Partial<Draft>) =>
    setDrafts((x) => ({ ...x, [id]: { ...x[id]!, ...p } }));
  const useSuggestions = () =>
    setDrafts((x) =>
      Object.fromEntries(
        v.rows.map((r) => {
          const d = x[r.learnerId]!;
          if (r.state === "final") return [r.learnerId, d];
          const levels = { ...d.levels };
          for (const [c, l] of Object.entries(r.levels))
            if (levels[c] === "" && l.suggested !== null) levels[c] = String(l.suggested);
          return [
            r.learnerId,
            { ...d, levels, grade: d.grade || (dp ? (r.grade.suggested ?? "") : d.grade) },
          ];
        }),
      ),
    );
  const save = async (finalise: boolean) => {
    setBusy(true);
    setNote("");
    try {
      const rows = v.rows
        .filter((r) => r.state !== "final")
        .map((r) => {
          const d = drafts[r.learnerId]!;
          return {
            learnerId: r.learnerId,
            levels: Object.entries(d.levels)
              .filter(([, x]) => x !== "")
              .map(([code, x]) => ({ code, score: Number(x) })),
            ...(dp || !v.criteria.length ? { grade: d.grade.trim() || null } : {}),
            comment: d.comment.trim() || null,
          };
        })
        .filter((r) => r.levels.length || r.grade || r.comment);
      const r = await platformApi.setTermGrades(s, classId, {
        term: v.term!.id,
        rows,
        ...(finalise ? { finalise: true } : {}),
      });
      setNote(r.ok ? t(finalise ? "Term grades finalised" : "Saved as a draft") : t(r.reason));
      if (r.ok) await qc.invalidateQueries({ queryKey: ["class-term-grades", classId] });
    } finally {
      setBusy(false);
    }
  };
  const reopen = async (id: string) => {
    setBusy(true);
    try {
      await platformApi.setTermGrades(s, classId, { term: v.term!.id, reopen: [id] });
      await qc.invalidateQueries({ queryKey: ["class-term-grades", classId] });
    } finally {
      setBusy(false);
    }
  };
  const final = v.rows.filter((r) => r.state === "final").length;
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 className="font-semibold">{t("Term grades")}</h2>
            <p className="text-sm text-muted">
              {t(
                "You set each learner's term grade. OGC suggests the level met most often in the term's summative results (hover to see them); it never averages.",
              )}
              {myp && v.boundaries
                ? ` ${t("MYP: the four criteria's total /32 gives the 1–7 grade: {b}.", {
                    b: [...v.boundaries]
                      .sort((a, b) => a.min - b.min)
                      .map((x) => `${x.grade} ≥ ${x.min}`)
                      .join(", "),
                  })}`
                : ""}
            </p>
          </div>
          <select
            className={INPUT}
            aria-label={t("Term")}
            value={v.term.id}
            onChange={(e) => setTerm(e.target.value)}
          >
            {v.terms.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label} ({x.from} → {x.to})
              </option>
            ))}
          </select>
        </div>
        <p className="mt-2 text-xs text-muted">
          {t("{f} of {n} learners finalised", { f: final, n: v.rows.length })}
        </p>
      </Card>
      {!v.rows.length ? (
        <EmptyState title="No learner in the class." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="sticky left-0 z-10 min-w-44 bg-surface px-3 py-2">{t("Student")}</th>
                {v.criteria.map((c) => (
                  <th key={c.code} className="px-2 py-2 text-center" title={c.name}>
                    {c.code}
                  </th>
                ))}
                {myp ? <th className="px-2 py-2 text-center">{t("Total")}</th> : null}
                {myp || dp || !v.criteria.length ? (
                  <th className="px-2 py-2 text-center">{t("Grade (mark)")}</th>
                ) : null}
                <th className="px-2 py-2">{t("Comment")}</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => {
                const d = drafts[r.learnerId];
                if (!d) return null;
                const locked = r.state === "final";
                const vals = v.criteria.map((c) => d.levels[c.code]);
                const total =
                  myp && vals.length && vals.every((x) => x !== "" && x !== undefined)
                    ? vals.reduce((a, x) => a + Number(x), 0)
                    : null;
                return (
                  <tr key={r.learnerId} className="border-b border-border last:border-b-0">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-medium"
                    >
                      {r.name}
                      {locked ? (
                        <span className="ml-1 rounded-full bg-success-weak px-1.5 text-xs text-success-ink">
                          {t("final")}
                        </span>
                      ) : null}
                    </th>
                    {v.criteria.map((c) => {
                      const l = r.levels[c.code];
                      const rg = SCALE_RANGE[c.scale];
                      return (
                        <td key={c.code} className="px-2 py-2 text-center">
                          <select
                            className={INPUT}
                            disabled={locked}
                            aria-label={t("{code} for {name}", { code: c.code, name: r.name })}
                            value={d.levels[c.code] ?? ""}
                            onChange={(e) =>
                              set(r.learnerId, {
                                levels: { ...d.levels, [c.code]: e.target.value },
                              })
                            }
                          >
                            <option value="">—</option>
                            {Array.from({ length: rg.max - rg.min + 1 }, (_, i) => rg.min + i).map(
                              (n) => (
                                <option key={n} value={n}>
                                  {levelLabel(c.scale, n)}
                                </option>
                              ),
                            )}
                          </select>
                          {l?.suggested !== null && l?.suggested !== undefined ? (
                            <span
                              className="block text-xs text-muted"
                              title={l.evidence.map((e) => `${e.task}: ${e.score}`).join("\n")}
                            >
                              {t("suggested {l}", { l: levelLabel(c.scale, l.suggested) })} (
                              {l.evidence.length})
                            </span>
                          ) : null}
                        </td>
                      );
                    })}
                    {myp ? (
                      <td className="px-2 py-2 text-center font-semibold">{total ?? "—"}</td>
                    ) : null}
                    {myp ? (
                      <td className="px-2 py-2 text-center font-semibold text-success-ink">
                        {gradeFor(total, v.boundaries) ?? "—"}
                      </td>
                    ) : dp || !v.criteria.length ? (
                      <td className="px-2 py-2 text-center">
                        <input
                          className={`${INPUT} w-14 text-center`}
                          disabled={locked}
                          aria-label={t("Grade for {name}", { name: r.name })}
                          maxLength={12}
                          value={d.grade}
                          onChange={(e) => set(r.learnerId, { grade: e.target.value })}
                        />
                        {r.grade.suggested ? (
                          <span className="block text-xs text-muted">
                            {t("suggested {l}", { l: r.grade.suggested })}
                          </span>
                        ) : null}
                      </td>
                    ) : null}
                    <td className="px-2 py-2">
                      <input
                        className={`${INPUT} w-full min-w-48`}
                        disabled={locked}
                        aria-label={t("Comment for {name}", { name: r.name })}
                        maxLength={8000}
                        value={d.comment}
                        onChange={(e) => set(r.learnerId, { comment: e.target.value })}
                      />
                    </td>
                    <td className="px-2 py-2">
                      {locked ? (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void reopen(r.learnerId)}
                        >
                          {t("Reopen")}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" disabled={busy} onClick={useSuggestions}>
          {t("Fill in OGC's suggestions")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void save(false)}>
          {t("Save as a draft")}
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            if (window.confirm(t("Finalise these term grades? You can reopen a learner later.")))
              void save(true);
          }}
        >
          {t("Finalise")}
        </Button>
        {note ? (
          <span role="status" className="text-sm text-muted">
            {note}
          </span>
        ) : null}
      </div>
      <ClassTermEvidence classId={classId} termId={v.term.id} />
    </div>
  );
}
