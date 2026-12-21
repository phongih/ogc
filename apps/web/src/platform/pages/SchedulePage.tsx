// Center schedule for staff (real API). Every change comes back as a ScheduleResult; refusals and
// clashes are shown as the API words them, and the schedule is re-read after every change.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClassSchedule, ScheduledSession, ScheduleResult, TeacherRef } from "@ogc/contracts";
import type { ReactNode } from "react";
import { Button, EmptyState, ErrorState, PageHeader, Spinner, StatGlyph, StatTile, type StatIconName } from "../../ui";
import { CENTER_TZ, centerLocalToIso, isoToCenterLocal } from "../../lib/centerTime";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { LoadHintView } from "../../features/workforce/LoadHintView";
import { PlatformWorkforceApi, PolicyBanner } from "../workforce";
import { useI18n, useT } from "../../i18n";

const field = "w-full rounded-xl border border-border bg-surface px-3 py-2 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20";

export const REFUSAL_TEXT: Record<string, string> = {
  not_found: "Not found in this organization.",
  not_staff: "Only center staff can change the schedule.",
  in_past: "The new time must be in the future.",
  already_started:
    "This session has started or been marked; it can no longer be moved or cancelled.",
  cancelled: "This session is already cancelled.",
  unknown_teacher: "Unknown teacher.",
  same_teacher: "The substitute must be someone other than the class teacher.",
  clash: "The teacher is already busy at that time.",
  access_policy: "Your access policy does not allow this here.",
};

function Outcome({ r }: { r: ScheduleResult | undefined }) {
  const t = useT();
  if (!r) return null;
  if (r.ok)
    return (
      <p role="status" className="text-sm text-muted">
        {t("Saved.")}
      </p>
    );
  return (
    <div role="alert" className="text-sm text-danger" data-testid="refusal">
      <p>{t(REFUSAL_TEXT[r.reason] ?? r.reason)}</p>
      {r.clashes?.length ? (
        <ul className="list-disc pl-5">
          {r.clashes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function useChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (run: () => Promise<ScheduleResult>) => run(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["schedule"] }),
  });
}

/** The parts of a session time in center time, for the date tile: "T2" · "21" · "Th12" · "17:01". */
function partsOf(iso: string, locale: string) {
  const get = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: CENTER_TZ, ...o }).format(new Date(iso));
  return {
    weekday: get({ weekday: "short" }),
    day: get({ day: "2-digit" }),
    month: get({ month: "short" }),
    year: get({ year: "numeric" }),
    time: get({ hour: "2-digit", minute: "2-digit", hour12: false }),
  };
}

type ChipTone = "plain" | "success" | "info" | "warn" | "muted" | "accent";
const CHIP: Record<ChipTone, string> = {
  plain: "border border-border bg-surface text-fg/80",
  success: "bg-success-weak text-success-ink",
  info: "bg-brand-weak text-brand-ink",
  warn: "bg-amber-weak text-amber-ink",
  muted: "bg-surface-2 text-muted line-through",
  accent: "ogc-tone-soft",
};

function Chip({ tone = "plain", icon, children }: { tone?: ChipTone; icon?: StatIconName; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium [&_svg]:h-3.5 [&_svg]:w-3.5 ${CHIP[tone]}`}>
      {icon ? <StatGlyph name={icon} /> : null}
      {children}
    </span>
  );
}

function SessionRow({
  cls,
  s,
  teachers,
}: {
  cls: ClassSchedule;
  s: ScheduledSession;
  teachers: TeacherRef[];
}) {
  const { t, locale } = useI18n();
  const session = useSignedIn();
  const change = useChange();
  const [editing, setEditing] = useState(false);
  const [at, setAt] = useState(isoToCenterLocal(s.at));
  const [replacement, setReplacement] = useState("");
  const editable = s.state === "scheduled" && !s.started && !s.marked;
  const iso = (v: string) => centerLocalToIso(v) ?? "";
  const d = partsOf(s.at, locale);
  const cancelled = s.state === "cancelled";
  return (
    <li
      className={`rounded-2xl border border-border bg-surface p-3 transition-shadow hover:shadow-sm ${cancelled ? "opacity-70" : ""}`}
      data-testid={`session-${s.id}`}
    >
      <div className="flex items-start gap-3">
        <div className="ogc-tone-soft flex w-14 shrink-0 flex-col items-center rounded-xl py-1.5 leading-tight" aria-hidden="true">
          <span className="text-[11px] font-semibold uppercase">{d.weekday}</span>
          <span className="text-xl font-bold tabular-nums">{d.day}</span>
          <span className="text-[11px]">{d.month}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="sr-only">{`${d.weekday}, ${d.day} ${d.month} ${d.year},`}</span>
            <span className={`text-lg font-semibold tabular-nums ${cancelled ? "line-through" : ""}`}>{d.time}</span>
            <span className="min-w-0 truncate text-sm text-muted">{s.title}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {cancelled ? <Chip tone="muted">{t("cancelled")}</Chip> : null}
            {s.marked ? (
              <Chip tone="success" icon="check">{t("marked")}</Chip>
            ) : s.started ? (
              <Chip tone="info" icon="clock">{t("started")}</Chip>
            ) : null}
            {s.kind === "makeup" ? <Chip tone="warn">{t("make-up")}</Chip> : null}
            {s.substitute ? <Chip tone="accent" icon="users">{t("substitute: {name}", { name: s.substitute.name })}</Chip> : null}
            {s.heldBy ? <Chip icon="users">{t("held by {name}", { name: s.heldBy.name })}</Chip> : null}
          </div>
        </div>
        {editable ? (
          <button
            type="button"
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium transition ${editing ? "bg-surface-2 text-fg" : "ogc-tone-soft hover:brightness-95"}`}
            aria-expanded={editing}
            onClick={() => setEditing((x) => !x)}
          >
            {t(editing ? "Close" : "Change")}
          </button>
        ) : null}
      </div>
      {editable && editing ? (
        <div className="mt-3 grid gap-3 rounded-xl bg-surface-2 p-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-muted">{t("New time (center time)")}</span>
              <input
                type="datetime-local"
                aria-label={`New time for ${s.id}`}
                className={field}
                value={at}
                onChange={(e) => setAt(e.target.value)}
              />
            </label>
            <Button
              variant="ghost"
              disabled={change.isPending}
              onClick={() => change.mutate(() => platformApi.reschedule(session, s.id, iso(at)))}
            >
              {t("Reschedule")}
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-muted">{t("Replacement (required to cancel)")}</span>
              <input
                type="datetime-local"
                aria-label={`Replacement for ${s.id}`}
                className={field}
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
              />
            </label>
            <Button
              variant="ghost"
              disabled={change.isPending || !replacement}
              onClick={() => change.mutate(() => platformApi.cancel(session, s.id, iso(replacement)))}
            >
              {t("Cancel with replacement")}
            </Button>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-muted">{t("Substitute")}</span>
            <select
              aria-label={`Substitute for ${s.id}`}
              className={field}
              value={s.substitute?.id ?? ""}
              disabled={change.isPending}
              onChange={(e) =>
                change.mutate(() =>
                  platformApi.setSubstitute(session, s.id, e.target.value || null),
                )
              }
            >
              <option value="">{t("None")}</option>
              {teachers
                .filter((x) => x.id !== cls.teacher?.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      ) : null}
      {editable && editing ? <LoadHintView target={{ sessionId: s.id }} label={s.title} /> : null}
      <div className="empty:hidden mt-2">
        <Outcome r={change.data} />
      </div>
    </li>
  );
}

function initials(name: string) {
  const w = name.trim().split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[1][0] : name.slice(0, 2)).toUpperCase();
}

function ClassCard({ cls, teachers, tone }: { cls: ClassSchedule; teachers: TeacherRef[]; tone: number }) {
  const t = useT();
  const session = useSignedIn();
  const teacherChange = useChange();
  const add = useChange();
  const [title, setTitle] = useState("Extra session");
  const [at, setAt] = useState("");
  const [adding, setAdding] = useState(false);
  return (
    <section data-tone={tone} className="ogc-tone mb-5 overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm">
      <header className="ogc-tone-head relative isolate flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
        <svg className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10" width={150} height={150} viewBox="0 0 150 150"
          fill="none" stroke="currentColor" strokeWidth={1.2} aria-hidden="true">
          {[22, 38, 54, 70].map((r) => <circle key={r} cx={75} cy={75} r={r} />)}
        </svg>
        <span className="ogc-tone-solid inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-base font-bold" aria-hidden="true">
          {initials(cls.className)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">{cls.className}</h2>
          <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
            <span className="ogc-tone-chip inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 [&_svg]:h-3.5 [&_svg]:w-3.5">
              <StatGlyph name="building" />
              {cls.centerName}
            </span>
            <span className="ogc-tone-chip inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 [&_svg]:h-3.5 [&_svg]:w-3.5">
              <StatGlyph name="users" />
              {t("{n} learners", { n: cls.learnerCount })}
            </span>
          </div>
        </div>
        <label className="flex w-full flex-col gap-1 text-sm sm:w-56">
          <span className="text-xs font-medium text-muted">{t("Class teacher")}</span>
          <select
            aria-label={`Teacher of ${cls.className}`}
            className={`${field} rounded-full`}
            value={cls.teacher?.id ?? ""}
            disabled={teacherChange.isPending}
            onChange={(e) =>
              e.target.value &&
              teacherChange.mutate(() =>
                platformApi.assignTeacher(session, cls.classId, e.target.value),
              )
            }
          >
            {cls.teacher ? null : <option value="">—</option>}
            {teachers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className="space-y-3 p-4 sm:p-5">
        <LoadHintView target={{ classId: cls.classId }} label={cls.className} />
        <Outcome r={teacherChange.data} />
        {cls.sessions.length ? (
          <ul className="space-y-2">
            {cls.sessions.map((s) => (
              <SessionRow key={s.id} cls={cls} s={s} teachers={teachers} />
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted">{t("No sessions yet.")}</p>
        )}
        {adding ? (
          <div className="grid gap-3 rounded-2xl bg-surface-2 p-3 text-sm sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="flex flex-col gap-1">
              <span className="text-muted">{t("Session title")}</span>
              <input
                aria-label={`New session title for ${cls.className}`}
                className={field}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted">{t("When (center time)")}</span>
              <input
                type="datetime-local"
                aria-label={`New session time for ${cls.className}`}
                className={field}
                value={at}
                onChange={(e) => setAt(e.target.value)}
              />
            </label>
            <div className="flex gap-2">
              <Button
                className="flex-1 sm:flex-none"
                disabled={add.isPending || !at || !title.trim()}
                onClick={() =>
                  add.mutate(() =>
                    platformApi.addSession(
                      session,
                      cls.classId,
                      title.trim(),
                      centerLocalToIso(at) ?? "",
                    ),
                  )
                }
              >
                {t("Add session")}
              </Button>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                {t("Close")}
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="ogc-tone-soft inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition hover:brightness-95"
          >
            <span aria-hidden="true" className="text-base leading-none">+</span>
            {t("Add session")}
          </button>
        )}
        <Outcome r={add.data} />
      </div>
    </section>
  );
}

function Summary({ classes }: { classes: ClassSchedule[] }) {
  const t = useT();
  const now = Date.now();
  const all = classes.flatMap((c) => c.sessions);
  const upcoming = all.filter((s) => s.state === "scheduled" && !s.started && !s.marked && Date.parse(s.at) > now).length;
  const marked = all.filter((s) => s.marked).length;
  const learners = classes.reduce((n, c) => n + c.learnerCount, 0);
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <StatTile label={t("Classes")} value={classes.length} icon="book" />
      <StatTile label={t("Learners")} value={learners} icon="users" />
      <StatTile label={t("Upcoming sessions")} value={upcoming} icon="clock" />
      <StatTile label={t("Marked sessions")} value={marked} icon="check" />
    </div>
  );
}

export function SchedulePage() {
  const session = useSignedIn();
  const q = useQuery({ queryKey: ["schedule"], queryFn: () => platformApi.schedule(session) });
  if (q.isLoading) return <Spinner label="Loading schedule" />;
  if (q.isError)
    return <ErrorState message="Could not load the schedule." onRetry={() => q.refetch()} />;
  const data = q.data;
  if (!data || data.classes.length === 0)
    return (
      <EmptyState
        title="No classes in your scope."
        hint="Your access policy may narrow what you see."
      />
    );
  return (
    <section>
      <PageHeader title="Schedule" subtitle="Times are center time (Asia/Ho_Chi_Minh)." />
      <PlatformWorkforceApi>
        <div className="mb-4">
          <PolicyBanner />
        </div>
        <Summary classes={data.classes} />
        {data.classes.map((c, i) => (
          <ClassCard key={c.classId} cls={c} teachers={data.teachers} tone={i % 4} />
        ))}
      </PlatformWorkforceApi>
    </section>
  );
}
