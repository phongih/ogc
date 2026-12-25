/*
 * Course Studio (owner decisions 22/11). OGC authors its own courses (lessons of blocks; draft →
 * review by a different person → immutable published version) and links a published course to a
 * class: the class teacher proposes, center staff link / reject / unlink and set weekly prep
 * hours (they count in Workforce). Completion comes from the learners' own progress in My
 * Learning. SYNTHETIC; EduOS is not involved. Shared by the demo (mock) and the Platform (API)
 * through StudioLinksApi; the course library inside needs CourseStudioApi too.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ClassCourseLink,
  StudioCourse,
  StudioCourseStatus,
  StudioOverview,
  StudioResult,
} from "@ogc/contracts";
import { formatCenterDate } from "../../lib/centerTime";
import { Button, Chip, EmptyState, ErrorState, PageHeader, Spinner, StatGlyph } from "../../ui";
import { AUTHORED_STATUS } from "./CourseEditorView";
import { CourseLibrary } from "./CourseLibrary";
import { useStudioLinksApi } from "./studioLinksApi";
import { useCourseStudioApi } from "./courseStudioApi";
import { useI18n, useT } from "../../i18n";

const STATUS: Record<StudioCourseStatus, string> = AUTHORED_STATUS;
const REFUSAL: Record<string, string> = {
  not_allowed: "Not allowed",
  not_found: "Not found.",
  invalid: "Not valid",
  invalid_step: "Not at this step",
  access_policy: "Your access policy does not allow this.",
};

function useAction() {
  const qc = useQueryClient();
  const api = useStudioLinksApi();
  return useMutation({
    mutationFn: (run: () => Promise<StudioResult>) => run(),
    onSuccess: () => api.onChanged(qc),
  });
}
function Refused({ r }: { r: StudioResult | undefined }) {
  const t = useT();
  if (!r || r.ok) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {t(REFUSAL[r.reason] ?? r.reason)}
      {r.detail ? `: ${r.detail}` : ""}
    </p>
  );
}

export function StudioCoursesView({
  back,
  base,
}: {
  back: { to: string; label: string } | null;
  base: string;
}) {
  const t = useT();
  const api = useStudioLinksApi();
  // K12-CS: a K-12 school's courses sit on a subject and grade
  const k12 = !!useCourseStudioApi().school;
  const q = useQuery({ queryKey: [...api.key, "overview"], queryFn: () => api.getOverview() });
  if (q.isLoading) return <Spinner label="Loading Course Studio" />;
  if (q.isError)
    return <ErrorState message="Could not load Course Studio." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Course Studio is for staff and class teachers" />;
  const o = q.data;
  return (
    <section className="space-y-4">
      <PageHeader
        title="Course Studio"
        subtitle={[t("Courses OGC writes · class links"), api.note].filter(Boolean).join(" · ")}
      />
      <p className="text-xs text-muted">
        {t(
          "Write a course as lessons of blocks; someone else reviews it before it is published. Learners take the course linked to their class in My Learning and stay on the version they started.",
        )}{" "}
        {t(
          o.role === "teacher"
            ? k12
              ? "Each course belongs to a subject and grade of the school. Propose a published course for your class; staff link it, and the programme's coordinator reviews courses."
              : "Propose a published course for your class; center staff link it."
            : "Class teachers propose; you link, reject or unlink, and set weekly prep hours (they count in Workforce).",
        )}
      </p>
      {api.Banner ? <api.Banner /> : null}
      <CourseLibrary base={base} />
      <h2 className="pt-2 text-lg font-semibold">{t("Classes")}</h2>
      {o.classes.length === 0 ? <EmptyState title="No classes in your view" /> : null}
      <ul className="grid gap-4 lg:grid-cols-2">
        {o.classes.map((c, i) => (
          <li key={c.id}>
            <ClassCard o={o} classId={c.id} base={base} tone={i % 4} />
          </li>
        ))}
      </ul>
      {back ? (
        <Link to={back.to} className="inline-block text-sm text-brand">
          ← {back.label}
        </Link>
      ) : null}
    </section>
  );
}

const field = "rounded-full border border-border bg-surface px-3 py-1.5 focus:border-brand focus:outline-none ogc-focus";

function initials(name: string) {
  const w = name.trim().split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[1][0] : name.slice(0, 2)).toUpperCase();
}

function ClassCard({ o, classId, base, tone }: { o: StudioOverview; classId: string; base: string; tone: number }) {
  const { t, locale } = useI18n();
  const c = o.classes.find((x) => x.id === classId)!;
  const mine = o.links.filter((l) => l.classId === classId);
  const active = mine.find((l) => l.status === "linked") ?? null;
  const proposals = mine.filter((l) => l.status === "proposed");
  const past = mine.filter((l) => l.status === "rejected" || l.status === "unlinked");
  return (
    <section aria-label={`Class ${c.name}`} data-tone={tone}
      className="ogc-tone h-full overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm">
      <header className="ogc-tone-head relative isolate flex items-center gap-3 p-4">
        <svg className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10" width={140} height={140} viewBox="0 0 140 140"
          fill="none" stroke="currentColor" strokeWidth={1.2} aria-hidden="true">
          {[20, 34, 48, 62].map((r) => <circle key={r} cx={70} cy={70} r={r} />)}
        </svg>
        <span className="ogc-tone-solid inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold" aria-hidden="true">
          {initials(c.name)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{c.name}</h2>
          <div className="mt-1 flex flex-wrap gap-1.5 text-xs [&_svg]:h-3.5 [&_svg]:w-3.5">
            <span className="ogc-tone-chip inline-flex items-center gap-1 rounded-full px-2.5 py-0.5"><StatGlyph name="building" />{c.centerName}</span>
            {c.teacherName ? (
              <span className="ogc-tone-chip inline-flex items-center gap-1 rounded-full px-2.5 py-0.5"><StatGlyph name="users" />{c.teacherName}</span>
            ) : null}
          </div>
        </div>
      </header>
      <div className="space-y-3 p-4">
        {active ? (
          <ActiveLink l={active} canLink={o.canLink} base={base} />
        ) : (
          <p className="rounded-2xl border border-dashed border-border px-4 py-4 text-center text-muted">{t("No course linked.")}</p>
        )}
        {proposals.map((p) => (
          <Proposal key={p.id} p={p} canLink={o.canLink} hasActive={!!active} base={base} />
        ))}
        <AddCourse
          classId={classId}
          className={c.name}
          role={o.role}
          hasActive={!!active}
          base={base}
        />
        {past.length ? (
          <details>
            <summary className="cursor-pointer text-xs text-muted">{t("Earlier ({n})", { n: past.length })}</summary>
            <ul className="mt-1 text-xs text-muted">
              {past.map((l) => (
                <li key={l.id}>
                  {l.course.title} · {t(`${l.status} by {who}`, { who: l.decidedBy ?? "" })}{" "}
                  {l.decidedAt ? formatCenterDate(l.decidedAt, locale) : ""}
                  {l.reason ? ` — ${l.reason}` : ""}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </section>
  );
}

function CourseLine({ course, base }: { course: StudioCourse; base: string }) {
  const t = useT();
  return (
    <span className="block min-w-0">
      <span className="block font-semibold">{course.title}</span>
      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <span>{course.ref}</span>
        {course.version ? <Chip>{`v${course.version}`}</Chip> : null}
        <Chip icon="book">{t("{n} lessons", { n: course.lessons })}</Chip>
        <Chip tone={course.status === "published" ? "success" : course.status === "in_review" ? "warn" : "plain"}>{t(STATUS[course.status])}</Chip>
        <Link to={`${base}/${course.ref}`} className="font-medium text-brand hover:underline">
          {t("Open {ref}", { ref: course.ref })}
          <span aria-hidden="true"> →</span>
        </Link>
      </span>
    </span>
  );
}

function ActiveLink({ l, canLink, base }: { l: ClassCourseLink; canLink: boolean; base: string }) {
  const { t, locale } = useI18n();
  const api = useStudioLinksApi();
  const act = useAction();
  const [hours, setHours] = useState(String(l.prepHoursPerWeek));
  const [reason, setReason] = useState("");
  const [show, setShow] = useState(false);
  const p = useQuery({
    queryKey: [...api.key, "progress", l.id],
    queryFn: () => api.progress(l.id),
    enabled: show,
  });
  return (
    <div className="ogc-linked rounded-2xl border p-3" data-testid={`linked-${l.className}`}>
      <div className="flex items-start gap-3">
        <span className="ogc-tone-solid inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl [&_svg]:h-[18px] [&_svg]:w-[18px]" aria-hidden="true">
          <StatGlyph name="book" />
        </span>
        <div className="min-w-0 flex-1">
          <Chip tone="success" icon="check">{t("Linked")}</Chip>{" "}
          <span className="mt-1 block"><CourseLine course={l.course} base={base} /></span>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">
        {t("Linked by {who}", { who: l.decidedBy ?? "" })} {l.decidedAt ? formatCenterDate(l.decidedAt, locale) : ""}
        {l.proposedBy ? ` · ${t("proposed by {who}", { who: l.proposedBy })}` : ""} ·{" "}
        {t("prep {n} h / week", { n: l.prepHoursPerWeek })}
        {` ${t(l.prepHoursPerWeek ? "(counts in Workforce)" : "(not counted)")}`}
      </p>
      <div className="mt-3 space-y-2">
        <Button variant="ghost" className="!px-3 !py-1.5" onClick={() => setShow((x) => !x)}
          aria-label={t(show ? "Hide completion · {name}" : "Show completion · {name}", { name: l.className })}>
          {t(show ? "Hide completion" : "Show completion")}
        </Button>
        {canLink ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">{t("Prep hours / week")}</span>
              <input
                type="number"
                step="0.5"
                min={0}
                max={10}
                aria-label={`Prep hours per week · ${l.className}`}
                className={`${field} w-20`}
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
              <Button
                variant="ghost"
                className="!px-3 !py-1.5"
                aria-label={t("Save prep hours · {name}", { name: l.className })}
                onClick={() => act.mutate(() => api.setPrepHours(l.id, Number(hours)))}
              >
                {t("Save")}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={`Unlink reason · ${l.className}`}
                placeholder={t("Why unlink?")}
                className={`${field} min-w-[10rem] flex-1`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <Button variant="ghost" className="!px-3 !py-1.5 text-danger"
                aria-label={t("Unlink · {name}", { name: l.className })}
                onClick={() => act.mutate(() => api.unlink(l.id, reason))}>
                {t("Unlink")}
              </Button>
            </div>
          </>
        ) : null}
      </div>
      <Refused r={act.data} />
      {show && p.data ? (
        <div className="mt-3 overflow-x-auto rounded-xl bg-surface p-2">
        <table className="w-full min-w-[480px] text-sm" aria-label={`Completion · ${l.className}`}>
          <thead>
            <tr className="text-left text-muted">
              {["Learner", "Version", "Lessons completed", "Last activity"].map((h) => (
                <th key={h} scope="col" className="py-1 pr-3 font-normal">
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.data.map((r) => (
              <tr key={r.learnerId} className="border-t border-border">
                <td className="py-1 pr-3">{r.name}</td>
                <td className="py-1 pr-3">{r.version ? `v${r.version}` : "—"}</td>
                <td className="py-1 pr-3">
                  {t("{n} of {total}", { n: r.completedLessons, total: r.totalLessons })} ({r.pct}%)
                </td>
                <td className="py-1 pr-3">
                  {r.lastActivityAt ? formatCenterDate(r.lastActivityAt, locale) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
    </div>
  );
}

function Proposal({
  p,
  canLink,
  hasActive,
  base,
}: {
  p: ClassCourseLink;
  canLink: boolean;
  hasActive: boolean;
  base: string;
}) {
  const { t, locale } = useI18n();
  const api = useStudioLinksApi();
  const act = useAction();
  const [reason, setReason] = useState("");
  const [hours, setHours] = useState("0");
  return (
    <div className="ogc-proposed rounded-2xl border p-3" data-testid={`proposal-${p.course.ref}`}>
      <Chip tone="warn" icon="clock">{t("Proposed")}</Chip>{" "}
      <span className="mt-1 block"><CourseLine course={p.course} base={base} /></span>
      <p className="mt-2 text-xs text-muted">
        {t("by {who}", { who: p.proposedBy ?? "" })} {p.proposedAt ? formatCenterDate(p.proposedAt, locale) : ""}
        {canLink ? "" : ` · ${t("waiting for center staff")}`}
        {canLink && hasActive
          ? ` · ${t("the class already follows a course — unlink it first to link this one")}`
          : ""}
      </p>
      {p.mineToDecide ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">{t("Prep hours / week")}</span>
            <input
              type="number"
              step="0.5"
              min={0}
              max={10}
              aria-label={`Prep hours for ${p.course.ref}`}
              className={`${field} w-20`}
              value={hours}
              onChange={(e) => setHours(e.target.value)}
            />
            <Button
              className="!px-4 !py-1.5"
              disabled={hasActive}
              aria-label={t("Link · {ref}", { ref: p.course.ref })}
              onClick={() => act.mutate(() => api.link(p.classId, p.course.ref, Number(hours)))}
            >
              {t("Link")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label={`Reject reason · ${p.course.ref}`}
              placeholder={t("Why not?")}
              className={`${field} min-w-[10rem] flex-1`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button variant="ghost" className="!px-3 !py-1.5"
              aria-label={t("Reject · {label}", { label: p.course.ref })}
              onClick={() => act.mutate(() => api.reject(p.id, reason))}>
              {t("Reject")}
            </Button>
          </div>
        </div>
      ) : null}
      <Refused r={act.data} />
    </div>
  );
}

function AddCourse({
  classId,
  className,
  role,
  hasActive,
  base,
}: {
  classId: string;
  className: string;
  role: "staff" | "teacher";
  hasActive: boolean;
  base: string;
}) {
  const t = useT();
  const api = useStudioLinksApi();
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const r = useQuery({
    queryKey: [...api.key, "search", query],
    queryFn: () => api.searchCourses(query),
    enabled: open,
  });
  if (role === "staff" && hasActive) return null; // one course per class: unlink first
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t(role === "staff" ? "Link a course · {name}" : "Propose a course · {name}", { name: className })}
        className="ogc-tone-soft inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition hover:brightness-95"
      >
        <span aria-hidden="true" className="text-base leading-none">+</span>
        {t(role === "staff" ? "Link a course" : "Propose a course")}
      </button>
    );
  return (
    <div className="space-y-2 rounded-2xl bg-surface-2 p-3">
      <input
        aria-label={`Search courses · ${className}`}
        placeholder={t("Search published courses")}
        className={`${field} w-full !py-2`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="space-y-2" aria-label={`Course results · ${className}`}>
        {(r.data ?? []).map((c) => (
          <li key={c.ref} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface p-2.5">
            <span className="min-w-0 flex-1">
            <CourseLine course={c} base={base} />
            </span>
            {c.linkable ? (
              <Button
                variant="ghost"
                className="!px-3 !py-1.5"
                onClick={() =>
                  act.mutate(() =>
                    role === "staff" ? api.link(classId, c.ref, 0) : api.propose(classId, c.ref),
                  )
                }
              >
                {t(role === "staff" ? "Link {ref}" : "Propose {ref}", { ref: c.ref })}
              </Button>
            ) : (
              <span className="text-xs text-muted">{t("cannot be linked — no published version")}</span>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="text-xs text-muted" onClick={() => setOpen(false)}>
        {t("Close")}
      </button>
      <Refused r={act.data} />
    </div>
  );
}
