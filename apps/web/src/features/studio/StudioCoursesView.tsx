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
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { AUTHORED_STATUS } from "./CourseEditorView";
import { CourseLibrary } from "./CourseLibrary";
import { useStudioLinksApi } from "./studioLinksApi";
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
            ? "Propose a published course for your class; center staff link it."
            : "Class teachers propose; you link, reject or unlink, and set weekly prep hours (they count in Workforce).",
        )}
      </p>
      {api.Banner ? <api.Banner /> : null}
      <CourseLibrary base={base} />
      <h2 className="pt-2 text-lg font-medium">{t("Classes")}</h2>
      {o.classes.length === 0 ? <EmptyState title="No classes in your view" /> : null}
      <ul className="space-y-3">
        {o.classes.map((c) => (
          <li key={c.id}>
            <ClassCard o={o} classId={c.id} base={base} />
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

function ClassCard({ o, classId, base }: { o: StudioOverview; classId: string; base: string }) {
  const { t, locale } = useI18n();
  const c = o.classes.find((x) => x.id === classId)!;
  const mine = o.links.filter((l) => l.classId === classId);
  const active = mine.find((l) => l.status === "linked") ?? null;
  const proposals = mine.filter((l) => l.status === "proposed");
  const past = mine.filter((l) => l.status === "rejected" || l.status === "unlinked");
  return (
    <Card>
      <section aria-label={`Class ${c.name}`} className="space-y-2 text-sm">
        <h2 className="font-semibold">
          {c.name}{" "}
          <span className="font-normal text-muted">
            · {c.centerName}
            {c.teacherName ? ` · ${c.teacherName}` : ""}
          </span>
        </h2>
        {active ? (
          <ActiveLink l={active} canLink={o.canLink} base={base} />
        ) : (
          <p className="text-muted">{t("No course linked.")}</p>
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
      </section>
    </Card>
  );
}

function CourseLine({ course, base }: { course: StudioCourse; base: string }) {
  const t = useT();
  return (
    <>
      <span className="font-medium">{course.title}</span>{" "}
      <span className="text-muted">
        · {course.ref}
        {course.version ? ` · v${course.version}` : ""} · {t("{n} lessons", { n: course.lessons })} ·{" "}
        {t(STATUS[course.status])} ·{" "}
        <Link to={`${base}/${course.ref}`} className="text-brand underline">
          {t("Open {ref}", { ref: course.ref })}
        </Link>
      </span>
    </>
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
    <div className="rounded-ogc border border-brand p-2" data-testid={`linked-${l.className}`}>
      <p>
        <span className="text-xs uppercase text-muted">{t("Linked")}</span>{" "}
        <CourseLine course={l.course} base={base} />
      </p>
      <p className="text-xs text-muted">
        {t("Linked by {who}", { who: l.decidedBy ?? "" })} {l.decidedAt ? formatCenterDate(l.decidedAt, locale) : ""}
        {l.proposedBy ? ` · ${t("proposed by {who}", { who: l.proposedBy })}` : ""} ·{" "}
        {t("prep {n} h / week", { n: l.prepHoursPerWeek })}
        {` ${t(l.prepHoursPerWeek ? "(counts in Workforce)" : "(not counted)")}`}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={() => setShow((x) => !x)}>
          {t(show ? "Hide completion · {name}" : "Show completion · {name}", { name: l.className })}
        </Button>
        {canLink ? (
          <>
            <input
              type="number"
              step="0.5"
              min={0}
              max={10}
              aria-label={`Prep hours per week · ${l.className}`}
              className="w-20 rounded-ogc border border-border bg-surface p-1"
              value={hours}
              onChange={(e) => setHours(e.target.value)}
            />
            <Button
              variant="ghost"
              onClick={() => act.mutate(() => api.setPrepHours(l.id, Number(hours)))}
            >
              {t("Save prep hours · {name}", { name: l.className })}
            </Button>
            <input
              aria-label={`Unlink reason · ${l.className}`}
              placeholder={t("Why unlink?")}
              className="rounded-ogc border border-border bg-surface p-1"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button variant="ghost" onClick={() => act.mutate(() => api.unlink(l.id, reason))}>
              {t("Unlink · {name}", { name: l.className })}
            </Button>
          </>
        ) : null}
      </div>
      <Refused r={act.data} />
      {show && p.data ? (
        <div className="mt-2 overflow-x-auto">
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
    <div className="rounded-ogc border border-border p-2" data-testid={`proposal-${p.course.ref}`}>
      <p>
        <span className="text-xs uppercase text-muted">{t("Proposed")}</span>{" "}
        <CourseLine course={p.course} base={base} />
      </p>
      <p className="text-xs text-muted">
        {t("by {who}", { who: p.proposedBy ?? "" })} {p.proposedAt ? formatCenterDate(p.proposedAt, locale) : ""}
        {canLink ? "" : ` · ${t("waiting for center staff")}`}
        {canLink && hasActive
          ? ` · ${t("the class already follows a course — unlink it first to link this one")}`
          : ""}
      </p>
      {p.mineToDecide ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input
            type="number"
            step="0.5"
            min={0}
            max={10}
            aria-label={`Prep hours for ${p.course.ref}`}
            className="w-20 rounded-ogc border border-border bg-surface p-1"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          />
          <Button
            disabled={hasActive}
            onClick={() => act.mutate(() => api.link(p.classId, p.course.ref, Number(hours)))}
          >
            {t("Link · {ref}", { ref: p.course.ref })}
          </Button>
          <input
            aria-label={`Reject reason · ${p.course.ref}`}
            placeholder={t("Why not?")}
            className="rounded-ogc border border-border bg-surface p-1"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button variant="ghost" onClick={() => act.mutate(() => api.reject(p.id, reason))}>
            {t("Reject · {label}", { label: p.course.ref })}
          </Button>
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
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {t(role === "staff" ? "Link a course · {name}" : "Propose a course · {name}", { name: className })}
      </Button>
    );
  return (
    <div className="space-y-1 rounded-ogc border border-border p-2">
      <input
        aria-label={`Search courses · ${className}`}
        placeholder={t("Search published courses")}
        className="w-full rounded-ogc border border-border bg-surface px-3 py-2"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="space-y-1" aria-label={`Course results · ${className}`}>
        {(r.data ?? []).map((c) => (
          <li key={c.ref} className="flex flex-wrap items-center gap-2">
            <CourseLine course={c} base={base} />
            {c.linkable ? (
              <Button
                variant="ghost"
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
