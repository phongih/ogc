/*
 * Student Profile › Portfolio (SP-5a; a feed since PF-1, owner 30/12): the student's posts,
 * newest first by month — photos, videos, voice notes, files, links and reflections, from their
 * teachers and from the student. Each post says who it is shared with; a student's post waits for
 * a teacher; comments and hearts belong to this student's thread. Files are kept on the school's
 * Shared Drive and show through short signed links.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AtlLevel, PortfolioEvidence, PortfolioPost, PortfolioSettings } from "@ogc/contracts";
import { atlLevelText, atlSkillText } from "../atlText";
import { Button, Card, EmptyState, ErrorState, Spinner, StatTile } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";
import { Composer, INPUT, PostCard } from "./portfolioParts";

type Filter = "all" | "starred" | "photo" | "video" | "audio" | "file" | "link" | "reflection";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["starred", "★ Starred"],
  ["photo", "With photos"],
  ["video", "With videos"],
  ["audio", "With voice notes"],
  ["file", "With files"],
  ["link", "With links"],
  ["reflection", "Student reflections"],
];
const has = (p: PortfolioPost, f: Filter) =>
  f === "all" ||
  (f === "starred"
    ? p.starred
    : f === "reflection"
      ? p.authorRole === "learner"
      : p.media.some((m) => m.kind === f));

export function StudentPortfolioTab({ learnerId }: { learnerId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);
  const [settings, setSettings] = useState(false);
  const [byTarget, setByTarget] = useState(false);
  const q = useQuery({
    queryKey: ["portfolio", learnerId],
    queryFn: () => platformApi.portfolio(s, learnerId),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return <EmptyState title={t("The school has not opened the portfolio here.")} />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const refresh = () => qc.invalidateQueries({ queryKey: ["portfolio", learnerId] });
  const list = v.posts.filter((p) => has(p, filter));
  const months = new Map<string, PortfolioPost[]>();
  for (const p of list) {
    const m = p.onDate.slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), p]);
  }
  const media = (k: string) =>
    v.posts.reduce((a, p) => a + p.media.filter((m) => m.kind === k).length, 0);
  const waiting = v.posts.filter((p) => p.status === "pending").length;
  const canStar = v.viewer === "school" || (v.viewer === "learner" && v.canAdd);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
        <StatTile label={t("Posts")} value={v.posts.length} icon="book" tone="blue" />
        <StatTile
          label={t("Photos & videos")}
          value={media("photo") + media("video")}
          icon="star"
          tone="purple"
        />
        <StatTile
          label={t("Starred")}
          value={v.posts.filter((p) => p.starred).length}
          icon="star"
          tone="orange"
        />
        <StatTile
          label={t("Waiting for review")}
          value={waiting}
          icon="clock"
          tone={waiting ? "red" : "green"}
        />
      </div>

      <Card className="!p-3 sm:!p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto flex rounded-full border border-border p-0.5 text-sm">
            {(
              [
                [false, "Timeline"],
                [true, "By learning goal"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={l}
                type="button"
                aria-pressed={byTarget === k}
                onClick={() => setByTarget(k)}
                className={`rounded-full px-3 py-1 ${byTarget === k ? "bg-brand font-semibold text-white" : "text-muted"}`}
              >
                {t(l)}
              </button>
            ))}
          </span>
          {v.viewer === "school" ? (
            <Button variant="ghost" className="!py-1.5" onClick={() => setSettings(!settings)}>
              {t("Access")}
            </Button>
          ) : null}
          {v.canAdd && !adding ? (
            <Button className="!py-1.5" onClick={() => setAdding(true)}>
              {t(v.viewer === "learner" ? "+ Add to my portfolio" : "+ New post")}
            </Button>
          ) : null}
        </div>
        {byTarget ? <EvidenceView learnerId={learnerId} /> : null}
        <div
          className={`-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-1 ${byTarget ? "hidden" : ""}`}
        >
          {FILTERS.map(([k, l]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs ${
                filter === k
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {t(l)}
            </button>
          ))}
        </div>
        {settings ? <AccessSettings /> : null}
        {adding ? (
          <div className="mt-3">
            <Composer
              target={{ kind: "learner", learnerId, classes: v.classes }}
              asLearner={v.viewer === "learner"}
              storage={v.storage}
              defaults={v.defaults}
              onDone={() => {
                setAdding(false);
                void refresh();
              }}
            />
          </div>
        ) : null}
        {!v.posts.length && !adding ? (
          <div className="mt-3">
            <EmptyState title={t("The portfolio is empty.")} />
          </div>
        ) : null}
        <div className={`mt-3 space-y-5 ${byTarget ? "hidden" : ""}`}>
          {[...months.entries()].map(([m, posts]) => (
            <section key={m}>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                {new Date(`${m}-15T05:00:00Z`).toLocaleDateString(locale, {
                  month: "long",
                  year: "numeric",
                })}
              </h4>
              <ul className="space-y-3">
                {posts.map((p) => (
                  <PostCard key={p.id} p={p} onChanged={refresh} canStar={canStar} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Card>
      <p className="text-xs text-muted">
        {t(
          "Each post says who it is shared with. Files are kept on the school's Google Shared Drive, never in OGC's database; a removed post's files go to the Drive's trash.",
        )}
      </p>
    </div>
  );
}

const GROUP: Record<PortfolioEvidence["targets"][number]["target"], string> = {
  criterion: "Criteria",
  atl: "ATL skills",
  learner_profile: "Learner profile",
  core_outcome: "CAS / CE outcomes",
  unit: "Units",
  standard: "Standards",
};
/** PF-2: the posts grouped by what they show, the levels over time */
function EvidenceView({ learnerId }: { learnerId: string }) {
  const { t, locale, lang } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["portfolio-evidence", learnerId],
    queryFn: () => platformApi.portfolioEvidence(s, learnerId),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data?.targets.length)
    return (
      <p className="mt-3 text-sm text-muted">
        {t("No post is tagged with a criterion, a skill or an outcome yet.")}
      </p>
    );
  const kinds = [...new Set(q.data.targets.map((x) => x.target))];
  return (
    <div className="mt-3 space-y-4">
      {kinds.map((k) => (
        <section key={k}>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">
            {t(GROUP[k])}
          </h4>
          <ul className="mt-1 divide-y divide-border rounded-ogc border border-border">
            {q.data.targets
              .filter((x) => x.target === k)
              .map((x) => (
                <li key={x.targetId} className="flex flex-wrap items-start gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {x.target === "atl" ? atlSkillText(lang, x.targetId) : t(x.label)}
                    </span>
                    <span className="block text-xs text-muted">
                      {t("{n} posts", { n: x.items.length })}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {x.items.map((i) => (
                      <span
                        key={i.postId}
                        title={`${i.title} · ${new Date(`${i.onDate}T05:00:00Z`).toLocaleDateString(locale)}`}
                        className={`rounded-full px-2 py-0.5 text-[11px] ${i.levelLabel ? "bg-brand-weak text-brand-ink" : "bg-surface-2 text-muted"}`}
                      >
                        {new Date(`${i.onDate}T05:00:00Z`).toLocaleDateString(locale, {
                          day: "numeric",
                          month: "numeric",
                        })}
                        {i.levelLabel
                          ? ` · ${x.target === "atl" && i.level ? atlLevelText(lang, i.level as AtlLevel) : i.levelLabel}`
                          : ""}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function AccessSettings() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["portfolio-settings"],
    queryFn: () => platformApi.portfolioSettings(s),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return null;
  const st: PortfolioSettings = q.data;
  const save = async (p: PortfolioSettings["programmes"][number], change: object) => {
    await platformApi.savePortfolioSettings(s, {
      programmeId: p.id,
      studentAccess: p.studentAccess,
      parentAccess: p.parentAccess,
      shareStudents: p.shareStudents,
      shareFamilies: p.shareFamilies,
      ...change,
    });
    await qc.invalidateQueries({ queryKey: ["portfolio-settings"] });
    await qc.invalidateQueries({ queryKey: ["portfolio"] });
  };
  return (
    <div className="mt-3 overflow-x-auto rounded-ogc border border-border p-3">
      <h4 className="font-semibold">{t("Access by programme")}</h4>
      <table className="mt-2 w-full min-w-[34rem] text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1">{t("Programme")}</th>
            <th>{t("Students")}</th>
            <th>{t("Parents")}</th>
            <th>{t("New posts shared with")}</th>
          </tr>
        </thead>
        <tbody>
          {st.programmes.map((p) => (
            <tr key={p.id} className="border-t border-border">
              <td className="py-1">{p.name}</td>
              <td>
                <select
                  className={INPUT}
                  disabled={!st.canEdit}
                  value={p.studentAccess}
                  onChange={(e) => void save(p, { studentAccess: e.target.value })}
                >
                  <option value="full">{t("Post (a teacher reviews)")}</option>
                  <option value="read">{t("Read only")}</option>
                  <option value="none">{t("No access")}</option>
                </select>
              </td>
              <td>
                <select
                  className={INPUT}
                  disabled={!st.canEdit}
                  value={p.parentAccess}
                  onChange={(e) => void save(p, { parentAccess: e.target.value })}
                >
                  <option value="read">{t("Read and comment")}</option>
                  <option value="none">{t("No access")}</option>
                </select>
              </td>
              <td className="space-x-3 whitespace-nowrap">
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={!st.canEdit}
                    checked={p.shareStudents}
                    onChange={(e) => void save(p, { shareStudents: e.target.checked })}
                  />
                  {t("Student")}
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={!st.canEdit}
                    checked={p.shareFamilies}
                    onChange={(e) => void save(p, { shareFamilies: e.target.checked })}
                  />
                  {t("Family")}
                </label>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
