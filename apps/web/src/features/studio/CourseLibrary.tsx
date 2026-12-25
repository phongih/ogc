/*
 * Course Studio — the courses of the org the viewer may see, and "New course" (courses:author).
 * A teacher sees their own courses plus published ones (read-only); staff see every course.
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCourseStudioApi } from "./courseStudioApi";
import { formatCenterDate } from "../../lib/centerTime";
import { Button, Chip, StatGlyph, StatTile, type ChipTone } from "../../ui";
import { AUTHORED_STATUS, Refused } from "./CourseEditorView";
import { CoverArt } from "./CourseCover";
import { useI18n } from "../../i18n";
import { levelOf, placeLabel, SchoolPlacePicker, useSchoolOptions, type PlaceChoice } from "./SchoolPlace";

const STATUS_TONE: Record<keyof typeof AUTHORED_STATUS, ChipTone> = {
  draft: "plain",
  in_review: "warn",
  published: "success",
  unpublished_changes: "info",
};

export function CourseLibrary({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const api = useCourseStudioApi();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: [...api.key, "list"],
    queryFn: () => api.list(),
  });
  // C-3: search and filters (in the browser — a school has tens of courses, not thousands)
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("");
  const [status, setStatus] = useState<"" | "published" | "in_review" | "draft">("");
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState("");
  // K12-CS: a K-12 school picks the subject and grade instead of a level
  const school = useSchoolOptions();
  const [place, setPlace] = useState<PlaceChoice | null>(null);
  const create = useMutation({
    mutationFn: () =>
      school && place ? api.create(title, levelOf(school, place), place) : api.create(title, level),
    onSuccess: (r) => {
      void api.onChanged(qc);
      if (r.ok && r.ref) nav(`${base}/${r.ref}`);
    },
  });
  if (!q.data) return null;
  const courses = q.data.courses;
  const review = courses.filter((c) => c.canReview);
  const published = courses.filter((c) => c.status === "published" || c.status === "unpublished_changes").length;
  const inReview = courses.filter((c) => c.status === "in_review").length;
  const words = search.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(Boolean);
  const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const shown = courses.filter(
    (c) =>
      (!owner || c.ownerName === owner) &&
      (!status || (status === "published" ? c.status === "published" || c.status === "unpublished_changes" : c.status === status)) &&
      words.every((w) =>
        plain(`${c.title} ${c.ref} ${c.level} ${c.ownerName} ${c.school ? placeLabel(c.school) : ""}`).includes(w),
      ),
  );
  return (
    <section aria-label="Courses" className="space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatTile label={t("Courses")} value={courses.length} icon="book" />
        <StatTile label={t("Published")} value={published} icon="check" />
        <StatTile label={t("In review")} value={inReview} icon="clock" />
        <StatTile label={t("Drafts")} value={courses.filter((c) => c.status === "draft").length} icon="star" />
      </div>
      {q.data.canCreate ? (
        <div className="ogc-plan-hero relative isolate flex flex-wrap items-center gap-4 overflow-hidden rounded-ogc-lg p-5">
          <span className="ogc-plan-cloud a -right-10 -top-12 h-40 w-40" />
          <span className="ogc-plan-cloud b -bottom-14 -left-10 h-36 w-44" />
          <span className="ogc-plan-emblem inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl" aria-hidden="true">
            <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 19 15.5 8.5M14 4.5v2M19.5 10h-2M17.4 6.6l-1.4 1.4M11 7l.5 1.5L13 9l-1.5.5L11 11l-.5-1.5L9 9l1.5-.5zM18 14l.4 1.1 1.1.4-1.1.4L18 17l-.4-1.1-1.1-.4 1.1-.4z" />
            </svg>
          </span>
          <div className="min-w-[12rem] flex-1">
            <p className="font-semibold">{t("Course wizard")}</p>
            <p className="text-muted">{t("Build a course in four short steps: lessons from a template, paste your vocabulary and questions.")}</p>
          </div>
          <Link to={`${base}/new`} className="ogc-plan-btn w-full rounded-full px-5 py-2.5 text-center text-sm font-semibold sm:w-auto">
            {t("Course wizard")}
          </Link>
        </div>
      ) : null}
      {review.length ? (
        <p className="flex items-center gap-2 rounded-ogc bg-amber-weak px-3 py-2 text-sm text-amber-ink" data-testid="to-review">
          <StatGlyph name="clock" />
          {t("Waiting for your review: {list}", { list: review.map((c) => c.title).join(", ") })}
        </p>
      ) : null}
      <div className="flex items-baseline justify-between gap-2 pt-1">
        <h2 className="text-lg font-semibold">{t("Courses")}</h2>
      </div>
      {courses.length > 3 ? (
        <div className="flex flex-wrap gap-2">
          <label className="relative min-w-[12rem] flex-1">
            <span className="sr-only">{t("Search courses")}</span>
            <svg className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
              <path d="M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5l-5-5" />
            </svg>
            <input
              type="search"
              placeholder={t("Search courses")}
              className="w-full rounded-full border border-border bg-surface py-2 pl-10 pr-4"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <select aria-label={t("Owner")} className="rounded-full border border-border bg-surface px-4 py-2" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">{t("Owned by anyone")}</option>
            {[...new Set(courses.map((c) => c.ownerName))].sort().map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <select aria-label={t("Status")} className="rounded-full border border-border bg-surface px-4 py-2" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">{t("Any status")}</option>
            <option value="published">{t("Published")}</option>
            <option value="in_review">{t("In review")}</option>
            <option value="draft">{t("Drafts")}</option>
          </select>
        </div>
      ) : null}
      {courses.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-muted">{t("No courses yet.")}</p>
      ) : shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-muted">{t("No course matches.")}</p>
      ) : (
        <ul aria-label="Course list" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((c, i) => (
            <li key={c.ref} data-tone={i % 4} className="ogc-tone group overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
              <Link to={`${base}/${c.ref}`} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                {c.cover && api.covers ? <CoverArt cover={c.cover} credit="text" className="h-36" /> : null}
                <div className="ogc-tone-head relative isolate flex items-start gap-3 p-4">
                  <svg className="ogc-tone-deco pointer-events-none absolute -right-6 -top-8 -z-10" width={120} height={120} viewBox="0 0 120 120"
                    fill="none" stroke="currentColor" strokeWidth={1.2} aria-hidden="true">
                    {[18, 30, 42, 54].map((r) => <circle key={r} cx={60} cy={60} r={r} />)}
                  </svg>
                  <span className="ogc-tone-solid inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold" aria-hidden="true">
                    {c.level ? (c.level.length > 3 ? c.level.slice(0, 2) : c.level) : <StatGlyph name="book" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 font-semibold leading-snug group-hover:underline">{c.title}</h3>
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {c.ref}
                      {c.school ? ` · ${placeLabel(c.school)}` : c.level ? ` · ${c.level}` : ""}
                    </p>
                  </div>
                </div>
                <div className="space-y-2.5 p-4 pt-3">
                  <div className="flex flex-wrap gap-1.5">
                    <Chip tone={STATUS_TONE[c.status]}>{t(AUTHORED_STATUS[c.status])}</Chip>
                    {c.publishedVersion ? <Chip>{`v${c.publishedVersion}`}</Chip> : null}
                    {c.canReview ? <Chip tone="warn" icon="clock">{t("Your review")}</Chip> : null}
                    {c.canEdit ? null : <Chip>{t("read only")}</Chip>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted [&_svg]:h-3.5 [&_svg]:w-3.5">
                    <span className="inline-flex items-center gap-1"><StatGlyph name="book" />{t("{n} lessons", { n: c.lessons })}</span>
                    <span className="inline-flex items-center gap-1"><StatGlyph name="users" />{c.ownerName}</span>
                    <span className="inline-flex items-center gap-1"><StatGlyph name="clock" />{formatCenterDate(c.updatedAt, locale)}</span>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {q.data.canCreate ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ogc-lg border border-dashed border-border p-3">
          <span className="w-full text-xs text-muted sm:w-auto">{t("Or start an empty course:")}</span>
          <input
            aria-label="New course title"
            placeholder={t("New course title")}
            className="w-full rounded-full border border-border bg-surface px-4 py-2 sm:w-auto sm:min-w-64 sm:flex-1"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
          />
          {school ? (
            <SchoolPlacePicker options={school} value={place} onChange={setPlace} />
          ) : (
            <input
              aria-label="New course level"
              placeholder={t("Level (A2, B1…)")}
              className="min-w-0 flex-1 rounded-full border border-border bg-surface px-4 py-2 sm:w-32 sm:flex-none"
              value={level}
              maxLength={20}
              onChange={(e) => setLevel(e.target.value)}
            />
          )}
          <Button
            variant="ghost"
            onClick={() => create.mutate()}
            disabled={create.isPending || (!!school && !place)}
          >
            {t("New course")}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted">{t("Your access does not include writing courses.")}</p>
      )}
      <Refused r={create.data} />
    </section>
  );
}
