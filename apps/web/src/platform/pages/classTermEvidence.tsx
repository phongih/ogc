/*
 * PF-2 (owner 30/12): under a class's term grades, each student's portfolio evidence of the term
 * (the class's posts, or posts tagged with the subject's criteria or the class's units) with the
 * levels set at the post; the teacher picks up to three for the report card, which shows those
 * shared with families.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { REPORT_EVIDENCE_MAX } from "@ogc/contracts";
import { Card } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { TagChips } from "./portfolioParts";

export function ClassTermEvidence({ classId, termId }: { classId: string; termId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["class-portfolio-evidence", classId, termId],
    queryFn: () => platformApi.classPortfolioEvidence(s, classId, termId),
    retry: false,
  });
  if (!q.data || !q.data.term) return null;
  const v = q.data;
  const withAny = v.learners.filter((l) => l.posts.length).length;
  const save = async (learnerId: string, postIds: string[]) => {
    const r = await platformApi.setClassPortfolioEvidence(s, {
      classId,
      termId: v.term!.id,
      learnerId,
      postIds,
    });
    setMsg(r.ok ? null : t("Could not save: {r}", { r: t(r.reason) }));
    if (r.ok)
      await qc.invalidateQueries({ queryKey: ["class-portfolio-evidence", classId, termId] });
  };
  return (
    <Card>
      <h3 className="font-semibold">{t("Portfolio evidence for the report card")}</h3>
      <p className="text-sm text-muted">
        {t(
          "Posts of this term on each student: the class's, or tagged with the subject's criteria or the class's units, with the levels set at the post. Choose up to {n} for the report card; it shows those shared with families.",
          { n: REPORT_EVIDENCE_MAX },
        )}
      </p>
      <p className="mt-1 text-xs text-muted">
        {t("{a} of {b} students have evidence this term", { a: withAny, b: v.learners.length })}
      </p>
      {msg ? <p className="mt-1 text-xs text-danger">{msg}</p> : null}
      <ul className="mt-2 divide-y divide-border">
        {v.learners.map((l) => (
          <li key={l.learnerId} className="py-2">
            <button
              type="button"
              className="flex w-full items-center gap-2 text-left text-sm"
              aria-expanded={open === l.learnerId}
              onClick={() => setOpen(open === l.learnerId ? null : l.learnerId)}
            >
              <span className="min-w-0 flex-1 truncate font-medium">{l.name}</span>
              <span className="text-xs text-muted">
                {t("{n} posts", { n: l.posts.length })}
                {l.chosen.length ? ` · ${t("{n} on the report card", { n: l.chosen.length })}` : ""}
              </span>
              <span aria-hidden className="text-muted">
                {open === l.learnerId ? "▴" : "▾"}
              </span>
            </button>
            {open === l.learnerId ? (
              <ul className="mt-2 space-y-2">
                {!l.posts.length ? (
                  <li className="text-xs text-muted">{t("No post this term.")}</li>
                ) : null}
                {l.posts.map((p) => {
                  const on = l.chosen.includes(p.id);
                  const full = !on && l.chosen.length >= REPORT_EVIDENCE_MAX;
                  return (
                    <li key={p.id} className="rounded-ogc border border-border p-2 text-sm">
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={!v.canEdit || full}
                          aria-label={t("On the report card: {p}", { p: p.title })}
                          onChange={() =>
                            void save(
                              l.learnerId,
                              on ? l.chosen.filter((x) => x !== p.id) : [...l.chosen, p.id],
                            )
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{p.title}</span>
                          <span className="text-xs text-muted">
                            {" "}
                            · {new Date(`${p.onDate}T05:00:00Z`).toLocaleDateString(locale)}
                          </span>
                          {!p.shareFamilies ? (
                            <span className="ml-1 rounded-full bg-amber-weak px-1.5 text-[11px] text-amber-ink">
                              {t("not shared with families: not printed")}
                            </span>
                          ) : null}
                        </span>
                      </label>
                      {p.tags.length ? (
                        <div className="mt-1 pl-6">
                          <TagChips tags={p.tags} />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
