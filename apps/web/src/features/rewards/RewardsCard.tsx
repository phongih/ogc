/*
 * Gamification card (learner + guardian), shared by the demo and the Platform. Owner decisions
 * 22/11: every reward comes from learning evidence and says which; XP + level, learning-day streak,
 * badges, a weekly class leaderboard. A guardian sees their child's rank only — never classmates'
 * names.
 */
import { useQuery } from "@tanstack/react-query";
import type { LearnerGamification } from "@ogc/contracts";
import { formatCenterDateTime } from "../../lib/centerTime";
import { Card, ProgressBar } from "../../ui";
import { useRewardsApi } from "./rewardsApi";
import { useI18n } from "../../i18n";

/** The evidence line in the learner's language: "Lesson 2 · completed" → "Lesson 2 · đã hoàn thành". */
export function evidenceText(e: string, t: (k: string, v?: Record<string, string | number>) => string): string {
  let m: RegExpExecArray | null;
  if ((m = /^(.*) · completed$/.exec(e))) return `${m[1]} · ${t("completed")}`;
  if ((m = /^(.*) · (scored|practice) (\d+)%$/.exec(e))) return `${m[1]} · ${t(m[2] === "scored" ? "quiz {pct}%" : "practice {pct}%", { pct: m[3]! })}`;
  if ((m = /^(.*) · approved by your teacher$/.exec(e))) return `${m[1]} · ${t("approved by your teacher")}`;
  if ((m = /^Reviewed (\d+) words$/.exec(e))) return t("Reviewed {n} words", { n: m[1]! });
  if ((m = /^Made up (.*) \((.*)\)$/.exec(e))) return t("Made up {unit} ({cls})", { unit: m[1]!, cls: m[2]! });
  return e;
}

export function useMyRewards() {
  const api = useRewardsApi();
  return useQuery({ queryKey: api.key, queryFn: () => api.mine() });
}

export function MyRewardsView({
  learnerId,
  guardian = false,
}: {
  learnerId?: string;
  guardian?: boolean;
}) {
  const q = useMyRewards();
  const g = (q.data ?? []).find((x) => !learnerId || x.learnerId === learnerId);
  if (!g) return null;
  return <RewardsCard g={g} guardian={guardian} />;
}

export function RewardsCard({ g, guardian }: { g: LearnerGamification; guardian: boolean }) {
  const { t, locale } = useI18n();
  const pct = Math.round((g.xpIntoLevel / g.levelSize) * 100);
  const heading = guardian ? t("Rewards · {name}", { name: g.displayName }) : t("Streak & rewards");
  return (
    <section aria-label={heading}>
      <h2 className="mb-1 text-lg font-medium">{heading}</h2>
      <p className="mb-3 text-xs text-muted">
        {t(
          "Earned only from learning evidence — completed work, practice scores, approved speaking, make-ups. Never for logging in.",
        )}
      </p>
      <Card className="space-y-4">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <p className="text-sm">
            <strong className="text-lg" data-testid="level">
              {t("Level {n}", { n: g.level })}
            </strong>{" "}
            · <span data-testid="xp">{g.xp} XP</span>
          </p>
          <p className="text-sm" data-testid="streak">
            <span aria-hidden="true">🔥</span>{" "}
            {g.streakDays > 0 ? (
              <>
                <strong>{t("{n}-day learning streak", { n: g.streakDays })}</strong>
                {g.activeToday ? "" : ` · ${t("learn today to keep it")}`}
              </>
            ) : (
              t("No streak yet — complete an activity today to start one")
            )}
          </p>
          <p className="text-sm text-muted">{t("{n} XP this week", { n: g.weeklyXp })}</p>
        </div>
        <div>
          <ProgressBar pct={pct} label={t("Level {n} progress", { n: g.level })} />
          <p className="mt-1 text-xs text-muted">
            {t("{a} / {b} XP to level {n}", { a: g.xpIntoLevel, b: g.levelSize, n: g.level + 1 })}
          </p>
        </div>

        <ul className="flex flex-wrap gap-2" aria-label={t("Badges")}>
          {g.badges.map((b) => (
            <li key={b.kind}>
              <span
                title={t(b.how)}
                aria-label={`${b.title} ${b.earned ? "(earned)" : `(locked — ${b.how})`}`}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${
                  b.earned ? "border-border bg-surface" : "border-border/50 text-muted opacity-60"
                }`}
              >
                <span aria-hidden="true">{b.icon}</span> {t(b.title)}
              </span>
            </li>
          ))}
        </ul>

        {g.recent.length > 0 ? (
          <div>
            <h3 className="mb-1 text-sm font-medium">{t("Recent rewards")}</h3>
            <ul className="space-y-1 text-sm" aria-label={t("Recent rewards")}>
              {g.recent.map((e, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2">
                  <span>
                    +{e.xp} XP · {evidenceText(e.evidence, t)}
                  </span>
                  <span className="text-xs text-muted">{formatCenterDateTime(e.at, locale)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {g.leaderboard ? (
          <div>
            <h3 className="mb-1 text-sm font-medium">
              {t("This week in {name}", { name: g.leaderboard.className })}
            </h3>
            {guardian ? (
              <p className="text-sm" data-testid="rank">
                {t("{name} is #{rank} of {size} this week ({xp} XP).", {
                  name: g.displayName,
                  rank: g.leaderboard.yourRank,
                  size: g.leaderboard.size,
                  xp: g.weeklyXp,
                })}
              </p>
            ) : (
              <>
                <ol className="space-y-1 text-sm" aria-label={t("Class leaderboard")}>
                  {g.leaderboard.top.map((r) => (
                    <li
                      key={`${r.rank}-${r.name}`}
                      className={`flex justify-between ${r.you ? "font-medium text-brand" : ""}`}
                    >
                      <span>
                        #{r.rank} {r.name}
                        {r.you ? ` (${t("you")})` : ""}
                      </span>
                      <span>{r.weeklyXp} XP</span>
                    </li>
                  ))}
                </ol>
                {g.leaderboard.top.some((r) => r.you) ? null : (
                  <p className="mt-1 text-sm" data-testid="rank">
                    {t("You are #{rank} of {size} ({xp} XP).", {
                      rank: g.leaderboard.yourRank,
                      size: g.leaderboard.size,
                      xp: g.weeklyXp,
                    })}
                  </p>
                )}
              </>
            )}
          </div>
        ) : null}
      </Card>
    </section>
  );
}
