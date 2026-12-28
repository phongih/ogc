/*
 * CP-2 (owner 27/12): year plans. The programme's coordinator sets each subject and grade's frame
 * (units, weeks, summative criteria, standards to cover, due dates); the Subject Lead picks the
 * Course Studio course that holds the year's units and submits it; the coordinator approves it or
 * sends it back. OGC checks the plan against its frame. Parallel classes follow the approved plan.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type {
  CurriculumFrame,
  PlanState,
  PlansView,
  SchoolOverview,
  YearPlan,
} from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT, Problem, useSchoolWrite } from "./schoolKit";

const STATE: Record<PlanState | "none", { label: string; cls: string }> = {
  none: { label: "No plan", cls: "bg-surface-2 text-muted" },
  draft: { label: "Draft", cls: "bg-amber-weak text-amber-ink" },
  submitted: { label: "Submitted", cls: "bg-brand-weak text-brand" },
  approved: { label: "Approved", cls: "bg-success-weak text-success-ink" },
  archived: { label: "Archived", cls: "bg-surface-2 text-muted" },
};
type Row = PlansView["rows"][number];
const keyOf = (subjectId: string, gradeId: string | null) => `${subjectId}:${gradeId ?? "-"}`;

export function PlansTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const s = useSignedIn();
  const years = useMemo(
    () =>
      o.years
        .filter((y) => o.programmes.find((p) => p.id === y.programmeId)?.kind === "core")
        .map((y) => ({
          ...y,
          name: `${o.programmes.find((p) => p.id === y.programmeId)?.name ?? ""} · ${y.label}`,
        })),
    [o],
  );
  const [yearId, setYearId] = useState(
    () =>
      years.find(
        (y) => y.current && o.programmes.find((p) => p.id === y.programmeId)?.preset === "ib_myp",
      )?.id ??
      years.find((y) => y.current)?.id ??
      years[0]?.id ??
      "",
  );
  const [open, setOpen] = useState("");
  const q = useQuery({
    queryKey: ["school", "plans", yearId],
    queryFn: () => platformApi.schoolPlans(s, yearId),
    enabled: !!yearId,
  });
  if (!years.length) return <p className="text-sm text-muted">{t("No school year yet.")}</p>;
  const v = q.data;
  const groups = v ? [...new Set(v.rows.map((r) => r.group.trim()))] : [];
  const planOf = (r: Row) =>
    v?.plans.find((p) => p.subjectId === r.subjectId && p.gradeId === r.gradeId);
  const frameOf = (r: Row) =>
    v?.frames.find((f) => f.subjectId === r.subjectId && f.gradeId === r.gradeId);
  const count = (st: PlanState | "none") =>
    v ? v.rows.filter((r) => (planOf(r)?.state ?? "none") === st).length : 0;
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 className="font-semibold">{t("Year plans")}</h2>
            <p className="text-sm text-muted">
              {t(
                "The coordinator sets each subject's frame for the year; the Subject Lead picks the course that holds the year's units and submits it; the coordinator approves it. Parallel classes then follow the plan.",
              )}
            </p>
          </div>
          <select
            className={INPUT}
            aria-label={t("School year")}
            value={yearId}
            onChange={(e) => {
              setYearId(e.target.value);
              setOpen("");
            }}
          >
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name}
              </option>
            ))}
          </select>
        </div>
        {v ? (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {(["none", "draft", "submitted", "approved"] as const).map((st) => (
              <span key={st} className={`rounded-full px-2.5 py-1 ${STATE[st].cls}`}>
                {t(STATE[st].label)} {count(st)}
              </span>
            ))}
            <span className="rounded-full bg-surface-2 px-2.5 py-1 text-muted">
              {t("Frames set")} {v.frames.length}/{v.rows.length}
            </span>
          </div>
        ) : null}
      </Card>
      {q.isLoading ? (
        <Spinner label="Loading" />
      ) : q.isError || !v ? (
        <ErrorState message="Could not load." onRetry={() => q.refetch()} />
      ) : v.rows.length === 0 ? (
        <p className="text-sm text-muted">{t("No subject in this programme yet.")}</p>
      ) : (
        groups.map((g) => (
          <Card key={g || "-"}>
            <h3 className="mb-2 font-semibold">{g || t("No subject group")}</h3>
            <ul className="divide-y divide-border">
              {v.rows
                .filter((r) => r.group.trim() === g)
                .map((r) => {
                  const k = keyOf(r.subjectId, r.gradeId);
                  const p = planOf(r);
                  const f = frameOf(r);
                  return (
                    <li key={k} className="py-2">
                      <button
                        type="button"
                        className="flex w-full flex-wrap items-center gap-2 text-left text-sm"
                        aria-expanded={open === k}
                        onClick={() => setOpen(open === k ? "" : k)}
                      >
                        <span className="min-w-56 font-medium">
                          {r.subject}
                          {r.grade ? <span className="text-muted"> · {r.grade}</span> : null}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs ${STATE[p?.state ?? "none"].cls}`}
                        >
                          {t(STATE[p?.state ?? "none"].label)}
                          {p?.teaching ? ` · ${t("teaching")}` : ""}
                        </span>
                        {p ? <CheckBadges p={p} /> : null}
                        <span className="ml-auto text-xs text-muted">
                          {f ? frameLine(f, t) : t("No frame yet")}
                        </span>
                      </button>
                      {open === k ? (
                        <RowPanel v={v} r={r} p={p} f={f} later={laterYears(o, v)} />
                      ) : null}
                    </li>
                  );
                })}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}

/** the later school years of the plan's programme (next year's plan goes there) */
function laterYears(o: SchoolOverview, v: PlansView) {
  const here = o.years.find((y) => y.id === v.yearId);
  return o.years
    .filter((y) => y.programmeId === v.programmeId && !!here && y.startsOn > here.startsOn)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
}

function frameLine(f: CurriculumFrame, t: ReturnType<typeof useT>) {
  const parts: string[] = [];
  if (f.unitsMin != null || f.unitsMax != null)
    parts.push(t("{a}–{b} units", { a: f.unitsMin ?? "…", b: f.unitsMax ?? "…" }));
  if (f.weeks != null) parts.push(t("{n} weeks", { n: f.weeks }));
  if (f.summativeMin != null) parts.push(t("each criterion ≥ {n}", { n: f.summativeMin }));
  if (f.standardsPct != null) parts.push(t("standards {n}%", { n: f.standardsPct }));
  if (f.submitBy) parts.push(t("due {d}", { d: f.submitBy }));
  return parts.join(" · ") || t("Frame set");
}

/** ✓ / ✗ of the plan's checks against its frame */
function CheckBadges({ p }: { p: YearPlan }) {
  const t = useT();
  const all = [
    p.check.units.ok,
    p.check.weeks.ok,
    ...p.check.criteria.map((c) => c.ok),
    p.check.standards.ok,
  ].filter((x): x is boolean => x !== null);
  const bad = all.filter((x) => !x).length;
  const late = p.check.late.submit || p.check.late.approve;
  if (!all.length && !late) return null;
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs ${bad || late ? "bg-danger-weak text-danger" : "bg-success-weak text-success-ink"}`}
    >
      {bad
        ? t("{n} of {m} checks to fix", { n: bad, m: all.length })
        : t("{m} checks met", { m: all.length })}
      {late ? ` · ${t("late")}` : ""}
    </span>
  );
}

function RowPanel({
  v,
  r,
  p,
  f,
  later,
}: {
  v: PlansView;
  r: Row;
  p: YearPlan | undefined;
  f: CurriculumFrame | undefined;
  later: SchoolOverview["years"];
}) {
  const t = useT();
  const canPlan = v.canPlan.includes(r.subjectId);
  return (
    <div className="mt-2 grid gap-3 rounded-ogc bg-surface-2 p-3 text-sm lg:grid-cols-2">
      <div>
        <h4 className="mb-1 font-semibold">{t("Frame")}</h4>
        {v.canFrame ? (
          <FrameForm v={v} r={r} f={f} />
        ) : f ? (
          <p>
            {frameLine(f, t)}
            {f.note ? <span className="block text-xs text-muted">{f.note}</span> : null}
          </p>
        ) : (
          <p className="text-muted">{t("The coordinator has not set the frame yet.")}</p>
        )}
      </div>
      <div>
        <h4 className="mb-1 font-semibold">{t("Year plan")}</h4>
        {p ? (
          <PlanPanel v={v} r={r} p={p} canPlan={canPlan} later={later} />
        ) : canPlan ? (
          <div className="space-y-3">
            <NewPlan v={v} r={r} />
            <FromManagebac v={v} r={r} />
          </div>
        ) : (
          <p className="text-muted">{t("No plan yet.")}</p>
        )}
      </div>
    </div>
  );
}

function FrameForm({ v, r, f }: { v: PlansView; r: Row; f: CurriculumFrame | undefined }) {
  const t = useT();
  const save = useSchoolWrite();
  const str = (x: number | string | null | undefined) => (x == null ? "" : String(x));
  const [x, setX] = useState({
    unitsMin: str(f?.unitsMin),
    unitsMax: str(f?.unitsMax),
    weeks: str(f?.weeks),
    summativeMin: str(f?.summativeMin),
    standardsPct: str(f?.standardsPct),
    submitBy: str(f?.submitBy),
    approveBy: str(f?.approveBy),
    note: str(f?.note),
  });
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  const field = (k: keyof typeof x, label: string, type = "number") => (
    <Field label={label}>
      <input
        className={`${INPUT} w-36`}
        type={type}
        min={0}
        value={x[k]}
        onChange={(e) => setX({ ...x, [k]: e.target.value })}
      />
    </Field>
  );
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({
          path: "/frames",
          body: {
            yearId: v.yearId,
            subjectId: r.subjectId,
            gradeId: r.gradeId,
            unitsMin: num(x.unitsMin),
            unitsMax: num(x.unitsMax),
            weeks: num(x.weeks),
            summativeMin: num(x.summativeMin),
            standardsPct: num(x.standardsPct),
            submitBy: x.submitBy || null,
            approveBy: x.approveBy || null,
            note: x.note.trim() || null,
          },
        });
      }}
    >
      <div className="flex flex-wrap gap-2">
        {field("unitsMin", "Units, at least")}
        {field("unitsMax", "Units, at most")}
        {field("weeks", "Weeks covered")}
        {field("summativeMin", "Each criterion assessed summatively, at least")}
        {field("standardsPct", "Standards covered (%)")}
        {field("submitBy", "Plan due", "date")}
        {field("approveBy", "Approved by", "date")}
      </div>
      <Field label="Note to the Subject Lead">
        <textarea
          className={INPUT}
          rows={2}
          maxLength={2000}
          value={x.note}
          onChange={(e) => setX({ ...x, note: e.target.value })}
        />
      </Field>
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={save.isPending}>
          {t("Save the frame")}
        </Button>
        {save.data?.ok ? <span className="text-xs text-success">{t("Saved")}</span> : null}
        <Problem r={save.data} />
      </div>
    </form>
  );
}

const coursesFor = (v: PlansView, r: Row) =>
  v.courses.filter((c) => c.subjectId === r.subjectId && (!c.gradeId || c.gradeId === r.gradeId));

function NewPlan({ v, r }: { v: PlansView; r: Row }) {
  const t = useT();
  const save = useSchoolWrite();
  const options = coursesFor(v, r);
  const [ref, setRef] = useState(options[0]?.ref ?? "");
  if (!options.length)
    return (
      <p className="text-muted">
        {t("No course of this subject yet.")}{" "}
        <Link className="text-brand underline" to="/courses/new">
          {t("Create a course")}
        </Link>
      </p>
    );
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Course holding the year's units">
        <select className={INPUT} value={ref} onChange={(e) => setRef(e.target.value)}>
          {options.map((c) => (
            <option key={c.ref} value={c.ref}>
              {c.title} · {c.ownerName}
            </option>
          ))}
        </select>
      </Field>
      <Button
        disabled={!ref || save.isPending}
        onClick={() =>
          save.mutate({
            path: "/plans",
            body: { yearId: v.yearId, subjectId: r.subjectId, gradeId: r.gradeId, courseRef: ref },
          })
        }
      >
        {t("Start the plan")}
      </Button>
      <Problem r={save.data} />
    </div>
  );
}

function PlanPanel({
  v,
  r,
  p,
  canPlan,
  later,
}: {
  v: PlansView;
  r: Row;
  p: YearPlan;
  canPlan: boolean;
  later: SchoolOverview["years"];
}) {
  const t = useT();
  const save = useSchoolWrite();
  const [note, setNote] = useState("");
  const act = (body: object) => save.mutate({ path: `/plans/${p.id}`, body });
  const c = p.check;
  const mark = (ok: boolean | null) => (ok === null ? "" : ok ? "✓ " : "✗ ");
  const options = coursesFor(v, r);
  return (
    <div className="space-y-2">
      <p>
        <Link
          className="font-medium text-brand underline"
          to={`/courses/${encodeURIComponent(p.courseRef)}`}
        >
          {p.courseTitle}
        </Link>
        <span className="ml-2 text-xs text-muted">
          {t("{n} of {m} classes follow it", { n: p.following, m: p.classes })}
        </span>
      </p>
      {p.tasks?.total ? (
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <span>
            {t("Tasks linked to a unit or criteria: {a} of {b}", {
              a: p.tasks.linked,
              b: p.tasks.total,
            })}
          </span>
          {canPlan && p.tasks.linked < p.tasks.total ? (
            <button
              type="button"
              className="font-semibold text-brand hover:underline"
              disabled={save.isPending}
              onClick={() => act({ action: "link-tasks" })}
            >
              {t("Accept OGC's suggestions in every class")}
            </button>
          ) : null}
          {save.data?.ok && save.data.linked !== undefined ? (
            <span className="text-success">{t("{n} tasks linked", { n: save.data.linked })}</span>
          ) : null}
        </p>
      ) : null}
      {p.state === "draft" && canPlan && options.length > 1 ? (
        <select
          className={INPUT}
          aria-label={t("Course holding the year's units")}
          value={p.courseRef}
          onChange={(e) => act({ action: "course", courseRef: e.target.value })}
        >
          {options.map((o) => (
            <option key={o.ref} value={o.ref}>
              {o.title} · {o.ownerName}
            </option>
          ))}
        </select>
      ) : null}
      <ul className="space-y-0.5 text-xs">
        <li>
          {mark(c.units.ok)}
          {t("Units: {n}", { n: c.units.n })}
          {c.units.min != null || c.units.max != null
            ? ` (${t("frame {a}–{b}", { a: c.units.min ?? "…", b: c.units.max ?? "…" })})`
            : ""}
        </li>
        <li>
          {mark(c.weeks.ok)}
          {t("Weeks: {n}", { n: c.weeks.n })}
          {c.weeks.target != null ? ` / ${c.weeks.target}` : ""}
        </li>
        {c.criteria.map((x) => (
          <li key={x.id}>
            {mark(x.ok)}
            {t("Criterion {code} assessed summatively in {n} units", { code: x.code, n: x.n })}
            {x.min != null ? ` / ${x.min}` : ""}
          </li>
        ))}
        {c.standards.total ? (
          <li>
            {mark(c.standards.ok)}
            {t("Standards covered: {a} of {b}", { a: c.standards.covered, b: c.standards.total })}
            {c.standards.target != null ? ` / ${c.standards.target}%` : ""}
          </li>
        ) : null}
        {c.late.submit ? (
          <li className="text-danger">{t("The plan is past its due date.")}</li>
        ) : null}
        {c.late.approve ? (
          <li className="text-danger">{t("The plan is past its approval date.")}</li>
        ) : null}
      </ul>
      {p.returnNote && p.state === "draft" ? (
        <p className="rounded-ogc border border-amber bg-amber/10 px-2 py-1 text-xs">
          {t("Sent back by {who}: {note}", { who: p.decidedBy ?? "", note: p.returnNote })}
        </p>
      ) : null}
      {p.submittedBy && p.state !== "draft" ? (
        <p className="text-xs text-muted">
          {t("Submitted by {who} on {d}", {
            who: p.submittedBy,
            d: (p.submittedAt ?? "").slice(0, 10),
          })}
          {p.state === "approved" && p.decidedBy
            ? ` · ${t("approved by {who} on {d}", { who: p.decidedBy, d: (p.decidedAt ?? "").slice(0, 10) })}`
            : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {p.state === "draft" && canPlan ? (
          <Button disabled={save.isPending} onClick={() => act({ action: "submit" })}>
            {t("Submit to the coordinator")}
          </Button>
        ) : null}
        {p.state === "submitted" && v.canFrame ? (
          <Button disabled={save.isPending} onClick={() => act({ action: "approve" })}>
            {t("Approve")}
          </Button>
        ) : null}
        {p.state === "approved" && v.canFrame && p.following < p.classes ? (
          <Button
            variant="ghost"
            disabled={save.isPending}
            onClick={() => act({ action: "follow" })}
          >
            {t("All classes follow this plan")}
          </Button>
        ) : null}
        {v.canFrame ? (
          <Button
            variant="ghost"
            disabled={save.isPending}
            onClick={() => {
              if (window.confirm(t("Archive this plan?"))) act({ action: "archive" });
            }}
          >
            {t("Archive")}
          </Button>
        ) : null}
      </div>
      {canPlan && later.length ? <NextYear p={p} later={later} /> : null}
      {(p.state === "submitted" || p.state === "approved") && v.canFrame ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${INPUT} min-w-56 flex-1`}
            aria-label={t("Note for the Subject Lead")}
            placeholder={t("Note for the Subject Lead")}
            value={note}
            maxLength={2000}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            variant="ghost"
            disabled={!note.trim() || save.isPending}
            onClick={() => act({ action: "return", note: note.trim() })}
          >
            {t("Send back")}
          </Button>
        </div>
      ) : null}
      <Problem r={save.data} />
    </div>
  );
}

/** CP-2b: start the plan from this year's ManageBac units (copied into a new course of OGC) */
function FromManagebac({ v, r }: { v: PlansView; r: Row }) {
  const t = useT();
  const s = useSignedIn();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const save = useSchoolWrite();
  const q = useQuery({
    queryKey: ["school", "plans", "mb", v.yearId, r.subjectId, r.gradeId],
    queryFn: () => platformApi.schoolMbPlanUnits(s, v.yearId, r.subjectId, r.gradeId),
    enabled: open,
  });
  if (!open)
    return (
      <button
        type="button"
        className="text-xs font-semibold text-brand hover:underline"
        onClick={() => setOpen(true)}
      >
        {t("Or start from this year's ManageBac units")}
      </button>
    );
  if (q.isLoading) return <Spinner label="Loading" />;
  const units = q.data?.units ?? [];
  if (!units.length)
    return <p className="text-xs text-muted">{t("No ManageBac unit for this subject.")}</p>;
  const chosen = picked ?? new Set(units.filter((u) => u.thisYear).map((u) => u.id));
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">
        {t(
          "The chosen units are copied, with their planner, into a new course of OGC that becomes the plan. ManageBac keeps its own.",
        )}
      </p>
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {units.map((u) => (
          <li key={u.id}>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={chosen.has(u.id)}
                onChange={() => {
                  const n = new Set(chosen);
                  if (n.has(u.id)) n.delete(u.id);
                  else n.add(u.id);
                  setPicked(n);
                }}
              />
              <span className="min-w-0 flex-1">
                {u.title}
                <span className="ml-2 text-xs text-muted">
                  {[
                    u.startsOn,
                    u.weeks ? t("{n} weeks", { n: u.weeks }) : null,
                    u.classes ? t("{n} classes this year", { n: u.classes }) : null,
                    u.thisYear ? null : t("not this year"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={!chosen.size || save.isPending}
          onClick={() =>
            save.mutate({
              path: "/plans/from-managebac",
              body: {
                yearId: v.yearId,
                subjectId: r.subjectId,
                gradeId: r.gradeId,
                unitIds: units.filter((u) => chosen.has(u.id)).map((u) => u.id),
              },
            })
          }
        >
          {t("Start the plan from {n} units", { n: chosen.size })}
        </Button>
        <Problem r={save.data} />
      </div>
    </div>
  );
}

/** CP-2b: next year's plan, a copy of this one (its units move with the year) */
function NextYear({ p, later }: { p: YearPlan; later: SchoolOverview["years"] }) {
  const t = useT();
  const save = useSchoolWrite();
  const [to, setTo] = useState(later[0]?.id ?? "");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        className={INPUT}
        aria-label={t("Next school year")}
        value={to}
        onChange={(e) => setTo(e.target.value)}
      >
        {later.map((y) => (
          <option key={y.id} value={y.id}>
            {y.label}
          </option>
        ))}
      </select>
      <Button
        variant="ghost"
        disabled={!to || save.isPending}
        onClick={() => save.mutate({ path: `/plans/${p.id}/next`, body: { yearId: to } })}
      >
        {t("Create next year's plan from this one")}
      </Button>
      {save.data?.ok ? (
        <span className="text-xs text-success">{t("Created as a draft in that year.")}</span>
      ) : (
        <Problem r={save.data} />
      )}
    </div>
  );
}
