/*
 * PB-4 (owner 23/12): a visitor who enquired about a FREE course learns it at once, without an
 * account. The enquiry gave this browser a study pass; the lessons come from the public API with
 * it, and progress (answers, scores) stays in this browser only — no XP, no learner record.
 * The screens are My Learning's (ClassCoursePlayerApi), over this browser-only adapter.
 */
import { useMemo, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  hideLessonAnswers,
  lessonPracticeScore,
  lessonQuizScore,
  type CourseCover,
  type MyClassCourse,
  type MyLessonView,
  type PublicLearnCourse,
} from "@ogc/contracts";
import { ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { API_BASE, platformApi } from "./client";
import {
  ClassCoursePlayerApiContext,
  type ClassCoursePlayerApi,
} from "../features/learner/classCoursePlayerApi";
import { ClassLessonView, MyClassCoursesView } from "../features/learner/ClassCoursesView";

// ── this browser's pass and progress ────────────────────────────────────────────────────────
const passKey = (slug: string, ref: string) => `ogc.pass.${slug}.${ref}`;
const progressKey = (slug: string, ref: string) => `ogc.learn.${slug}.${ref}`;
function getItem(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function setItem(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: the pass lives for this page only */
  }
}
export function studyPass(slug: string, ref: string): string | null {
  return getItem(passKey(slug, ref));
}
export function saveStudyPass(slug: string, ref: string, pass: string) {
  setItem(passKey(slug, ref), pass);
}

type Done = NonNullable<MyLessonView["completed"]>;
type Progress = Record<string, Done>;
export function loadProgress(slug: string, ref: string): Progress {
  try {
    const v = JSON.parse(getItem(progressKey(slug, ref)) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Progress) : {};
  } catch {
    return {};
  }
}

/** The browser-only player over a fetched course. Pure apart from localStorage. */
export function publicPlayer(slug: string, course: PublicLearnCourse): ClassCoursePlayerApi {
  const ref = course.ref;
  const cover: CourseCover | null = !course.cover
    ? null
    : course.cover.kind === "unsplash"
      ? (course.cover as unknown as CourseCover)
      : ({ kind: "image", imageId: "public" } as unknown as CourseCover);
  const mine = (): MyClassCourse => {
    const p = loadProgress(slug, ref);
    const lessons = course.lessons.map((l) => ({
      lessonId: l.id,
      title: l.title,
      completedAt: p[l.id]?.at ?? null,
      score: p[l.id]?.score ?? null,
    }));
    const done = lessons.filter((l) => l.completedAt).length;
    return {
      ref,
      className: "",
      cover,
      title: course.title,
      summary: course.summary,
      version: course.version,
      latestVersion: course.version,
      lessons,
      completedLessons: done,
      pct: lessons.length ? Math.round((done / lessons.length) * 100) : 0,
    };
  };
  return {
    key: ["public-learn", slug, ref],
    home: { to: `/showcase/${slug}/${ref}`, label: "Course page" },
    lessonPath: (r, id) =>
      `/showcase/${encodeURIComponent(slug)}/${encodeURIComponent(r)}/learn/${encodeURIComponent(id)}`,
    scoreNote: null,
    noXp: true,
    mine: async () => [mine()],
    lesson: async (_r, id) => {
      const index = course.lessons.findIndex((l) => l.id === id);
      const l = course.lessons[index];
      if (!l) return null;
      const completed = loadProgress(slug, ref)[id] ?? null;
      return {
        ref,
        version: course.version,
        lesson: completed ? l : hideLessonAnswers(l),
        index,
        total: course.lessons.length,
        completed,
      };
    },
    complete: async (_r, id, answers, reflections, speaking, practice, missions) => {
      const l = course.lessons.find((x) => x.id === id);
      if (!l) return { ok: false, reason: "not_found" };
      const score = lessonQuizScore(l, answers);
      const practiceScore = lessonPracticeScore(l, practice);
      const p = loadProgress(slug, ref);
      p[id] = {
        at: new Date().toISOString(),
        score,
        answers,
        reflections,
        speaking,
        practice,
        practiceScore,
        missions,
      };
      setItem(progressKey(slug, ref), JSON.stringify(p));
      return { ok: true, score, practiceScore };
    },
    onChanged: (qc) => qc.invalidateQueries({ queryKey: ["public-learn", slug, ref] }),
    imageUrl: async () =>
      `${API_BASE}/v1/public/showcase/${encodeURIComponent(slug)}/courses/${encodeURIComponent(ref)}/cover`,
  };
}

function PublicPlayer({ children }: { children: ReactNode }) {
  const t = useT();
  const { org = "", ref = "" } = useParams();
  const pass = studyPass(org, ref);
  const q = useQuery({
    queryKey: ["public-learn-course", org, ref, pass],
    queryFn: () => platformApi.publicLearn(org, ref, pass!),
    enabled: !!pass,
    staleTime: Infinity,
  });
  const api = useMemo(() => (q.data ? publicPlayer(org, q.data) : null), [org, q.data]);
  const back = `/showcase/${org}/${ref}`;
  if (!pass) return <Navigate to={back} replace />;
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError)
    return <ErrorState message="Could not load the course." onRetry={() => void q.refetch()} />;
  if (!api)
    return (
      <section className="mx-auto max-w-xl space-y-3 py-10 text-center">
        <p className="font-semibold">{t("This course is no longer open for free study.")}</p>
        <Link to={back} className="text-brand underline">
          {t("Back to the course")}
        </Link>
      </section>
    );
  return (
    <ClassCoursePlayerApiContext.Provider value={api}>
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link to={back} className="text-brand hover:underline">
            ← {t("Course page")}
          </Link>
          <span className="flex-1" />
          <span className="rounded-full bg-surface-2 px-3 py-1 text-xs text-muted">
            {t("Free study — your progress is kept on this device")}
          </span>
        </div>
        {children}
      </div>
    </ClassCoursePlayerApiContext.Provider>
  );
}

export function PublicLearnPage() {
  return (
    <PublicPlayer>
      <MyClassCoursesView heading="Your free course" />
    </PublicPlayer>
  );
}
export function PublicLessonPage() {
  return (
    <PublicPlayer>
      <ClassLessonView />
    </PublicPlayer>
  );
}
