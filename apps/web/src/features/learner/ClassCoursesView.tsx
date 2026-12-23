/*
 * My Learning — the OGC course linked to the learner's class (Course Studio, owner 22/11), and one
 * lesson of it. The learner stays on the version they started; they answer every quiz and
 * reflection, then complete the lesson (answers show only after completion; reflections are kept,
 * never scored). Shared by the demo (mock) and the Platform (API) through ClassCoursePlayerApi.
 */
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CourseBlock, MyClassCourse } from "@ogc/contracts";
import { Button, Chip, EmptyState, ErrorState, ProgressBar, Spinner } from "../../ui";
import { DueChip, DueReminder } from "./due";
import { LessonView, type Interaction } from "../studio/BlockView";
import { Refused } from "../studio/CourseEditorView";
import { useClassCoursePlayerApi } from "./classCoursePlayerApi";
import { Mascot } from "./Mascot";
import { useT } from "../../i18n";

/** A course's cover for learners (library images through the player API). */
function LearnerCover({ cover, className = "", children }: { cover: MyClassCourse["cover"]; className?: string; children?: ReactNode }) {
  const t = useT();
  const api = useClassCoursePlayerApi();
  const img = useQuery({
    queryKey: ["media-image", cover?.kind === "image" ? cover.imageId : null],
    queryFn: () => api.imageUrl!((cover as { imageId: string }).imageId),
    enabled: cover?.kind === "image" && !!api.imageUrl,
    staleTime: Infinity,
  });
  const src = cover?.kind === "unsplash" ? cover.url : img.data;
  return (
    <div
      className={`relative overflow-hidden ${src ? "" : "bg-gradient-to-br from-[#7cc8f5] via-[#8f9dff] to-[#c79bff]"} ${className}`}
      style={cover?.kind === "unsplash" && cover.color ? { backgroundColor: cover.color } : undefined}
    >
      {src ? <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
      {cover?.kind === "unsplash" ? (
        <span className="absolute bottom-1.5 right-2 max-w-[70%] truncate rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-white/90">
          {t("Photo by {name} on Unsplash", { name: cover.author.name })}
        </span>
      ) : null}
      {children}
    </div>
  );
}

/** The lessons of a course as stepping stones: ✓ done, the next one glowing. */
function LessonStones({ c, current }: { c: MyClassCourse; current?: string }) {
  const t = useT();
  const api = useClassCoursePlayerApi();
  const next = c.lessons.find((l) => !l.completedAt)?.lessonId;
  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-2" aria-label={t("Lesson list")}>
      {c.lessons.map((l, i) => {
        const done = !!l.completedAt;
        const here = current === l.lessonId;
        return (
          <li key={l.lessonId} className="flex items-center gap-1">
            {i > 0 ? <span aria-hidden="true" className="tracking-[0.2em] text-muted">····</span> : null}
            <Link
              to={api.lessonPath(c.ref, l.lessonId)}
              aria-current={here ? "page" : undefined}
              aria-label={`${i + 1}. ${l.title}`}
              className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-semibold transition ${here ? "ogc-learn-card bg-surface" : "bg-surface hover:bg-surface-2"}`}
            >
              <span
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-success text-white" : next === l.lessonId ? "ogc-stone-next bg-brand text-brand-fg" : "bg-surface-2 text-muted ring-1 ring-border"}`}
              >
                {done ? "✓" : i + 1}
              </span>
              <span className="max-w-[12rem] truncate">{i + 1}. {l.title}</span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

export function MyClassCoursesView({ heading }: { heading?: string } = {}) {
  const t = useT();
  const api = useClassCoursePlayerApi();
  const q = useQuery({ queryKey: [...api.key, "mine"], queryFn: () => api.mine() });
  if (!q.data || q.data.length === 0) return null;
  return (
    <section aria-label={t("Class courses")} className="space-y-4">
      <DueReminder courses={q.data} />
      <h2 className="font-brand text-xl font-bold">{t(heading ?? (q.data.length > 1 ? "Your courses" : "Your class course"))}</h2>
      <div className="grid gap-5 lg:grid-cols-2">
        {q.data.map((c) => {
          const next = c.lessons.find((l) => !l.completedAt) ?? null;
          const go = next ?? c.lessons[0];
          return (
            <article key={c.ref} className="ogc-learn-card overflow-hidden rounded-[1.75rem] bg-surface">
              <LearnerCover cover={c.cover} className="h-36 sm:h-44">
                <span className="absolute left-3 top-3 rounded-full bg-white/90 px-3 py-1 text-xs font-bold text-[#0b1f4b] shadow">
                  {t("{n}/{total} lessons", { n: c.completedLessons, total: c.lessons.length })}
                </span>
              </LearnerCover>
              <div className="space-y-3 p-5">
                <div>
                  <h3 className="font-brand text-xl font-bold leading-tight">{c.title}</h3>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {c.className ? <Chip icon="users">{c.className}</Chip> : null}
                    {c.assigned && !c.className ? <Chip tone="info">{t("Given to you")}</Chip> : null}
                    <DueChip c={c} />
                    <span className="self-center text-xs text-muted">{t("version {v}", { v: c.version })}</span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <ProgressBar pct={c.pct} label={t("{title} progress", { title: c.title })} />
                  </div>
                  <span className="text-sm font-bold tabular-nums">{c.pct}%</span>
                </div>
                <p className="sr-only">{t("{n} of {total} lessons done", { n: c.completedLessons, total: c.lessons.length })}</p>
                <LessonStones c={c} />
                {c.latestVersion > c.version ? (
                  <p className="text-xs text-muted">
                    {t("a newer version (v{latest}) exists — you continue on v{v}", { latest: c.latestVersion, v: c.version })}
                  </p>
                ) : null}
                {go ? (
                  <Link
                    to={api.lessonPath(c.ref, go.lessonId)}
                    className="inline-flex items-center gap-2 rounded-full bg-success px-6 py-2.5 font-brand text-sm font-bold text-white shadow-[0_4px_0_0_rgba(0,0,0,0.18)] transition hover:brightness-105"
                  >
                    {t(!next ? "Review again" : c.completedLessons > 0 ? "Continue" : "Let's go")} →
                  </Link>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

const CHEERS = ["Take your time. What do you think?", "Read it carefully, then go on.", "You are doing great!"];

/** A lesson in steps: a heading starts a new step; a lesson with no headings goes block by block. */
export function stepsOf(blocks: CourseBlock[]): CourseBlock[][] {
  if (blocks.length === 0) return [[]];
  const out: CourseBlock[][] = [];
  for (const b of blocks) {
    if (b.kind === "heading" || out.length === 0) out.push([b]);
    else out[out.length - 1]!.push(b);
  }
  if (out.length === 1 && blocks.length > 2) return blocks.map((b) => [b]);
  // a heading alone on a step is shown with what follows it
  const merged: CourseBlock[][] = [];
  for (let i = 0; i < out.length; i++) {
    const s = out[i]!;
    if (s.length === 1 && s[0]!.kind === "heading" && i + 1 < out.length) out[i + 1] = [...s, ...out[i + 1]!];
    else merged.push(s);
  }
  return merged;
}

export function ClassLessonView() {
  const t = useT();
  const { ref = "", lessonId = "" } = useParams();
  const api = useClassCoursePlayerApi();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [...api.key, "lesson", ref, lessonId],
    queryFn: () => api.lesson(ref, lessonId),
  });
  const course = useQuery({ queryKey: [...api.key, "mine"], queryFn: () => api.mine() });
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [reflections, setReflections] = useState<Record<string, string>>({});
  const [speaking, setSpeaking] = useState<Record<string, number[]>>({});
  const [retry, setRetry] = useState<Record<string, number[]>>({});
  const [practice, setPractice] = useState<Record<string, number[]>>({});
  const [missions, setMissions] = useState<Record<string, { done: boolean; note: string }>>({});
  const [missionAgain, setMissionAgain] = useState<Record<string, string>>({});
  // C-5: one step at a time (or the whole page), remembered on this device
  const [whole, setWhole] = useState(() => {
    try {
      return window.localStorage.getItem("ogc.lesson.view") === "page";
    } catch {
      return false;
    }
  });
  const [stepAt, setStepAt] = useState(0);
  const toggleWhole = () =>
    setWhole((w) => {
      try {
        window.localStorage.setItem("ogc.lesson.view", w ? "steps" : "page");
      } catch {
        /* no storage (Zalo Mini App): kept for this visit */
      }
      return !w;
    });
  const done = useMutation({
    mutationFn: () => {
      // a Time Detective left untouched is answered in the order it was shown
      const all = { ...practice };
      for (const b of q.data?.lesson.blocks ?? [])
        if (b.kind === "time_detective" && !all[b.id]) all[b.id] = b.events.map((_, i) => i);
      // only the missions the learner ticked are sent: an unticked one is refused (fail-closed)
      const did: Record<string, string> = {};
      for (const [id, m] of Object.entries(missions)) if (m.done) did[id] = m.note;
      return api.complete(ref, lessonId, answers, reflections, speaking, all, did);
    },
    onSuccess: () => api.onChanged(qc),
  });
  const again = useMutation({
    mutationFn: (blockId: string) =>
      api.retrySpeaking!(ref, lessonId, blockId, retry[blockId] ?? []),
    onSuccess: async (r, blockId) => {
      if (r.ok) setRetry((x) => ({ ...x, [blockId]: [] }));
      await api.onChanged(qc);
    },
  });
  const resend = useMutation({
    mutationFn: (blockId: string) =>
      api.retryMission!(ref, lessonId, blockId, missionAgain[blockId] ?? ""),
    onSuccess: async (r, blockId) => {
      if (r.ok) setMissionAgain((x) => ({ ...x, [blockId]: "" }));
      await api.onChanged(qc);
    },
  });
  const choose = (set: typeof setSpeaking, blockId: string) => (turn: number, option: number) =>
    set((x) => {
      const next = [...(x[blockId] ?? [])];
      next[turn] = option;
      return { ...x, [blockId]: next };
    });
  if (q.isLoading) return <Spinner label="Loading the lesson" />;
  if (q.isError)
    return <ErrorState message="Could not load the lesson." onRetry={() => q.refetch()} />;
  if (!q.data)
    return <EmptyState title="Lesson not found" hint="It is not part of your class course." />;
  const v = q.data;
  const c = v.completed;
  const io = (b: CourseBlock): Interaction | undefined => {
    if (b.kind === "quiz")
      return c
        ? { answer: c.answers[b.id], revealed: true }
        : { answer: answers[b.id], onAnswer: (i) => setAnswers((a) => ({ ...a, [b.id]: i })) };
    if (b.kind === "reflection")
      return c
        ? { reflection: c.reflections[b.id] ?? "" }
        : {
            reflection: reflections[b.id] ?? "",
            onReflection: (t) => setReflections((r) => ({ ...r, [b.id]: t })),
          };
    if (b.kind === "practice" || b.kind === "eagle_match" || b.kind === "time_detective")
      return c
        ? { practice: c.practice?.[b.id] ?? [], revealed: true }
        : {
            practice:
              practice[b.id] ?? (b.kind === "time_detective" ? b.events.map((_, i) => i) : []),
            onPractice: (x) => setPractice((p) => ({ ...p, [b.id]: x })),
          };
    // flip cards and book pages are read, not answered: interactive, with nothing to record
    if (b.kind === "vocab" || b.kind === "book_page") return {};
    if (b.kind === "mission_box") {
      const attempt = v.missions?.find((a) => a.blockId === b.id) ?? null;
      if (!c)
        return {
          mission: missions[b.id] ?? { done: false, note: "" },
          onMission: (m) => setMissions((x) => ({ ...x, [b.id]: m })),
        };
      if (attempt?.status === "returned" && api.retryMission)
        return {
          mission: { done: true, note: missionAgain[b.id] ?? "" },
          onMission: (m) => setMissionAgain((x) => ({ ...x, [b.id]: m.note })),
          missionAttempt: attempt,
        };
      return {
        mission: { done: true, note: c.missions?.[b.id] ?? attempt?.note ?? "" },
        missionAttempt: attempt,
      };
    }
    if (b.kind === "speaking") {
      const attempt = v.speaking?.find((a) => a.blockId === b.id) ?? null;
      if (!c) return { choices: speaking[b.id] ?? [], onChoose: choose(setSpeaking, b.id) };
      if (attempt?.status === "returned" && api.retrySpeaking)
        return { choices: retry[b.id] ?? [], onChoose: choose(setRetry, b.id), attempt };
      return { choices: c.speaking?.[b.id] ?? attempt?.choices ?? [], revealed: true, attempt };
    }
    return undefined;
  };
  const returned = c
    ? (v.speaking ?? []).filter((a) => a.status === "returned" && api.retrySpeaking)
    : [];
  const sendAgain = c
    ? (v.missions ?? []).filter((a) => a.status === "returned" && api.retryMission)
    : [];
  const mine = course.data?.find((x) => x.ref === ref);
  const nextId = mine?.lessons[v.index + 1]?.lessonId;
  const steps = stepsOf(v.lesson.blocks);
  const at = Math.min(stepAt, steps.length - 1);
  const last = at >= steps.length - 1;
  const shown = whole ? v.lesson.blocks : (steps[at] ?? []);
  const answeredHere = shown.some((b) => answers[b.id] !== undefined || (practice[b.id]?.length ?? 0) > 0);
  const say = c
    ? t("Wonderful! You finished this lesson.")
    : at === 0 && !whole
      ? t("Hi, explorer! Ready for a new discovery?")
      : last || whole
        ? t("Almost there! Press Complete lesson when you are ready.")
        : answeredHere
          ? t("Nice thinking! Keep exploring!")
          : t(CHEERS[at % CHEERS.length]!);
  const mood = c ? "celebrating" : at === 0 && !whole ? "welcome" : answeredHere ? "encouraging" : "thinking";
  const keepSay = !c && (last || whole);
  const completeBar = c ? null : (
    <div className="flex flex-wrap items-center gap-2">
      <Button className="!bg-success !px-6 font-brand" onClick={() => done.mutate()} disabled={done.isPending}>
        {t("Complete lesson")}
      </Button>
      <Refused r={done.data} />
    </div>
  );
  return (
    <section className="ogc-learn-sky space-y-5 rounded-[2rem] p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={api.home.to} className="rounded-full bg-surface px-4 py-1.5 text-sm font-semibold shadow-sm hover:bg-surface-2">
          ← {t(api.home.label)}
        </Link>
        <span className="flex-1" />
        <span className="text-xs text-muted">{t("version {v}", { v: v.version })}</span>
      </div>
      <header className="space-y-3">
        <p className="font-brand text-sm font-semibold text-success">{mine?.title ?? ref}</p>
        <h1 className="font-brand text-3xl font-extrabold leading-tight sm:text-4xl">{v.lesson.title}</h1>
        <p className="sr-only">{t("lesson {n} of {total}", { n: v.index + 1, total: v.total })}</p>
        {mine ? <LessonStones c={mine} current={lessonId} /> : null}
      </header>
      {c ? (
        <div className="ogc-linked rounded-2xl border-2 px-4 py-3 text-sm" data-testid="lesson-done">
          <span className="font-bold">{t("Lesson completed")}</span>
          {c.score !== null
            ? ` · ${t("quiz {pct}%", { pct: c.score })}${api.scoreNote ? ` (${t(api.scoreNote)})` : ""}`
            : ""}
          {c.practiceScore !== undefined && c.practiceScore !== null
            ? ` · ${api.noXp ? t("practice {pct}%", { pct: c.practiceScore }) : t("practice {pct}% (XP only, not your skill profile)", { pct: c.practiceScore })}`
            : ""}
          .
        </div>
      ) : null}

      <div className="ogc-learn-card rounded-[1.75rem] bg-surface p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {!whole && steps.length > 1 ? (
            <div className="flex items-center gap-1.5" aria-label={t("Step {n} of {total}", { n: at + 1, total: steps.length })}>
              {steps.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={t("Step {n}", { n: i + 1 })}
                  aria-current={i === at ? "step" : undefined}
                  onClick={() => setStepAt(i)}
                  className={`h-3.5 w-3.5 rounded-full border-2 transition ${i === at ? "border-[#0b1f4b] bg-amber" : i < at ? "border-success bg-success" : "border-[#0b1f4b]/50 bg-surface"}`}
                />
              ))}
            </div>
          ) : null}
          <span className="flex-1" />
          {steps.length > 1 ? (
            <button type="button" onClick={toggleWhole} className="rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold hover:bg-brand-weak">
              {t(whole ? "One step at a time" : "See the whole page")}
            </button>
          ) : null}
        </div>
        <div className="grid gap-5 md:grid-cols-[1fr_13rem] md:items-start">
          <div className="min-w-0 rounded-2xl border-2 border-border p-4 sm:p-5">
            <LessonView blocks={shown} io={io} />
          </div>
          <div className="order-first md:order-none md:sticky md:top-4">
            <div className="md:hidden">
              <Mascot say={say} mood={mood} keepSay={keepSay} compact />
            </div>
            <div className="hidden md:block">
              <Mascot say={say} mood={mood} keepSay={keepSay} />
            </div>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!whole && steps.length > 1 ? (
            <Button variant="ghost" className="!border-2 !border-[#0b1f4b]/70 !px-6" disabled={at === 0} onClick={() => setStepAt(at - 1)}>
              {t("Back")}
            </Button>
          ) : null}
          <span className="flex-1" />
          {!whole && !last ? (
            <Button className="!bg-success !px-7 font-brand" onClick={() => setStepAt(at + 1)}>
              {t(at === 0 ? "Let's go" : "Next")}
            </Button>
          ) : completeBar ? (
            completeBar
          ) : c && nextId ? (
            <Link to={api.lessonPath(ref, nextId)} className="rounded-full bg-success px-6 py-2.5 font-brand text-sm font-bold text-white">
              {t("Next lesson")} →
            </Link>
          ) : null}
        </div>
      </div>

      {returned.map((a) => (
        <div key={a.blockId} className="flex items-center gap-2">
          <Button
            onClick={() => again.mutate(a.blockId)}
            disabled={again.isPending}
            aria-label={`Send the rehearsal again (${a.blockId})`}
          >
            {t("Send the rehearsal again")}
          </Button>
          <Refused r={again.data} />
        </div>
      ))}
      {sendAgain.map((a) => (
        <div key={a.blockId} className="flex items-center gap-2">
          <Button
            onClick={() => resend.mutate(a.blockId)}
            disabled={resend.isPending}
            aria-label={`Send the mission again (${a.blockId})`}
          >
            {t("Send the mission again")}
          </Button>
          <Refused r={resend.data} />
        </div>
      ))}
    </section>
  );
}
