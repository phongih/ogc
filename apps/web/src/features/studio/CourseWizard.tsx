/*
 * The course wizard (owner 20/12): a teacher builds a course in four steps — about the course,
 * its lessons, quick content pasted per lesson, review — then opens the editor or sends it for
 * review. The course is a real draft from step 1 (saved on every step), so the wizard can be left
 * and resumed on any device. Starting points: a lesson template, blank, or a copy of a published
 * course. Shared by the demo and the Platform through CourseStudioApi.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AUTHORING_LIMITS, contentIssue, type AuthoredCourseDetail, type AuthoringResult, type CourseContent } from "@ogc/contracts";
import { Button, Card, ErrorState, PageHeader, Spinner } from "../../ui";
import { levelOf, SchoolPlacePicker, useSchoolOptions, type PlaceChoice } from "./SchoolPlace";
import { useT } from "../../i18n";
import { useCourseStudioApi } from "./courseStudioApi";
import { ImportLessons, importSummary } from "./ImportLessons";
import type { ImportResult } from "./importKit";
import {
  TEMPLATES,
  cloneContent,
  composeSummary,
  fillLesson,
  parseQuestions,
  parseText,
  parseVocab,
  shapeLessons,
  splitSummary,
  type TemplateId,
} from "./courseWizardKit";

const STEPS = ["About the course", "Lessons", "Quick content", "Review & create"] as const;
const input = "w-full rounded-ogc border border-border bg-surface px-3 py-2";
const memoKey = (ref: string) => `ogc.courseWizard.${ref}`;
const remember = (ref: string, v: { template: TemplateId }) => {
  try {
    localStorage.setItem(memoKey(ref), JSON.stringify(v));
  } catch {
    /* private mode */
  }
};
const recall = (ref: string): { template: TemplateId } => {
  try {
    const v = JSON.parse(localStorage.getItem(memoKey(ref)) ?? "null") as { template?: TemplateId } | null;
    return { template: v?.template ?? "standard" };
  } catch {
    return { template: "standard" };
  }
};

function Stepper({ at }: { at: number }) {
  const t = useT();
  return (
    <ol className="mb-5 flex flex-wrap gap-2 text-sm" aria-label={t("Steps")}>
      {STEPS.map((s, i) => (
        <li
          key={s}
          aria-current={i + 1 === at ? "step" : undefined}
          className={`flex items-center gap-2 rounded-full px-3 py-1 ${i + 1 === at ? "bg-brand text-brand-fg" : i + 1 < at ? "bg-brand-weak text-brand-ink" : "bg-surface-2 text-muted"}`}
        >
          <span className="font-semibold tabular-nums">{i + 1}</span>
          {t(s)}
        </li>
      ))}
    </ol>
  );
}

function Problem({ r }: { r: AuthoringResult | string | undefined | null }) {
  const t = useT();
  if (!r) return null;
  const text = typeof r === "string" ? r : r.ok ? null : `${t(r.reason === "conflict" ? "Someone saved a newer draft — reload the page." : "Could not save")}${r.detail ? `: ${r.detail}` : ""}`;
  return text ? (
    <p role="alert" className="mt-3 rounded-ogc bg-danger-weak px-3 py-2 text-sm text-danger">
      {text}
    </p>
  ) : null;
}

/** Step 1: about the course and where it starts from. Creates the draft on "Next". */
function AboutStep({ base, course }: { base: string; course: AuthoredCourseDetail | null }) {
  const t = useT();
  const api = useCourseStudioApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const prev = course ? splitSummary(course.draft.summary) : { description: "", audience: "" };
  const [title, setTitle] = useState(course?.draft.title ?? "");
  const [level, setLevel] = useState(course?.draft.level ?? "");
  // K12-CS: a K-12 school picks the subject and grade instead of a level
  const school = useSchoolOptions();
  const [place, setPlace] = useState<PlaceChoice | null>(
    course?.school ? { subject: course.school.subjectId, grade: course.school.gradeId } : null,
  );
  const pick = (p: PlaceChoice | null) => {
    setPlace(p);
    if (school) setLevel(p ? levelOf(school, p) : "");
  };
  const [description, setDescription] = useState(prev.description);
  const [audience, setAudience] = useState(prev.audience);
  const [start, setStart] = useState<"template" | "copy" | "file">("template");
  const [file, setFile] = useState<{ r: ImportResult; name: string } | null>(null);
  const [template, setTemplate] = useState<TemplateId>(course ? recall(course.ref).template : "standard");
  const [source, setSource] = useState("");
  const list = useQuery({ queryKey: [...api.key, "list"], queryFn: () => api.list(), enabled: !course });
  const published = (list.data?.courses ?? []).filter((c) => c.publishedVersion);
  const go = useMutation({
    mutationFn: async (): Promise<AuthoringResult | string> => {
      const summary = composeSummary(description, audience);
      let ref = course?.ref;
      if (!ref) {
        const r = await api.create(title.trim(), level.trim(), place ?? undefined);
        if (!r.ok || !r.ref) return r;
        ref = r.ref;
      }
      if (course && school && api.school) {
        const was = course.school ? `${course.school.subjectId}|${course.school.gradeId}` : "";
        const now = place ? `${place.subject}|${place.grade}` : "";
        if (was !== now) await api.school.setPlace(ref, place);
      }
      const d = await api.get(ref);
      if (!d) return t("Could not load the course.");
      let content: CourseContent = { ...d.draft, title: title.trim(), level: level.trim(), summary };
      if (!course && start === "copy" && source) {
        const src = await api.get(source);
        const v = src?.versions[0]?.content;
        if (!v) return t("Could not read that course.");
        content = cloneContent(v, title.trim(), level.trim(), summary);
      }
      if (!course && start === "file" && file) content = { ...content, lessons: file.r.lessons };
      const s = await api.saveDraft(ref, content, d.draftRevision);
      if (!s.ok) return s;
      remember(ref, { template });
      void api.onChanged(qc);
      nav(`${base}/new/${ref}?step=2`);
      return s;
    },
  });
  const ready = title.trim().length >= 3 && !!level.trim() && (course || start === "template" || (start === "copy" && !!source) || (start === "file" && !!file));
  return (
    <Card>
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("Course name")}</span>
          <input className={input} value={title} maxLength={AUTHORING_LIMITS.title} autoFocus onChange={(e) => setTitle(e.target.value)} />
        </label>
        {school ? null : (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t("Level")}</span>
            <input className={input} value={level} maxLength={20} placeholder="A2, B1, IELTS…" onChange={(e) => setLevel(e.target.value)} />
          </label>
        )}
      </div>
      {school ? (
        <div className="mt-3 flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("Subject and grade")}</span>
          <SchoolPlacePicker options={school} value={place} onChange={pick} className={input} />
        </div>
      ) : null}
      <label className="mt-3 flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("What learners will be able to do")}</span>
        <textarea className={input} rows={3} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="mt-3 flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("Who it is for")}</span>
        <input className={input} value={audience} maxLength={90} placeholder={t("e.g. children 8–10, beginners")} onChange={(e) => setAudience(e.target.value)} />
      </label>
      {!course ? (
        <fieldset className="mt-4 space-y-2 text-sm">
          <legend className="mb-1 font-medium">{t("Start from")}</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="start" checked={start === "template"} onChange={() => setStart("template")} />
            {t("A lesson template")}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="start" checked={start === "copy"} onChange={() => setStart("copy")} disabled={published.length === 0} />
            {t("A copy of a published course")}
            {published.length === 0 ? <span className="text-xs text-muted">({t("none yet")})</span> : null}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="start" checked={start === "file"} onChange={() => setStart("file")} />
            {t("My lesson file (Word, Excel, CSV, PowerPoint)")}
          </label>
          {start === "file" ? (
            <div className="rounded-ogc border border-border p-3">
              <ImportLessons
                onResult={(r, name) => {
                  setFile({ r, name });
                  if (!title.trim()) setTitle(name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, AUTHORING_LIMITS.title));
                }}
              />
              {file ? (
                <p role="status" className="mt-2 rounded-ogc bg-success-weak px-3 py-2 text-success-ink">
                  {file.name}: {importSummary(t, file.r)}
                </p>
              ) : null}
            </div>
          ) : null}
          {start === "copy" ? (
            <select className={input} value={source} onChange={(e) => setSource(e.target.value)} aria-label={t("Course to copy")}>
              <option value="">{t("— choose —")}</option>
              {published.map((c) => (
                <option key={c.ref} value={c.ref}>
                  {c.title} · {c.level} · {c.ref}
                </option>
              ))}
            </select>
          ) : null}
        </fieldset>
      ) : null}
      {start === "template" || course ? (
        <fieldset className="mt-4 grid gap-2 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-medium">{t("Lesson template (for new lessons)")}</legend>
          {TEMPLATES.map((x) => (
            <label key={x.id} className={`cursor-pointer rounded-ogc border p-3 text-sm ${template === x.id ? "border-brand bg-brand-weak" : "border-border"}`}>
              <input type="radio" name="template" className="sr-only" checked={template === x.id} onChange={() => setTemplate(x.id)} />
              <span className="font-semibold">{t(x.label)}</span>
              <span className="block text-xs text-muted">{t(x.description)}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <Problem r={go.data && (typeof go.data === "string" || !go.data.ok) ? go.data : null} />
      <div className="mt-4 flex justify-end">
        <Button disabled={!ready || go.isPending} onClick={() => go.mutate()}>
          {go.isPending ? t("Saving…") : t("Next")}
        </Button>
      </div>
    </Card>
  );
}

/** Save the whole draft, then move to a step. */
function useSave(course: AuthoredCourseDetail, base: string) {
  const api = useCourseStudioApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  return useMutation({
    mutationFn: async (v: { content: CourseContent; next?: number }) => {
      const r = await api.saveDraft(course.ref, v.content, course.draftRevision);
      if (r.ok) {
        await qc.invalidateQueries({ queryKey: [...api.key, "wizard", course.ref] });
        void api.onChanged(qc);
        if (v.next) nav(`${base}/new/${course.ref}?step=${v.next}`);
      }
      return r;
    },
  });
}

function LessonsStep({ base, course }: { base: string; course: AuthoredCourseDetail }) {
  const t = useT();
  const template = recall(course.ref).template;
  const [titles, setTitles] = useState<string[]>(() =>
    course.draft.lessons.length > 1 || course.draft.lessons[0]?.blocks.length
      ? course.draft.lessons.map((l) => l.title)
      : Array.from({ length: 4 }, (_, i) => `Lesson ${i + 1}`),
  );
  const save = useSave(course, base);
  const setCount = (n: number) => {
    const k = Math.min(AUTHORING_LIMITS.lessons, Math.max(1, Math.round(n) || 1));
    setTitles(k <= titles.length ? titles.slice(0, k) : [...titles, ...Array.from({ length: k - titles.length }, (_, i) => `Lesson ${titles.length + i + 1}`)]);
  };
  const dropping = course.draft.lessons.slice(titles.length).filter((l) => l.blocks.length).length;
  return (
    <Card>
      <label className="flex items-center gap-3 text-sm">
        <span className="font-medium">{t("Number of lessons")}</span>
        <input className={`${input} w-24`} type="number" min={1} max={AUTHORING_LIMITS.lessons} value={titles.length} onChange={(e) => setCount(Number(e.target.value))} />
        <span className="text-xs text-muted">{t("New lessons use the template: {name}", { name: t(TEMPLATES.find((x) => x.id === template)!.label) })}</span>
      </label>
      <ol className="mt-4 space-y-2">
        {titles.map((x, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="w-6 text-right text-sm tabular-nums text-muted">{i + 1}</span>
            <input
              className={input}
              aria-label={t("Lesson {n} title", { n: i + 1 })}
              value={x}
              maxLength={AUTHORING_LIMITS.title}
              onChange={(e) => setTitles(titles.map((y, j) => (j === i ? e.target.value : y)))}
            />
          </li>
        ))}
      </ol>
      {dropping ? <p className="mt-3 text-sm text-amber-ink">{t("{n} lessons with content will be removed.", { n: dropping })}</p> : null}
      <Problem r={save.data && !save.data.ok ? save.data : null} />
      <div className="mt-4 flex justify-between">
        <Link to={`${base}/new/${course.ref}?step=1`} className="text-sm text-brand underline">
          {t("Back")}
        </Link>
        <Button
          disabled={save.isPending || titles.some((x) => !x.trim())}
          onClick={() => save.mutate({ content: { ...course.draft, lessons: shapeLessons(course.draft.lessons, titles.map((x) => x.trim()), template) }, next: 3 })}
        >
          {save.isPending ? t("Saving…") : t("Next")}
        </Button>
      </div>
    </Card>
  );
}

function QuickStep({ base, course }: { base: string; course: AuthoredCourseDetail }) {
  const t = useT();
  const [at, setAt] = useState(0);
  const [vocab, setVocab] = useState("");
  const [qs, setQs] = useState("");
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const save = useSave(course, base);
  const lesson = course.draft.lessons[at];
  useEffect(() => setNote(null), [at]);
  if (!lesson) return null;
  const v = parseVocab(vocab);
  const q = parseQuestions(qs);
  const p = parseText(text);
  const nothing = !v.cards.length && !q.questions.length && !p.length;
  const apply = () => {
    const lessons = course.draft.lessons.map((l, i) => (i === at ? fillLesson(l, { cards: v.cards, questions: q.questions, paragraphs: p }) : l));
    save.mutate(
      { content: { ...course.draft, lessons } },
      {
        onSuccess: (r) => {
          if (!r.ok) return;
          setNote(t("Added to “{lesson}”: {v} words, {q} questions, {p} text blocks.", { lesson: lesson.title, v: v.cards.length, q: q.questions.length, p: p.length }));
          setVocab("");
          setQs("");
          setText("");
        },
      },
    );
  };
  const box = (label: string, hint: string, value: string, set: (s: string) => void, rows: number, placeholder: string) => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{t(label)}</span>
      <textarea className={`${input} font-mono text-xs`} rows={rows} value={value} placeholder={placeholder} onChange={(e) => set(e.target.value)} />
      <span className="text-xs text-muted">{t(hint)}</span>
    </label>
  );
  return (
    <Card>
      <div role="tablist" aria-label={t("Lessons")} className="mb-4 flex flex-wrap gap-1.5">
        {course.draft.lessons.map((l, i) => (
          <button
            key={l.id}
            type="button"
            role="tab"
            aria-selected={i === at}
            onClick={() => setAt(i)}
            className={`rounded-full border px-3 py-1 text-sm ${i === at ? "border-brand bg-brand-weak font-semibold text-brand-ink" : "border-border"}`}
          >
            {i + 1}. {l.title}
          </button>
        ))}
      </div>
      <p className="mb-3 text-sm text-muted">{t("Paste what you already have; each box becomes blocks in this lesson. Anything can be edited later in the editor.")}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {box("Vocabulary", "One word per line: word - meaning - example (example optional).", vocab, setVocab, 7, "apple - quả táo - I eat an apple.\nbanana - quả chuối")}
        {box("Multiple-choice questions", "A blank line between questions; the first line is the question; mark the right answer with *.", qs, setQs, 7, "What colour is the sky?\n*blue\ngreen\nred")}
      </div>
      <div className="mt-4">{box("Text or reading", "Paragraphs separated by a blank line.", text, setText, 4, "")}</div>
      <p className="mt-3 text-sm">
        {t("Ready to add: {v} words, {q} questions, {p} text blocks.", { v: v.cards.length, q: q.questions.length, p: p.length })}
        {v.skipped ? <span className="ml-2 text-amber-ink">{t("{n} vocabulary lines without a meaning were skipped.", { n: v.skipped })}</span> : null}
        {q.problems.length ? <span className="ml-2 text-amber-ink">{t("Questions {list}: need 2–6 answers with one marked *.", { list: q.problems.join(", ") })}</span> : null}
      </p>
      {note ? (
        <p role="status" className="mt-2 rounded-ogc bg-success-weak px-3 py-2 text-sm text-success-ink">
          {note}
        </p>
      ) : null}
      <Problem r={save.data && !save.data.ok ? save.data : null} />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Link to={`${base}/new/${course.ref}?step=2`} className="text-sm text-brand underline">
          {t("Back")}
        </Link>
        <div className="flex gap-2">
          <Button variant="ghost" disabled={nothing || save.isPending} onClick={apply}>
            {t("Add to this lesson")}
          </Button>
          <Link to={`${base}/new/${course.ref}?step=4`} className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-brand-fg">
            {t("Next")}
          </Link>
        </div>
      </div>
    </Card>
  );
}

function ReviewStep({ base, course }: { base: string; course: AuthoredCourseDetail }) {
  const t = useT();
  const api = useCourseStudioApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const issue = contentIssue(course.draft, "submit");
  const submit = useMutation({
    mutationFn: () => api.submit(course.ref),
    onSuccess: (r) => {
      void api.onChanged(qc);
      if (r.ok) nav(`${base}/${course.ref}`);
    },
  });
  const d = course.draft;
  return (
    <Card>
      <h2 className="text-lg font-bold">
        {d.title} <span className="text-sm font-normal text-muted">· {d.level} · {course.ref}</span>
      </h2>
      {d.summary ? <p className="mt-1 whitespace-pre-line text-sm text-muted">{d.summary}</p> : null}
      <ol className="mt-3 space-y-1 text-sm">
        {d.lessons.map((l, i) => (
          <li key={l.id}>
            <span className="font-medium">
              {i + 1}. {l.title}
            </span>{" "}
            <span className="text-muted">· {t("{n} blocks", { n: l.blocks.length })}</span>
          </li>
        ))}
      </ol>
      {issue ? (
        <p className="mt-3 rounded-ogc bg-amber-weak px-3 py-2 text-sm text-amber-ink">
          {t("Still to fill before review: {issue}. Open the editor to finish it.", { issue })}
        </p>
      ) : (
        <p className="mt-3 rounded-ogc bg-success-weak px-3 py-2 text-sm text-success-ink">{t("Everything is filled in: it can go to review.")}</p>
      )}
      <Problem r={submit.data && !submit.data.ok ? submit.data : null} />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Link to={`${base}/new/${course.ref}?step=3`} className="text-sm text-brand underline">
          {t("Back")}
        </Link>
        <div className="flex flex-wrap gap-2">
          <Link to={`${base}/${course.ref}`} className="rounded-full border border-border px-4 py-2 text-sm font-semibold hover:bg-surface-2">
            {t("Open the editor")}
          </Link>
          <Button disabled={!!issue || submit.isPending} onClick={() => submit.mutate()}>
            {t("Send for review")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function CourseWizardView({ base }: { base: string }) {
  const t = useT();
  const api = useCourseStudioApi();
  const { ref } = useParams<{ ref?: string }>();
  const [sp] = useSearchParams();
  const step = ref ? Math.min(4, Math.max(1, Number(sp.get("step")) || 2)) : 1;
  const q = useQuery({ queryKey: [...api.key, "wizard", ref], queryFn: () => api.get(ref!), enabled: !!ref });
  const header = <PageHeader title="New course" subtitle="Four short steps; the course is saved as a draft at every step." />;
  if (ref && q.isLoading) return <Spinner />;
  if (ref && (q.isError || !q.data)) return <ErrorState message={t("Could not load the course.")} onRetry={() => void q.refetch()} />;
  const course = ref ? q.data! : null;
  if (course && !course.canEdit)
    return <ErrorState message={t("You cannot edit this course.")} onRetry={() => void q.refetch()} />;
  return (
    <section>
      {header}
      <Stepper at={step} />
      {step === 1 || !course ? <AboutStep base={base} course={course} /> : null}
      {course && step === 2 ? <LessonsStep key={course.draftRevision} base={base} course={course} /> : null}
      {course && step === 3 ? <QuickStep base={base} course={course} /> : null}
      {course && step === 4 ? <ReviewStep base={base} course={course} /> : null}
    </section>
  );
}
