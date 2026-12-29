/*
 * HB-1 (owner 29/12): a GDPT 2018 class's gradebook (THCS / THPT, TT 22/2021 as amended by
 * TT 89/2026). Per learner and semester: the regular assessments (ĐĐGtx), the mid-term and the
 * end-of-term ones — scores 0–10, or Đ / CĐ for a subject assessed by comment — and a comment.
 * OGC shows ĐTBmhk as it is typed, and the year's ĐTBmcn once both semesters are complete.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  gdptPass,
  gdptScore,
  gdptTermAverage,
  gdptTermPass,
  type GdptClassMarks,
} from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { platformApi } from "../client";
import { useSignedIn } from "../App";

type View = Extract<GdptClassMarks, { gdpt: true }>;
type Draft = { tx: string[]; gk: string; ck: string; comment: string };
const CELL = "w-14 rounded-ogc border border-border bg-surface px-1 py-0.5 text-center text-sm";

export function ClassGdptView({ v, onTerm }: { v: View; onTerm: (term: string) => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const n = v.txCount;
  useEffect(() => {
    setDrafts(
      Object.fromEntries(
        v.rows.map((r) => [
          r.learnerId,
          {
            tx: Array.from({ length: Math.max(n, r.tx.length) }, (_, i) => r.tx[i] ?? ""),
            gk: r.gk ?? "",
            ck: r.ck ?? "",
            comment: r.comment ?? "",
          },
        ]),
      ),
    );
    setDirty(new Set());
  }, [v, n]);
  const comment = v.assess === "comment";
  const valid = (m: string) => !m || (comment ? gdptPass(m) !== null : gdptScore(m) !== null);
  const edit = (id: string, d: Draft) => {
    setDrafts((x) => ({ ...x, [id]: d }));
    setDirty((x) => new Set(x).add(id));
  };
  const reasons: Record<string, string> = {
    score_0_10: "Scores are 0–10 with at most one decimal.",
    dat_chua_dat: "Use Đ or CĐ.",
    final: "A final row is reopened first.",
    not_allowed: "Only the class's teachers, the coordinator or the Subject Lead.",
  };
  const send = async (body: object) => {
    setBusy(true);
    const r = await platformApi.setGdptMarks(s, v.classId, "marks", {
      term: v.semester!.id,
      ...body,
    });
    setBusy(false);
    setNote(r.ok ? t("Saved.") : t(reasons[r.reason] ?? "Could not save: {r}", { r: r.reason }));
    if (r.ok) await qc.invalidateQueries({ queryKey: ["gdpt-marks", v.classId] });
  };
  const rowsOf = (ids: string[]) =>
    ids.map((id) => {
      const d = drafts[id]!;
      return {
        learnerId: id,
        tx: d.tx.filter((m) => m.trim() !== ""),
        gk: d.gk.trim() || null,
        ck: d.ck.trim() || null,
        comment: d.comment.trim() || null,
      };
    });
  const open = v.rows.filter((r) => r.state !== "final").map((r) => r.learnerId);
  const bad = [...dirty].some((id) => {
    const d = drafts[id];
    return d && ![...d.tx, d.gk, d.ck].every(valid);
  });
  const [mode, setMode] = useState({ assess: v.assess, txCount: v.txCount });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <h3 className="font-semibold">{t("GDPT gradebook")}</h3>
        <span className="text-xs text-muted">
          {v.subject} ·{" "}
          {comment ? t("assessed by comment (Đ / CĐ)") : t("assessed by score (0–10)")} ·{" "}
          {t("{n} regular assessments a semester", { n })}
        </span>
        <select
          className="ml-auto rounded-ogc border border-border bg-surface px-2 py-1 text-sm"
          aria-label={t("Semester")}
          value={v.semester?.id ?? ""}
          onChange={(e) => onTerm(e.target.value)}
        >
          {v.semesters.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </div>
      {v.canMode ? (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted">
            {t("How this subject is assessed")}
          </summary>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <select
              aria-label={t("Assessed by")}
              className="rounded-ogc border border-border bg-surface px-2 py-1"
              value={mode.assess}
              onChange={(e) => setMode({ ...mode, assess: e.target.value as "score" | "comment" })}
            >
              <option value="score">{t("Score (0–10)")}</option>
              <option value="comment">{t("Comment (Đ / CĐ)")}</option>
            </select>
            <select
              aria-label={t("Regular assessments a semester")}
              className="rounded-ogc border border-border bg-surface px-2 py-1"
              value={mode.txCount}
              onChange={(e) => setMode({ ...mode, txCount: Number(e.target.value) })}
            >
              <option value={2}>{t("2 (up to 35 periods a year)")}</option>
              <option value={3}>{t("3 (36–70 periods)")}</option>
              <option value={4}>{t("4 (over 70 periods)")}</option>
            </select>
            <Button
              variant="ghost"
              onClick={async () => {
                const r = await platformApi.setGdptMarks(s, v.classId, "mode", mode);
                setNote(
                  r.ok
                    ? t("Saved.")
                    : r.reason === "has_marks"
                      ? t("Marks are already given this year: the way of assessing cannot change.")
                      : t("Could not save: {r}", { r: r.reason }),
                );
                if (r.ok) await qc.invalidateQueries({ queryKey: ["gdpt-marks", v.classId] });
              }}
            >
              {t("Save")}
            </Button>
          </div>
        </details>
      ) : null}
      {!v.semester ? (
        <p className="mt-2 text-sm text-muted">{t("The school year has no semesters yet.")}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 pr-2 text-left">{t("Student")}</th>
                {Array.from({ length: n }, (_, i) => (
                  <th key={i} className="px-1">
                    {t("Reg. {i}", { i: i + 1 })}
                  </th>
                ))}
                <th className="px-1">{t("Mid-term")}</th>
                <th className="px-1">{t("End of term")}</th>
                <th className="px-1">{comment ? t("Semester") : t("Semester avg.")}</th>
                <th className="px-1">{t("Whole year")}</th>
                <th className="px-1 text-left">{t("Subject comment")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => {
                const d = drafts[r.learnerId];
                if (!d) return null;
                const final = r.state === "final";
                const tx = d.tx.slice(0, Math.max(n, d.tx.filter(Boolean).length));
                const full = tx.filter((m) => m.trim()).length >= n;
                const live = !full
                  ? null
                  : comment
                    ? gdptTermPass(
                        tx.filter((m) => m.trim()),
                        d.gk || null,
                        d.ck || null,
                      )
                    : gdptTermAverage(
                        tx.filter((m) => m.trim()),
                        d.gk || null,
                        d.ck || null,
                      );
                const cell = (val: string, on: (x: string) => void, label: string) =>
                  comment ? (
                    <select
                      aria-label={label}
                      disabled={final}
                      className={CELL}
                      value={val ? (gdptPass(val) ? "Đ" : "CĐ") : ""}
                      onChange={(e) => on(e.target.value)}
                    >
                      <option value="" />
                      <option value="Đ">Đ</option>
                      <option value="CĐ">CĐ</option>
                    </select>
                  ) : (
                    <input
                      aria-label={label}
                      disabled={final}
                      inputMode="decimal"
                      className={`${CELL} ${valid(val) ? "" : "border-danger"}`}
                      value={val}
                      onChange={(e) => on(e.target.value)}
                    />
                  );
                return (
                  <tr key={r.learnerId} className="border-t border-border">
                    <td className="py-1 pr-2">{r.name}</td>
                    {tx.map((m, i) => (
                      <td key={i} className="px-1 text-center">
                        {cell(
                          m,
                          (x) => {
                            const next = [...d.tx];
                            next[i] = x;
                            edit(r.learnerId, { ...d, tx: next });
                          },
                          `${r.name} ${t("Reg. {i}", { i: i + 1 })}`,
                        )}
                      </td>
                    ))}
                    <td className="px-1 text-center">
                      {cell(
                        d.gk,
                        (x) => edit(r.learnerId, { ...d, gk: x }),
                        `${r.name} ${t("Mid-term")}`,
                      )}
                    </td>
                    <td className="px-1 text-center">
                      {cell(
                        d.ck,
                        (x) => edit(r.learnerId, { ...d, ck: x }),
                        `${r.name} ${t("End of term")}`,
                      )}
                    </td>
                    <td className="px-1 text-center font-semibold">
                      {live === null
                        ? "—"
                        : typeof live === "number"
                          ? live.toFixed(1)
                          : live
                            ? "Đ"
                            : "CĐ"}
                    </td>
                    <td className="px-1 text-center text-muted">
                      {!r.year
                        ? "—"
                        : r.year.assess === "score"
                          ? r.year.avg?.toFixed(1)
                          : r.year.pass
                            ? "Đ"
                            : "CĐ"}
                    </td>
                    <td className="px-1">
                      <input
                        aria-label={`${r.name} ${t("Subject comment")}`}
                        disabled={final}
                        maxLength={2000}
                        className="w-full min-w-40 rounded-ogc border border-border bg-surface px-2 py-0.5 text-sm"
                        value={d.comment}
                        onChange={(e) => edit(r.learnerId, { ...d, comment: e.target.value })}
                      />
                    </td>
                    <td className="px-1 text-xs">
                      {final ? (
                        <button
                          type="button"
                          className="text-muted underline"
                          onClick={() => void send({ rows: [], reopen: [r.learnerId] })}
                        >
                          {t("Reopen")}
                        </button>
                      ) : r.state === "draft" ? (
                        <span className="text-muted">{t("Draft")}</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              disabled={busy || !dirty.size || bad}
              onClick={() => void send({ rows: rowsOf([...dirty]) })}
            >
              {t("Save draft")}
            </Button>
            <Button
              disabled={busy || !open.length || bad}
              onClick={() => void send({ rows: rowsOf(open), finalise: true })}
            >
              {t("Finalise {n} rows", { n: open.length })}
            </Button>
            {bad ? (
              <span className="text-xs text-danger">
                {comment ? t("Use Đ or CĐ.") : t("Scores are 0–10 with at most one decimal.")}
              </span>
            ) : null}
            {note ? (
              <span role="status" className="text-xs text-muted">
                {note}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </Card>
  );
}

/** the GDPT gradebook of a class ({ gdpt: false } when it is not a THCS / THPT GDPT class) */
export function useGdptMarks(classId: string, term = "") {
  const s = useSignedIn();
  return useQuery({
    queryKey: ["gdpt-marks", classId, term],
    queryFn: () => platformApi.gdptMarks(s, classId, term),
    retry: false,
  });
}

export function ClassGdptTab({ classId }: { classId: string }) {
  const [term, setTerm] = useState("");
  const q = useGdptMarks(classId, term);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data || !q.data.gdpt)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  return <ClassGdptView v={q.data} onTerm={setTerm} />;
}
