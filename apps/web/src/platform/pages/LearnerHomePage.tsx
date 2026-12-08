/*
 * Learner Home on the Platform (OGC-ADR-044, L2-1). The learner's landing: one place that
 * pulls together what already exists on the Platform API — skill mastery (/v1/me/skills),
 * gamification (/v1/me/rewards) and the learner's class-courses (/v1/me/class-courses) — in
 * the OGC v2 design language. Synthetic / staging only.
 *
 * L2-1 shows mastery + a "continue learning" hero + progress + courses from REAL endpoints.
 * The Today's-mission (next-action) and the prerequisite journey come in L2-2 / L2-3 once
 * their compute is ported server-side; this page has no placeholders for them.
 */
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ALL_SKILLS, skillLabel } from "@ogc/contracts";
import { confidenceWord, masteryWord } from "../../features/learning/intelligence/friendly";
import { Button, Card, EmptyState, ErrorState, PageHeader, ProgressBar, ProgressRing, Spinner, StatTile } from "../../ui";
import { platformApi } from "../client";
import { useSignedIn } from "../App";

export function LearnerHomePage() {
  const s = useSignedIn();
  const skills = useQuery({ queryKey: ["my-skills", s.principalId], queryFn: () => platformApi.mySkills(s) });
  const rewards = useQuery({ queryKey: ["my-rewards", s.principalId], queryFn: () => platformApi.myRewards(s) });
  const courses = useQuery({ queryKey: ["my-class-courses", s.principalId], queryFn: () => platformApi.myClassCourses(s) });
  const confidence = useQuery({ queryKey: ["my-confidence", s.principalId], queryFn: () => platformApi.myConfidence(s) });

  if (skills.isLoading || courses.isLoading) return <Spinner label="Loading your learning" />;
  if (skills.isError) return <ErrorState message="Could not load your learning." onRetry={() => skills.refetch()} />;

  const first = (s.displayName || "there").split(" ")[0];
  const game = rewards.data?.[0];
  const list = courses.data ?? [];
  const overall = list.length ? Math.round(list.reduce((a, c) => a + c.pct, 0) / list.length) : 0;
  const inProgress = list.filter((c) => c.pct > 0 && c.pct < 100);
  const next = inProgress.sort((a, b) => b.pct - a.pct)[0] ?? list.find((c) => c.pct < 100) ?? list[0];
  const resumeLesson = next?.lessons.find((l) => !l.completedAt)?.lessonId ?? next?.lessons[0]?.lessonId;

  return (
    <section className="space-y-7">
      <PageHeader
        title={`Chào buổi sáng, ${first} 👋`}
        subtitle={`${skills.data ? `CEFR ${skills.data.cefrBand} · ` : ""}synthetic demo`}
      />

      {/* Hero — continue learning (today's mission arrives in L2-3). */}
      <div className="grid gap-4 md:grid-cols-[1.7fr_1fr]">
        {next ? (
          <div className="relative overflow-hidden rounded-ogc-lg bg-gradient-to-br from-brand to-brand-700 p-6 text-white shadow-[0_24px_50px_-22px_rgba(30,60,140,0.55)]">
            <p className="text-sm/none opacity-90">Continue learning</p>
            <h2 className="mt-3 text-2xl font-bold">{next.title}</h2>
            <p className="mt-1 text-sm opacity-90">
              {next.className} · {next.completedLessons}/{next.lessons.length} lessons · {next.pct}%
            </p>
            <div className="mt-4 h-2 w-full max-w-sm overflow-hidden rounded-full bg-white/25">
              <div className="h-full rounded-full bg-white" style={{ width: `${next.pct}%` }} />
            </div>
            <div className="mt-5">
              <Link
                to={resumeLesson ? `/my-courses/${next.ref}/${resumeLesson}` : `/my-courses`}
                className="inline-flex items-center justify-center rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-brand-ink hover:bg-white/90"
              >
                {next.pct > 0 ? "Resume learning" : "Start learning"}
              </Link>
            </div>
            <div className="pointer-events-none absolute -bottom-16 -right-12 h-56 w-56 rounded-full border-[26px] border-white/10" aria-hidden="true" />
          </div>
        ) : (
          <Card>
            <p className="font-medium">You&apos;re all caught up — nice work.</p>
            <p className="mt-1 text-sm text-muted">New class-courses will appear here when your teacher opens them.</p>
          </Card>
        )}

        <div className="flex flex-col gap-4">
          <Card className="flex items-center gap-4">
            <ProgressRing pct={overall} label="Overall learning progress" />
            <div>
              <p className="font-semibold">Overall progress</p>
              <p className="mt-0.5 text-sm text-muted">
                {list.length} course{list.length === 1 ? "" : "s"} · {inProgress.length} in progress
              </p>
            </div>
          </Card>
          {game ? (
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 flex-none place-items-center rounded-xl bg-amber-weak text-2xl" aria-hidden="true">🔥</span>
              <div>
                <p className="font-semibold">{game.streakDays}-day streak</p>
                <p className="mt-0.5 text-sm text-muted">{game.activeToday ? "You practiced today — keep it going." : "Practice today to keep your streak."}</p>
              </div>
            </Card>
          ) : null}
        </div>
      </div>

      {game ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label="Day streak" value={game.streakDays} />
          <StatTile label="Points" value={game.xp} />
          <StatTile label="Level" value={game.level} hint={`${game.xpIntoLevel}/${game.levelSize} XP`} />
          <StatTile label="Courses" value={list.length} />
        </div>
      ) : null}

      {skills.data ? (
        <div>
          <h2 className="mb-3 text-lg font-semibold">How you&apos;re doing</h2>
          <Card className="space-y-4" aria-label="Skill mastery">
            <p className="text-sm text-muted">In plain language — the raw score stays small.</p>
            <ul className="space-y-3" aria-label="Skill mastery">
              {ALL_SKILLS.map((sk) => {
                const m = skills.data!.skills[sk];
                const conf = confidence.data?.skills[sk];
                return (
                  <li key={sk}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="font-medium">{skillLabel(sk)}</span>
                      <span className="text-right">
                        <span className="font-semibold">{masteryWord(m.level)}</span>
                        {conf ? <span className="text-muted"> · {confidenceWord(conf.band)}</span> : null}
                        <span className="ml-1 text-xs text-muted opacity-70">({m.level})</span>
                      </span>
                    </div>
                    <ProgressBar pct={m.level} label={`${skillLabel(sk)} mastery ${m.level} percent`} className="mt-2" />
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      ) : null}

      <div>
        <h2 className="mb-3 text-lg font-semibold">Your courses</h2>
        {list.length === 0 ? (
          <EmptyState title="No class-courses yet" hint="Your teacher opens these for your class." />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {list.map((c) => {
              const lesson = c.lessons.find((l) => !l.completedAt)?.lessonId ?? c.lessons[0]?.lessonId;
              return (
                <li key={c.ref}>
                  <Card>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-semibold">{c.title}</h3>
                        <p className="text-sm text-muted">{c.className}</p>
                      </div>
                      <span className="font-bold text-brand">{c.pct}%</span>
                    </div>
                    <ProgressBar pct={c.pct} className="mt-2" />
                    <div className="mt-3 flex gap-2">
                      <Link to={lesson ? `/my-courses/${c.ref}/${lesson}` : `/my-courses`}>
                        <Button variant="ghost">Resume</Button>
                      </Link>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
