/*
 * Course Studio — one course: the block editor, review and history (owner decisions 22/11).
 * Draft → submit for review → a different person approves → immutable published version.
 * Teachers edit their own courses, staff every course of the org (courses:author). SYNTHETIC.
 */
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AuthoredCourseDetail,
  AuthoredStatus,
  AuthoringResult,
  BlockKind,
  CourseBlock,
  CourseContent,
  CourseLesson,
} from "@ogc/contracts";
import {
  AUTHORING_LIMITS,
  BLOCK_KINDS,
  BLOCK_REGISTRY,
  contentIssue,
  normalizeContent,
} from "@ogc/contracts";
import { useCourseStudioApi } from "./courseStudioApi";
import { formatCenterDate, formatCenterDateTime } from "../../lib/centerTime";
import { Button, Card, Chip, EmptyState, ErrorState, Spinner, StatGlyph } from "../../ui";
import { BlockIcon, blockTone } from "./blockStyle";
import { CoverArt, CoverPicker } from "./CourseCover";
import { CourseAssign } from "./CourseAssign";
import { CourseUnits } from "./CourseUnits";
import { BlockView, LessonView } from "./BlockView";
import { ImportLessons, importSummary } from "./ImportLessons";
import type { ImportResult } from "./importKit";
import { useI18n, useT } from "../../i18n";
import { placeLabel, SchoolPlacePicker, useSchoolOptions, type PlaceChoice } from "./SchoolPlace";

export const AUTHORED_STATUS: Record<AuthoredStatus, string> = {
  draft: "Draft — never published",
  in_review: "In review",
  published: "Published",
  unpublished_changes: "Published · unpublished changes",
};
const REFUSAL: Record<string, string> = {
  not_allowed: "Not allowed",
  not_found: "Not found.",
  invalid: "Not valid",
  invalid_step: "Not at this step",
  conflict: "Changed by someone else",
  own_step: "Someone else must do this",
  access_policy: "Your access policy does not allow this.",
};

export function Refused({ r }: { r: AuthoringResult | undefined }) {
  const t = useT();
  if (!r || r.ok) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {t(REFUSAL[r.reason] ?? r.reason)}
      {r.detail ? `: ${r.detail}` : ""}
    </p>
  );
}

let idSeq = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}${(++idSeq).toString(36)}`;
const input = "w-full rounded-ogc border border-border bg-surface px-3 py-2";

export function CourseEditorView({ base }: { base: string }) {
  const { ref = "" } = useParams();
  const api = useCourseStudioApi();
  const q = useQuery({
    queryKey: [...api.key, "course", ref],
    queryFn: () => api.get(ref),
  });
  if (q.isLoading) return <Spinner label="Loading the course" />;
  if (q.isError)
    return <ErrorState message="Could not load the course." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Course not found" hint="Or it is not in your view." />;
  return (
    <CourseScreen
      key={`${q.data.ref}:${q.data.draftRevision}:${q.data.status}`}
      c={q.data}
      base={base}
    />
  );
}

function CourseScreen({ c, base }: { c: AuthoredCourseDetail; base: string }) {
  const t = useT();
  const api = useCourseStudioApi();
  const editable = c.canEdit && !c.pending;
  const [picking, setPicking] = useState(false);
  const qc = useQueryClient();
  const clear = useMutation({
    mutationFn: () => api.covers!.setCover(c.ref, null),
    onSuccess: (r) => (r.ok ? api.onChanged(qc) : undefined),
  });
  const coverTools = c.canEdit && !!api.covers;
  return (
    <section className="space-y-4">
      <header
        data-tone={0}
        className="ogc-tone relative isolate overflow-hidden rounded-ogc-lg border border-border shadow-sm"
      >
        {c.cover && api.covers ? (
          <CoverArt cover={c.cover} credit className="h-44 sm:h-56">
            {coverTools ? (
              <div className="absolute bottom-2 right-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setPicking(true)}
                  className="rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#0b1f4b] shadow hover:bg-white"
                >
                  {t("Change cover")}
                </button>
                <button
                  type="button"
                  disabled={clear.isPending}
                  onClick={() => clear.mutate()}
                  className="rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-[#0b1f4b] shadow hover:bg-white"
                >
                  {t("Remove")}
                </button>
              </div>
            ) : null}
          </CoverArt>
        ) : null}
        <div className="ogc-tone-head flex flex-wrap items-center gap-4 p-5">
          <svg
            className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
            width={170}
            height={170}
            viewBox="0 0 170 170"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.2}
            aria-hidden="true"
          >
            {[24, 42, 60, 78].map((r) => (
              <circle key={r} cx={85} cy={85} r={r} />
            ))}
          </svg>
          <span
            className="ogc-tone-solid inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-lg font-bold"
            aria-hidden="true"
          >
            {c.level ? (
              c.level.length > 3 ? (
                c.level.slice(0, 2)
              ) : (
                c.level
              )
            ) : (
              <StatGlyph name="book" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="font-brand text-2xl font-bold tracking-tight">{c.title}</h1>
            <p className="mt-0.5 text-sm text-muted">
              {[c.ref, c.school ? placeLabel(c.school) : c.level || "—", c.ownerName, api.note]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {c.canEdit && api.school ? <PlaceEditor course={c} /> : null}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span data-testid="course-status" className="contents">
                <Chip
                  tone={
                    c.status === "published"
                      ? "success"
                      : c.status === "in_review"
                        ? "warn"
                        : c.status === "unpublished_changes"
                          ? "info"
                          : "plain"
                  }
                  icon={
                    c.status === "in_review" ? "clock" : c.status === "draft" ? undefined : "check"
                  }
                >
                  <span>
                    <span>{t(AUTHORED_STATUS[c.status])}</span>
                    {c.publishedVersion
                      ? ` · ${t("learners get v{v}", { v: c.publishedVersion })}`
                      : ""}
                  </span>
                </Chip>
              </span>
              {c.linkedClasses.length ? (
                <Chip icon="users">
                  {t("followed by {list}", { list: c.linkedClasses.join(", ") })}
                </Chip>
              ) : null}
              {!c.canEdit ? <Chip>{t("read only")}</Chip> : null}
              {coverTools && !c.cover ? (
                <button
                  type="button"
                  onClick={() => setPicking(true)}
                  className="ogc-tone-soft inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-semibold hover:brightness-95"
                >
                  <span aria-hidden="true">＋</span>
                  {t("Add a cover")}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </header>
      {c.status === "unpublished_changes" ? (
        <p className="text-xs text-muted">
          {t(
            "The draft differs from v{v}. Learners keep the published version until a new one is approved.",
            {
              v: c.publishedVersion ?? 0,
            },
          )}
        </p>
      ) : null}
      {c.canEdit && c.pending ? (
        <p className="text-xs text-muted">{t("In review — withdraw it to edit again.")}</p>
      ) : null}
      {!c.canEdit ? (
        <p className="text-xs text-muted">
          {c.publishedVersion
            ? t("Read only — published v{v}.", { v: c.publishedVersion })
            : t("Read only — the draft.")}
        </p>
      ) : null}
      {picking ? <CoverPicker courseRef={c.ref} onClose={() => setPicking(false)} /> : null}
      <ReviewPanel c={c} />
      {api.assignments && c.publishedVersion ? <CourseAssign courseRef={c.ref} /> : null}
      {api.school && c.school ? <CourseUnits courseRef={c.ref} /> : null}
      {editable ? <Editor c={c} /> : <ReadOnly content={c.pending?.content ?? c.draft} />}
      <History c={c} />
      <Link to={base} className="inline-block text-sm text-brand">
        ← {t("Course Studio")}
      </Link>
    </section>
  );
}

function useAct() {
  const qc = useQueryClient();
  const api = useCourseStudioApi();
  return useMutation({
    mutationFn: (run: () => Promise<AuthoringResult>) => run(),
    onSuccess: (r) => {
      if (r.ok) void api.onChanged(qc);
    },
  });
}

// ── review ───────────────────────────────────────────────────────────────────────────────────
function ReviewPanel({ c }: { c: AuthoredCourseDetail }) {
  const { t, locale } = useI18n();
  const api = useCourseStudioApi();
  const act = useAct();
  const [note, setNote] = useState("");
  const last = c.reviews.find((r) => r.action === "returned" || r.action === "approved");
  const returned = last?.action === "returned" && c.status !== "published";
  // nothing to say or do: no card (the status chip in the header says it)
  if (c.status !== "in_review" && !returned && !c.canReview && !(c.canEdit && c.pending))
    return null;
  return (
    <div
      className={`rounded-ogc-lg border p-5 shadow-sm ${returned ? "ogc-proposed" : c.status === "in_review" ? "ogc-proposed" : "border-border bg-surface"}`}
    >
      <section aria-label="Review" className="space-y-3 text-sm">
        <h2 className="flex items-center gap-2 font-semibold [&_svg]:h-[18px] [&_svg]:w-[18px]">
          <StatGlyph name="clock" />
          {t("Review")}
        </h2>
        {c.status === "in_review" ? (
          <p>
            {c.pending
              ? t("Submitted by {who} {when}.", {
                  who: c.pending.submittedBy,
                  when: formatCenterDateTime(c.pending.submittedAt, locale),
                })
              : t("Submitted.")}{" "}
            {c.canReview
              ? t(
                  "You may approve it (it becomes the next published version) or return it with a note.",
                )
              : c.reviewBlockedReason
                ? t("Waiting for a reviewer — {why}.", { why: c.reviewBlockedReason })
                : t("Waiting for a reviewer.")}
          </p>
        ) : last?.action === "returned" && c.status !== "published" ? (
          <p>{t("Returned by {who}: “{note}”", { who: last.by, note: last.note ?? "" })}</p>
        ) : (
          <p className="text-muted">{t("Not in review.")}</p>
        )}
        {c.editorsSinceLastPublication.length ? (
          <p className="text-xs text-muted">
            {t("Edited since the last publication by {list}.", {
              list: c.editorsSinceLastPublication.join(", "),
            })}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {c.canEdit && c.pending ? (
            <Button variant="ghost" onClick={() => act.mutate(() => api.withdraw(c.ref))}>
              {t("Withdraw from review")}
            </Button>
          ) : null}
          {c.canReview ? (
            <>
              <input
                aria-label="Review note"
                placeholder={t("Note (required to return)")}
                className="min-w-0 flex-1 rounded-full border border-border bg-surface px-4 py-2 sm:min-w-64"
                value={note}
                maxLength={AUTHORING_LIMITS.note}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button onClick={() => act.mutate(() => api.approve(c.ref, note))}>
                {t("Approve and publish v{v}", { v: (c.publishedVersion ?? 0) + 1 })}
              </Button>
              <Button
                variant="ghost"
                onClick={() => act.mutate(() => api.returnForChanges(c.ref, note))}
              >
                {t("Return for changes")}
              </Button>
            </>
          ) : null}
        </div>
        <Refused r={act.data} />
      </section>
    </div>
  );
}

// ── history ──────────────────────────────────────────────────────────────────────────────────
const ACTION: Record<string, string> = {
  submitted: "submitted for review",
  withdrawn: "withdrew it from review",
  approved: "approved",
  returned: "returned it",
};
function History({ c }: { c: AuthoredCourseDetail }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState<number | null>(null);
  const shown = c.versions.find((v) => v.version === open) ?? null;
  return (
    <Card>
      <section aria-label="History" className="space-y-2 text-sm">
        <h2 className="font-semibold">{t("Publication history")}</h2>
        {c.versions.length === 0 ? <p className="text-muted">{t("Never published.")}</p> : null}
        <ul className="space-y-2">
          {c.versions.map((v) => (
            <li
              key={v.version}
              className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2"
            >
              <span className="inline-flex h-7 min-w-7 items-center justify-center rounded-full bg-success-weak px-2 text-xs font-bold text-success-ink">
                v{v.version}
              </span>
              <span className="text-muted">
                {formatCenterDate(v.publishedAt, locale)} ·{" "}
                {t("{n} lessons", { n: v.content.lessons.length })} ·{" "}
                {t("by {who}", { who: v.submittedBy })} ·{" "}
                {t("approved by {who}", { who: v.approvedBy })}
                {v.note ? ` — “${v.note}”` : ""}
              </span>
              <button
                type="button"
                className="ml-auto text-xs font-medium text-brand hover:underline"
                onClick={() => setOpen(open === v.version ? null : v.version)}
              >
                {t(open === v.version ? "Hide v{v}" : "View v{v}", { v: v.version })}
              </button>
            </li>
          ))}
        </ul>
        {shown ? (
          <div
            aria-label={`Version ${shown.version}`}
            className="rounded-ogc border border-border p-2"
          >
            <ReadOnly content={shown.content} />
          </div>
        ) : null}
        <h2 className="pt-2 font-semibold">{t("Review history")}</h2>
        <ul className="space-y-1 text-xs text-muted" aria-label="Review history">
          {c.reviews.map((r, i) => (
            <li key={i}>
              {formatCenterDateTime(r.at, locale)} · {r.by} {t(ACTION[r.action] ?? r.action)}
              {r.version ? ` → v${r.version}` : ""}
              {r.note ? ` — “${r.note}”` : ""}
            </li>
          ))}
        </ul>
      </section>
    </Card>
  );
}

function ReadOnly({ content }: { content: CourseContent }) {
  const t = useT();
  return (
    <div className="space-y-4">
      {content.summary ? <p className="text-sm text-muted">{content.summary}</p> : null}
      {content.lessons.map((l, i) => (
        <Card key={l.id}>
          <h2 className="mb-2 font-semibold">
            {t("Lesson {n}", { n: i + 1 })} · {l.title}
          </h2>
          <LessonView blocks={l.blocks} />
        </Card>
      ))}
    </div>
  );
}

// ── editor ───────────────────────────────────────────────────────────────────────────────────
function Editor({ c }: { c: AuthoredCourseDetail }) {
  const t = useT();
  const api = useCourseStudioApi();
  const act = useAct();
  // older single vocabulary cards open as a deck of one (saved in the new form when edited)
  const base = useMemo(() => normalizeContent(c.draft), [c.draft]);
  const [draft, setDraft] = useState<CourseContent>(base);
  const [lessonIx, setLessonIx] = useState(0);
  const [preview, setPreview] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  // C-3: drag to reorder lessons and blocks (↑ ↓ stay for keyboards and phones)
  const [drag, setDrag] = useState<{ list: "lesson" | "block"; from: number } | null>(null);
  const [over, setOver] = useState<{ list: "lesson" | "block"; at: number } | null>(null);
  const moveLesson = (from: number, to: number) => {
    if (from === to) return;
    const current = draft.lessons[lessonIx]?.id;
    const lessons = move(draft.lessons, from, to);
    setDraft((d) => ({ ...d, lessons }));
    setLessonIx(
      Math.max(
        0,
        lessons.findIndex((l) => l.id === current),
      ),
    );
  };
  const moveBlock = (from: number, to: number) =>
    from !== to && setLesson(lessonIx, (l) => ({ ...l, blocks: move(l.blocks, from, to) }));
  const dnd = (
    list: "lesson" | "block",
    at: number,
    onMove: (from: number, to: number) => void,
  ) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", `${list}:${at}`);
      const li = (e.currentTarget as HTMLElement).closest("li");
      if (li) e.dataTransfer.setDragImage(li, 24, 24);
      setDrag({ list, from: at });
    },
    onDragOver: (e: DragEvent) => {
      if (drag?.list !== list) return;
      e.preventDefault();
      if (over?.at !== at || over.list !== list) setOver({ list, at });
    },
    onDrop: (e: DragEvent) => {
      if (drag?.list !== list) return;
      e.preventDefault();
      onMove(drag.from, at);
      setDrag(null);
      setOver(null);
    },
    onDragEnd: () => {
      setDrag(null);
      setOver(null);
    },
  });
  const dropMark = (list: "lesson" | "block", at: number) =>
    over?.list === list && over.at === at && drag && drag.from !== at
      ? "ring-2 ring-brand ring-offset-2 ring-offset-surface"
      : "";
  const dragging = (list: "lesson" | "block", at: number) =>
    drag?.list === list && drag.from === at ? "opacity-40" : "";

  // C-2: a block shows as the learner sees it; ✎ opens its fields. New blocks open at once.
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggleOpen = (id: string, on?: boolean) =>
    setOpen((s) => {
      const n = new Set(s);
      if (on ?? !n.has(id)) n.add(id);
      else n.delete(id);
      return n;
    });
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  useEffect(() => {
    if (lessonIx >= draft.lessons.length) setLessonIx(Math.max(0, draft.lessons.length - 1));
  }, [draft.lessons.length, lessonIx]);
  const lesson = draft.lessons[lessonIx] ?? null;
  const draftIssue = contentIssue(draft, "draft");
  const submitIssue = contentIssue(draft, "submit");

  const setLesson = (ix: number, f: (l: CourseLesson) => CourseLesson) =>
    setDraft((d) => ({ ...d, lessons: d.lessons.map((l, i) => (i === ix ? f(l) : l)) }));
  const setBlock = (bix: number, b: CourseBlock) =>
    setLesson(lessonIx, (l) => ({ ...l, blocks: l.blocks.map((x, i) => (i === bix ? b : x)) }));
  const move = <T,>(list: T[], from: number, to: number): T[] => {
    if (to < 0 || to >= list.length) return list;
    const out = [...list];
    const [x] = out.splice(from, 1);
    out.splice(to, 0, x);
    return out;
  };

  return (
    <Card>
      <section aria-label="Editor" className="space-y-3 text-sm">
        <div className="ogc-savebar sticky top-0 z-20 -mx-5 -mt-5 flex flex-wrap items-center gap-2 rounded-t-ogc border-b border-border px-5 py-3">
          <Button
            variant={preview ? "primary" : "ghost"}
            className="!px-4 !py-2"
            disabled={!lesson}
            onClick={() => setPreview((p) => !p)}
          >
            {t(preview ? "Edit" : "Preview")}
          </Button>
          <Button
            className="!px-4 !py-2"
            disabled={!dirty || !!draftIssue || act.isPending}
            onClick={() => act.mutate(() => api.saveDraft(c.ref, draft, c.draftRevision))}
          >
            {t("Save draft")}
          </Button>
          <Button
            variant="ghost"
            className="!px-4 !py-2"
            disabled={dirty || !!submitIssue || c.status === "published" || act.isPending}
            title={dirty ? t("Save the draft first") : (submitIssue ?? undefined)}
            onClick={() => act.mutate(() => api.submit(c.ref))}
          >
            {t("Submit for review")}
          </Button>
          <span
            className="order-first flex w-full min-w-0 items-center gap-2 text-xs text-muted sm:mr-auto sm:w-auto sm:flex-1"
            data-testid="draft-state"
          >
            <span
              aria-hidden="true"
              className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${draftIssue ? "bg-danger" : dirty ? "animate-pulse bg-amber" : "bg-success"}`}
            />
            {t(dirty ? "Unsaved changes · revision {n}" : "Saved · revision {n}", {
              n: c.draftRevision,
            })}
            {draftIssue
              ? ` · ${draftIssue}`
              : submitIssue
                ? ` · ${t("before review: {issue}", { issue: submitIssue })}`
                : ""}
          </span>
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_8rem]">
          <label>
            <span className="text-xs text-muted">{t("Course title")}</span>
            <input
              aria-label="Course title"
              className={input}
              value={draft.title}
              maxLength={AUTHORING_LIMITS.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            <span className="text-xs text-muted">{t("Level")}</span>
            <input
              aria-label="Level"
              className={input}
              value={draft.level}
              maxLength={20}
              onChange={(e) => setDraft({ ...draft, level: e.target.value })}
            />
          </label>
        </div>
        <label className="block">
          <span className="text-xs text-muted">{t("Summary")}</span>
          <textarea
            aria-label="Summary"
            className={input}
            rows={2}
            value={draft.summary}
            maxLength={AUTHORING_LIMITS.summary}
            onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
          />
        </label>

        <div className="grid gap-3 md:grid-cols-[14rem_1fr]">
          <nav
            aria-label="Lessons"
            className="ogc-tone min-w-0 space-y-2 md:space-y-1"
            data-tone={0}
          >
            <p className="hidden px-1 text-xs font-semibold uppercase tracking-wide text-muted md:block">
              {t("Lesson list")}
            </p>
            <ol className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 md:mx-0 md:block md:space-y-1.5 md:overflow-visible md:px-0 md:pb-0">
              {draft.lessons.map((l, i) => (
                <li
                  key={l.id}
                  {...dnd("lesson", i, moveLesson)}
                  className={`group/l flex shrink-0 items-center gap-1 rounded-xl transition md:shrink ${dropMark("lesson", i)} ${dragging("lesson", i)}`}
                >
                  <span
                    aria-hidden="true"
                    title={t("Drag to reorder")}
                    className="hidden cursor-grab select-none px-0.5 text-muted opacity-40 group-hover/l:opacity-100 md:inline"
                  >
                    ⠿
                  </span>
                  <button
                    type="button"
                    aria-current={i === lessonIx ? "true" : undefined}
                    aria-label={`${i + 1}. ${l.title || t("Untitled lesson")}`}
                    className={`flex min-w-0 max-w-[14rem] flex-1 items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-left transition md:max-w-none ${i === lessonIx ? "ogc-lesson-active font-semibold" : "bg-surface-2 hover:bg-surface md:bg-transparent"}`}
                    onClick={() => setLessonIx(i)}
                  >
                    <span
                      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${i === lessonIx ? "ogc-tone-solid" : "bg-surface text-muted ring-1 ring-border"}`}
                    >
                      {i + 1}
                    </span>{" "}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{l.title || t("Untitled lesson")}</span>
                      <span className="block text-[11px] font-normal text-muted">
                        {t("{n} blocks", { n: l.blocks.length })}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Move lesson ${i + 1} up`}
                    className="ogc-iconbtn hidden text-xs md:inline-flex"
                    onClick={() => {
                      moveLesson(i, Math.max(0, i - 1));
                    }}
                  >
                    ↑
                  </button>
                </li>
              ))}
            </ol>
            <Button
              variant="ghost"
              className="w-full !py-2"
              disabled={draft.lessons.length >= AUTHORING_LIMITS.lessons}
              onClick={() => {
                setDraft((d) => ({
                  ...d,
                  lessons: [
                    ...d.lessons,
                    { id: newId("l"), title: `Lesson ${d.lessons.length + 1}`, blocks: [] },
                  ],
                }));
                setLessonIx(draft.lessons.length);
              }}
            >
              + {t("Add lesson")}
            </Button>
          </nav>

          {lesson ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-[12rem] flex-1">
                  <span className="text-xs text-muted">{t("Lesson title")}</span>
                  <input
                    aria-label="Lesson title"
                    className={input}
                    value={lesson.title}
                    maxLength={AUTHORING_LIMITS.title}
                    onChange={(e) => setLesson(lessonIx, (l) => ({ ...l, title: e.target.value }))}
                  />
                </label>
              </div>
              {preview ? (
                <div aria-label="Preview" className="rounded-ogc border border-border p-3">
                  <LessonView blocks={lesson.blocks} />
                </div>
              ) : (
                <ol className="space-y-3" aria-label="Blocks">
                  {lesson.blocks.length === 0 ? (
                    <li className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-muted">
                      {t("No blocks yet — add the first one below.")}
                    </li>
                  ) : null}
                  {lesson.blocks.map((b, bix) => (
                    <li
                      key={b.id}
                      data-tone={blockTone(b.kind)}
                      onDragOver={dnd("block", bix, moveBlock).onDragOver}
                      onDrop={dnd("block", bix, moveBlock).onDrop}
                      className={`ogc-tone ogc-block overflow-hidden rounded-2xl border bg-surface transition ${dropMark("block", bix)} ${dragging("block", bix)}`}
                    >
                      <div className="ogc-block-head flex items-center gap-2.5 px-3 py-2 text-xs">
                        <span
                          {...(({ onDragOver: _o, onDrop: _d, ...rest }) => rest)(
                            dnd("block", bix, moveBlock),
                          )}
                          aria-hidden="true"
                          title={t("Drag to reorder")}
                          className="hidden cursor-grab select-none text-base text-muted sm:inline"
                        >
                          ⠿
                        </span>
                        <span className="ogc-tone-solid inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl">
                          <BlockIcon kind={b.kind} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">
                          {bix + 1}. {t(BLOCK_REGISTRY[b.kind].label)}
                        </span>
                        <button
                          type="button"
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition ${open.has(b.id) ? "ogc-tone-solid" : "ogc-tone-soft hover:brightness-95"}`}
                          aria-expanded={open.has(b.id)}
                          aria-label={
                            open.has(b.id)
                              ? t("Done editing block {n}", { n: bix + 1 })
                              : t("Edit block {n}", { n: bix + 1 })
                          }
                          onClick={() => toggleOpen(b.id)}
                        >
                          {open.has(b.id) ? (
                            t("Done")
                          ) : (
                            <>
                              <svg
                                width={13}
                                height={13}
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M14.5 5.5l4 4L9 19H5v-4zM12.5 7.5l4 4" />
                              </svg>
                              {t("Edit")}
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="ogc-iconbtn"
                          aria-label={`Move block ${bix + 1} up`}
                          onClick={() =>
                            setLesson(lessonIx, (l) => ({
                              ...l,
                              blocks: move(l.blocks, bix, bix - 1),
                            }))
                          }
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="ogc-iconbtn"
                          aria-label={`Move block ${bix + 1} down`}
                          onClick={() =>
                            setLesson(lessonIx, (l) => ({
                              ...l,
                              blocks: move(l.blocks, bix, bix + 1),
                            }))
                          }
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete block ${bix + 1}`}
                          className="ogc-iconbtn hover:!text-danger"
                          onClick={() =>
                            setLesson(lessonIx, (l) => ({
                              ...l,
                              blocks: l.blocks.filter((_, i) => i !== bix),
                            }))
                          }
                        >
                          ✕
                        </button>
                      </div>
                      {open.has(b.id) ? (
                        <div className="p-3">
                          <BlockFields b={b} n={bix + 1} onChange={(nb) => setBlock(bix, nb)} />
                        </div>
                      ) : (
                        <div
                          className="cursor-text p-4 text-sm"
                          title={t("Click to edit")}
                          onClick={(e) => {
                            // a click on the shown block opens its fields (links and controls work as usual)
                            if (
                              !(e.target as HTMLElement).closest(
                                "a,button,input,select,textarea,label",
                              )
                            )
                              toggleOpen(b.id, true);
                          }}
                        >
                          {blockIsEmpty(b) ? (
                            <p className="italic text-muted">
                              {t("Empty — press Edit to write it.")}
                            </p>
                          ) : (
                            <BlockView b={b} />
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              <AddBlock
                disabled={lesson.blocks.length >= AUTHORING_LIMITS.blocksPerLesson}
                onAdd={(kind) => {
                  const id = newId(kind);
                  setLesson(lessonIx, (l) => ({
                    ...l,
                    blocks: [...l.blocks, BLOCK_REGISTRY[kind].make(id) as CourseBlock],
                  }));
                  toggleOpen(id, true);
                }}
              />
              <details className="rounded-2xl border border-dashed border-border px-4 py-2.5">
                <summary className="cursor-pointer text-sm font-medium">
                  {t("Import into this lesson from a file")}
                </summary>
                <div className="mt-2">
                  <ImportLessons
                    label="Choose a file"
                    onResult={(r: ImportResult) => {
                      // a file with several lessons: each lesson's title becomes a heading here
                      const add = r.lessons.flatMap((l) =>
                        r.lessons.length > 1
                          ? [
                              {
                                id: newId("heading"),
                                kind: "heading",
                                text: l.title.slice(0, AUTHORING_LIMITS.shortText),
                              } as CourseBlock,
                              ...l.blocks,
                            ]
                          : l.blocks,
                      );
                      const room = AUTHORING_LIMITS.blocksPerLesson - lesson.blocks.length;
                      setLesson(lessonIx, (l) => ({
                        ...l,
                        blocks: [...l.blocks, ...add.slice(0, Math.max(0, room))],
                      }));
                      setImported(
                        `${importSummary(t, r)}${add.length > room ? ` ${t("Only {n} blocks fit in this lesson.", { n: Math.max(0, room) })}` : ""} ${t("Save the draft to keep it.")}`,
                      );
                    }}
                  />
                  {imported ? (
                    <p
                      role="status"
                      className="mt-2 rounded-ogc bg-success-weak px-3 py-2 text-sm text-success-ink"
                    >
                      {imported}
                    </p>
                  ) : null}
                </div>
              </details>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger-weak"
                  onClick={() => {
                    if (
                      lesson.blocks.length === 0 ||
                      window.confirm(
                        t("Delete this lesson and its {n} blocks?", { n: lesson.blocks.length }),
                      )
                    )
                      setDraft((d) => ({
                        ...d,
                        lessons: d.lessons.filter((_, i) => i !== lessonIx),
                      }));
                  }}
                >
                  <svg
                    width={14}
                    height={14}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.9}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5" />
                  </svg>
                  {t("Delete lesson")}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-muted">{t("No lessons yet — add one.")}</p>
          )}
        </div>

        <Refused r={act.data} />
      </section>
    </Card>
  );
}

/** Nothing written yet (a new block): the shown block would be blank. */
function blockIsEmpty(b: CourseBlock): boolean {
  if (b.kind === "divider") return false;
  return blockSummary(b) === "" || /^0 ×$/.test(blockSummary(b));
}

/** One line about a block: its first words. */
function blockSummary(b: CourseBlock): string {
  const o = b as unknown as Record<string, unknown>;
  for (const k of ["text", "title", "question", "prompt", "url", "caption"]) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 80);
  }
  for (const k of ["cards", "pages", "questions", "pairs", "events", "items"]) {
    const v = o[k];
    if (Array.isArray(v)) return `${v.length} ×`;
  }
  return "";
}

function AddBlock({ onAdd, disabled }: { onAdd: (k: BlockKind) => void; disabled: boolean }) {
  const t = useT();
  const [kind, setKind] = useState<BlockKind>("text");
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3 rounded-2xl bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{t("Add a block")}</span>
        <span className="flex-1" />
        <button
          type="button"
          className="text-xs font-medium text-brand hover:underline"
          aria-expanded={open}
          onClick={() => setOpen((x) => !x)}
        >
          {t(open ? "Fewer" : "All block types")}
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
        {(open ? BLOCK_KINDS : BLOCK_KINDS.filter((k) => QUICK.includes(k))).map((k) => (
          <button
            key={k}
            type="button"
            data-tone={blockTone(k)}
            disabled={disabled}
            title={t(BLOCK_REGISTRY[k].hint)}
            aria-label={t("Add {label}", { label: t(BLOCK_REGISTRY[k].label) })}
            onClick={() => {
              setKind(k);
              onAdd(k);
            }}
            className="ogc-tone flex flex-col items-center gap-1.5 rounded-xl border border-border bg-surface px-2 py-3 text-center text-xs font-medium transition hover:-translate-y-0.5 hover:shadow-sm disabled:opacity-50"
          >
            <span className="ogc-tone-soft inline-flex h-9 w-9 items-center justify-center rounded-xl">
              <BlockIcon kind={k} />
            </span>
            <span className="line-clamp-2 leading-tight">{t(BLOCK_REGISTRY[k].label)}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <select
          aria-label="Block type"
          className="rounded-full border border-border bg-surface px-3 py-1.5"
          value={kind}
          onChange={(e) => setKind(e.target.value as BlockKind)}
        >
          {BLOCK_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(BLOCK_REGISTRY[k].label)}
            </option>
          ))}
        </select>
        <Button
          variant="ghost"
          className="!px-4 !py-1.5"
          disabled={disabled}
          onClick={() => onAdd(kind)}
        >
          {t("Add block")}
        </Button>
        <span className="min-w-0 flex-1 text-xs text-muted">{t(BLOCK_REGISTRY[kind].hint)}</span>
      </div>
    </div>
  );
}

/** The block types shown before "All block types". */
const QUICK: BlockKind[] = [
  "heading",
  "text",
  "vocab",
  "quiz",
  "video",
  "image",
  "speaking",
  "practice",
  "reflection",
  "callout",
];

function Field({
  label,
  value,
  onChange,
  long = false,
  max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  long?: boolean;
  max: number;
}) {
  return (
    <label className="block">
      <span className="text-xs text-muted">{label.split(" · ")[0]}</span>
      {long ? (
        <textarea
          aria-label={label}
          className={input}
          rows={3}
          value={value}
          maxLength={max}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          aria-label={label}
          className={input}
          value={value}
          maxLength={max}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}

/** A list inside a block (cards, pages, questions, pairs, events): edit, add, remove. */
function Items<T>({
  what,
  n,
  items,
  min = 1,
  max,
  make,
  onChange,
  render,
}: {
  what: string;
  n: number;
  items: T[];
  min?: number;
  max: number;
  make: () => T;
  onChange: (items: T[]) => void;
  render: (item: T, i: number, set: (item: T) => void) => ReactNode;
}) {
  return (
    <div className="space-y-2">
      {items.map((it, i) => (
        <fieldset key={i} className="space-y-1 rounded-ogc border border-border p-2">
          <legend className="text-xs text-muted">
            {what} {i + 1}
          </legend>
          {render(it, i, (x) => onChange(items.map((y, j) => (j === i ? x : y))))}
          <button
            type="button"
            className="text-xs text-muted disabled:opacity-40"
            disabled={items.length <= min}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            Remove {what} {i + 1} · block {n}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="text-xs text-brand disabled:opacity-40"
        disabled={items.length >= max}
        onClick={() => onChange([...items, make()])}
      >
        + {what} · block {n}
      </button>
    </div>
  );
}

function BlockFields({
  b,
  n,
  onChange,
}: {
  b: CourseBlock;
  n: number;
  onChange: (b: CourseBlock) => void;
}) {
  const L = AUTHORING_LIMITS;
  const at = (f: string) => `${f} · block ${n}`;
  switch (b.kind) {
    case "heading":
      return (
        <Field
          label={at("Heading")}
          value={b.text}
          max={L.shortText}
          onChange={(text) => onChange({ ...b, text })}
        />
      );
    case "text":
      return (
        <Field
          label={at("Text")}
          long
          value={b.text}
          max={L.longText}
          onChange={(text) => onChange({ ...b, text })}
        />
      );
    case "callout":
      return (
        <div className="space-y-1">
          <select
            aria-label={at("Tone")}
            className="rounded-ogc border border-border bg-surface p-1"
            value={b.tone}
            onChange={(e) => onChange({ ...b, tone: e.target.value as typeof b.tone })}
          >
            <option value="info">Note</option>
            <option value="tip">Tip</option>
            <option value="warning">Careful</option>
          </select>
          <Field
            label={at("Callout")}
            long
            value={b.text}
            max={L.longText}
            onChange={(text) => onChange({ ...b, text })}
          />
        </div>
      );
    case "divider":
      return <hr className="border-border" />;
    case "vocab":
      return (
        <div className="space-y-2">
          <Field
            label={at("Deck title")}
            value={b.title}
            max={L.shortText}
            onChange={(title) => onChange({ ...b, title })}
          />
          <Items
            what="card"
            n={n}
            items={b.cards}
            max={L.deckCards}
            make={() => ({ word: "", meaning: "", example: "", translation: "", imageUrl: "" })}
            onChange={(cards) => onChange({ ...b, cards })}
            render={(c, i, set) => (
              <div className="grid gap-1 sm:grid-cols-2">
                <Field
                  label={at(`Word ${i + 1}`)}
                  value={c.word}
                  max={60}
                  onChange={(word) => set({ ...c, word })}
                />
                <Field
                  label={at(`Meaning ${i + 1}`)}
                  value={c.meaning}
                  max={L.shortText}
                  onChange={(meaning) => set({ ...c, meaning })}
                />
                <Field
                  label={at(`Example sentence ${i + 1}`)}
                  value={c.example}
                  max={L.shortText}
                  onChange={(example) => set({ ...c, example })}
                />
                <Field
                  label={at(`Translation ${i + 1}`)}
                  value={c.translation}
                  max={L.shortText}
                  onChange={(translation) => set({ ...c, translation })}
                />
                <Field
                  label={at(`Image link (https) ${i + 1}`)}
                  value={c.imageUrl}
                  max={L.url}
                  onChange={(imageUrl) => set({ ...c, imageUrl })}
                />
              </div>
            )}
          />
        </div>
      );
    case "image":
      return (
        <div className="grid gap-1 sm:grid-cols-3">
          <Field
            label={at("Image link (https)")}
            value={b.url}
            max={L.url}
            onChange={(url) => onChange({ ...b, url })}
          />
          <Field
            label={at("Caption")}
            value={b.caption}
            max={L.shortText}
            onChange={(caption) => onChange({ ...b, caption })}
          />
          <Field
            label={at("Credit")}
            value={b.credit}
            max={L.shortText}
            onChange={(credit) => onChange({ ...b, credit })}
          />
        </div>
      );
    case "book_page":
      return (
        <div className="space-y-2">
          <Field
            label={at("Book title")}
            value={b.title}
            max={L.shortText}
            onChange={(title) => onChange({ ...b, title })}
          />
          <Items
            what="page"
            n={n}
            items={b.pages}
            max={L.bookPages}
            make={() => ({ heading: "", body: "" })}
            onChange={(pages) => onChange({ ...b, pages })}
            render={(pg, i, set) => (
              <div className="space-y-1">
                <Field
                  label={at(`Page heading ${i + 1}`)}
                  value={pg.heading}
                  max={L.shortText}
                  onChange={(heading) => set({ ...pg, heading })}
                />
                <Field
                  label={at(`Page text ${i + 1}`)}
                  long
                  value={pg.body}
                  max={L.longText}
                  onChange={(body) => set({ ...pg, body })}
                />
              </div>
            )}
          />
        </div>
      );
    case "practice":
      return (
        <div className="space-y-2">
          <Field
            label={at("Practice title")}
            value={b.title}
            max={L.shortText}
            onChange={(title) => onChange({ ...b, title })}
          />
          <Items
            what="question"
            n={n}
            items={b.questions}
            max={L.practiceQuestions}
            make={() => ({ question: "", options: ["", ""], correct: 0 })}
            onChange={(questions) => onChange({ ...b, questions })}
            render={(q, i, set) => (
              <div className="space-y-1">
                <Field
                  label={at(`Practice question ${i + 1}`)}
                  value={q.question}
                  max={L.shortText}
                  onChange={(question) => set({ ...q, question })}
                />
                {q.options.map((o, j) => (
                  <div key={j} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`pc-${b.id}-${i}`}
                      aria-label={`Correct option ${j + 1} of question ${i + 1} · block ${n}`}
                      checked={q.correct === j}
                      onChange={() => set({ ...q, correct: j })}
                    />
                    <input
                      aria-label={`Option ${j + 1} of question ${i + 1} · block ${n}`}
                      className={input}
                      value={o}
                      maxLength={120}
                      onChange={(e) =>
                        set({
                          ...q,
                          options: q.options.map((x, k) => (k === j ? e.target.value : x)),
                        })
                      }
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="text-xs text-brand disabled:opacity-40"
                  disabled={q.options.length >= L.optionsMax}
                  onClick={() => set({ ...q, options: [...q.options, ""] })}
                >
                  + option · question {i + 1} · block {n}
                </button>
              </div>
            )}
          />
        </div>
      );
    case "eagle_match":
      return (
        <div className="space-y-2">
          <Field
            label={at("Match instructions")}
            value={b.prompt}
            max={L.shortText}
            onChange={(prompt) => onChange({ ...b, prompt })}
          />
          <Items
            what="pair"
            n={n}
            items={b.pairs}
            min={L.pairsMin}
            max={L.pairsMax}
            make={() => ({ left: "", right: "" })}
            onChange={(pairs) => onChange({ ...b, pairs })}
            render={(pr, i, set) => (
              <div className="grid gap-1 sm:grid-cols-2">
                <Field
                  label={at(`Left ${i + 1}`)}
                  value={pr.left}
                  max={120}
                  onChange={(left) => set({ ...pr, left })}
                />
                <Field
                  label={at(`Right ${i + 1}`)}
                  value={pr.right}
                  max={120}
                  onChange={(right) => set({ ...pr, right })}
                />
              </div>
            )}
          />
        </div>
      );
    case "time_detective":
      return (
        <div className="space-y-2">
          <Field
            label={at("Order instructions")}
            value={b.prompt}
            max={L.shortText}
            onChange={(prompt) => onChange({ ...b, prompt })}
          />
          <p className="text-xs text-muted">
            Write the events in the right order — learners get them mixed up.
          </p>
          <Items
            what="event"
            n={n}
            items={b.events}
            min={L.eventsMin}
            max={L.eventsMax}
            make={() => ""}
            onChange={(events) => onChange({ ...b, events })}
            render={(t, i, set) => (
              <Field label={at(`Event ${i + 1}`)} value={t} max={120} onChange={set} />
            )}
          />
        </div>
      );
    case "quiz":
      return (
        <div className="space-y-1">
          <Field
            label={at("Question")}
            value={b.question}
            max={L.shortText}
            onChange={(question) => onChange({ ...b, question })}
          />
          <fieldset>
            <legend className="text-xs text-muted">Options — mark the correct one</legend>
            {b.options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`correct-${b.id}`}
                  aria-label={`Correct option ${i + 1} · block ${n}`}
                  checked={b.correct === i}
                  onChange={() => onChange({ ...b, correct: i })}
                />
                <input
                  aria-label={`Option ${i + 1} · block ${n}`}
                  className={input}
                  value={o}
                  maxLength={120}
                  onChange={(e) =>
                    onChange({
                      ...b,
                      options: b.options.map((x, j) => (j === i ? e.target.value : x)),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={`Remove option ${i + 1} · block ${n}`}
                  disabled={b.options.length <= L.optionsMin}
                  className="text-xs text-muted disabled:opacity-40"
                  onClick={() => {
                    const options = b.options.filter((_, j) => j !== i);
                    const correct = b.correct === i ? 0 : b.correct > i ? b.correct - 1 : b.correct;
                    onChange({ ...b, options, correct });
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </fieldset>
          <button
            type="button"
            className="text-xs text-brand disabled:opacity-40"
            disabled={b.options.length >= L.optionsMax}
            onClick={() => onChange({ ...b, options: [...b.options, ""] })}
          >
            + option · block {n}
          </button>
        </div>
      );
    case "video":
      return (
        <div className="grid gap-1 sm:grid-cols-2">
          <Field
            label={at("Video link (YouTube or Vimeo)")}
            value={b.url}
            max={L.url}
            onChange={(url) => onChange({ ...b, url })}
          />
          <Field
            label={at("Caption")}
            value={b.caption}
            max={L.shortText}
            onChange={(caption) => onChange({ ...b, caption })}
          />
        </div>
      );
    case "mission_box":
      return (
        <div className="space-y-1">
          <Field
            label={at("Mission title")}
            value={b.title}
            max={L.shortText}
            onChange={(title) => onChange({ ...b, title })}
          />
          <Field
            label={at("Mission task")}
            long
            value={b.task}
            max={L.longText}
            onChange={(task) => onChange({ ...b, task })}
          />
          <Field
            label={at("Why it matters")}
            value={b.whyItMatters}
            max={L.shortText}
            onChange={(whyItMatters) => onChange({ ...b, whyItMatters })}
          />
          <p className="text-xs text-muted">
            The class teacher approves each mission; an approval earns XP (Rewards), never a skill
            score.
          </p>
        </div>
      );
    case "reflection":
      return (
        <Field
          label={at("Reflection question")}
          value={b.prompt}
          max={L.shortText}
          onChange={(prompt) => onChange({ ...b, prompt })}
        />
      );
    case "speaking": {
      const setTurn = (i: number, t: Partial<(typeof b.turns)[number]>) =>
        onChange({ ...b, turns: b.turns.map((x, j) => (j === i ? { ...x, ...t } : x)) });
      return (
        <div className="space-y-2">
          <Field
            label={at("Scenario")}
            value={b.scenario}
            max={L.shortText}
            onChange={(scenario) => onChange({ ...b, scenario })}
          />
          {b.turns.map((t, i) => (
            <fieldset key={i} className="space-y-1 rounded-ogc border border-border p-2">
              <legend className="text-xs text-muted">Turn {i + 1} — mark the natural reply</legend>
              <Field
                label={at(`Coach line ${i + 1}`)}
                value={t.coach}
                max={L.shortText}
                onChange={(coach) => setTurn(i, { coach })}
              />
              {t.options.map((o, j) => (
                <div key={j} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`natural-${b.id}-${i}`}
                    aria-label={`Natural reply ${j + 1} of turn ${i + 1} · block ${n}`}
                    checked={t.natural === j}
                    onChange={() => setTurn(i, { natural: j })}
                  />
                  <input
                    aria-label={`Reply ${j + 1} of turn ${i + 1} · block ${n}`}
                    className={input}
                    value={o}
                    maxLength={120}
                    onChange={(e) =>
                      setTurn(i, {
                        options: t.options.map((x, k) => (k === j ? e.target.value : x)),
                      })
                    }
                  />
                </div>
              ))}
              <button
                type="button"
                className="text-xs text-brand disabled:opacity-40"
                disabled={t.options.length >= L.speakingOptionsMax}
                onClick={() => setTurn(i, { options: [...t.options, ""] })}
              >
                + reply · turn {i + 1} · block {n}
              </button>
              <Field
                label={at(`Model line ${i + 1}`)}
                value={t.model}
                max={L.shortText}
                onChange={(model) => setTurn(i, { model })}
              />
              <Field
                label={at(`Tip ${i + 1}`)}
                value={t.tip}
                max={L.shortText}
                onChange={(tip) => setTurn(i, { tip })}
              />
              <button
                type="button"
                className="text-xs text-muted disabled:opacity-40"
                disabled={b.turns.length <= 1}
                onClick={() => onChange({ ...b, turns: b.turns.filter((_, k) => k !== i) })}
              >
                Remove turn {i + 1} · block {n}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            className="text-xs text-brand disabled:opacity-40"
            disabled={b.turns.length >= L.speakingTurnsMax}
            onClick={() =>
              onChange({
                ...b,
                turns: [
                  ...b.turns,
                  { coach: "", options: ["", ""], natural: 0, model: "", tip: "" },
                ],
              })
            }
          >
            + turn · block {n}
          </button>
        </div>
      );
    }
  }
}

/** K12-CS: the course's subject and grade, changed in place (not reviewed, like the cover). */
function PlaceEditor({ course }: { course: AuthoredCourseDetail }) {
  const t = useT();
  const api = useCourseStudioApi();
  const qc = useQueryClient();
  const school = useSchoolOptions();
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<PlaceChoice | null>(
    course.school ? { subject: course.school.subjectId, grade: course.school.gradeId } : null,
  );
  const [busy, setBusy] = useState(false);
  if (!school) return null;
  if (!open)
    return (
      <button
        type="button"
        className="mt-1 text-xs font-semibold text-brand hover:underline"
        onClick={() => setOpen(true)}
      >
        {course.school ? t("Change the subject and grade") : t("Set the subject and grade")}
      </button>
    );
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      <SchoolPlacePicker options={school} value={place} onChange={setPlace} />
      <button
        type="button"
        disabled={busy}
        className="rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-brand-fg"
        onClick={async () => {
          setBusy(true);
          await api.school!.setPlace(course.ref, place);
          setBusy(false);
          setOpen(false);
          void api.onChanged(qc);
        }}
      >
        {t("Save")}
      </button>
    </div>
  );
}
