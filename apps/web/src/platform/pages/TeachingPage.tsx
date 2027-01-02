/*
 * Teacher home. T-1 (owner 22/12, OGC-ADR-069): in the style of the center dashboard — the
 * teacher's sessions today and this week, what waits to be marked or reviewed, attendance of
 * their classes, learners to watch, and their classes.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { DashboardSession } from "@ogc/contracts";
import { EmptyState, ErrorState, Spinner } from "../../ui";
import { formatCenterDateTime } from "../../lib/centerTime";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { useI18n, useT } from "../../i18n";
import { SelfStudyToConfirmView } from "../../features/makeup/SelfStudyToConfirmView";
import { PlatformMakeupApi } from "../makeup";
import { EngineNotificationsView } from "../../features/engine/EngineNotificationsView";
import { PlatformNotificationsApi } from "../engine";
import { MissionReviewCard } from "../missions";
import { SpeakingReviewCard } from "../speaking";
import { AppIcon } from "../appIcons";
import { Card, LinkTile, Trend, hhmm, pad, vnParts } from "./DashboardPage";
import { UpcomingMeetings } from "./chatRecords";

const DOW_VI = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
const DOW_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const VN = 7 * 3_600_000;
const vnDay = (iso: string) => new Date(Date.parse(iso) + VN).toISOString().slice(0, 10);

function SessionRows({ list, now }: { list: DashboardSession[]; now: string }) {
  const t = useT();
  return (
    <ul className="divide-y divide-border">
      {list.map((x) => {
        const past = Date.parse(x.at) <= Date.parse(now);
        const state = x.cancelled
          ? ["Cancelled", "bg-surface-2 text-muted"]
          : x.marked
            ? ["Attendance taken", "bg-success-weak text-success-ink"]
            : past
              ? ["Not taken yet", "bg-danger-weak text-danger"]
              : ["Upcoming", "bg-brand-weak text-brand-ink"];
        return (
          <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
            <span className="w-12 font-mono font-semibold">{hhmm(x.at)}</span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate font-medium ${x.cancelled ? "line-through" : ""}`}>
                {x.className}
                {x.kind === "makeup" ? (
                  <span className="ml-2 text-xs text-muted">· {t("Make-up")}</span>
                ) : null}
              </span>
              <span className="block truncate text-xs text-muted">
                {x.substitute ? `${t("substitute")} · ` : ""}
                {x.room ? `${x.room} · ` : ""}
                {t("{n} learners", { n: x.roster })}
              </span>
            </span>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${state[1]}`}>
              {t(state[0]!)}
            </span>
            {!x.cancelled ? (
              <Link
                to={`/sessions/${encodeURIComponent(x.id)}`}
                aria-label={t("Open the session at {time}", { time: hhmm(x.at) })}
                className="rounded-full border border-border px-3 py-1 text-xs font-medium hover:bg-surface-2"
              >
                {t("Open")} →
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const QUICK = ["/courses", "/students", "/letters", "/public-profile"];
const LABEL: Record<string, string> = {
  "/courses": "Courses",
  "/students": "Students",
  "/letters": "Letters",
  "/public-profile": "Public profile",
};

export function TeachingPage() {
  const { t, locale } = useI18n();
  const session = useSignedIn();
  const toMark = useQuery({ queryKey: ["to-mark"], queryFn: () => platformApi.toMark(session) });
  const ov = useQuery({
    queryKey: ["teaching-overview"],
    queryFn: () => platformApi.teachingOverview(session),
    refetchInterval: 5 * 60_000,
  });
  if (toMark.isLoading || ov.isLoading) return <Spinner label="Loading" />;
  if (toMark.isError || ov.isError)
    return (
      <ErrorState
        message="Could not load your classes."
        onRetry={() => {
          void toMark.refetch();
          void ov.refetch();
        }}
      />
    );
  const v = ov.data!;
  const p = vnParts(v.now);
  const DOW = locale.startsWith("vi") ? DOW_VI : DOW_EN;
  const hello =
    p.h < 11
      ? "Good morning, {name}"
      : p.h < 18
        ? "Good afternoon, {name}"
        : "Good evening, {name}";
  const name = (v.teacherName || session.displayName).trim().split(/\s+/).at(-1) ?? "";
  const today = vnDay(v.now);
  const todays = v.sessions.filter((x) => vnDay(x.at) === today);
  const later = v.sessions.filter((x) => vnDay(x.at) !== today);
  const byDay = new Map<string, DashboardSession[]>();
  for (const x of later) byDay.set(vnDay(x.at), [...(byDay.get(vnDay(x.at)) ?? []), x]);
  const pending = v.reviews.speaking + v.reviews.missions + v.reviews.selfStudy;
  const learners = v.classes.reduce((a, k) => a + k.learners, 0);
  const marks = v.attendance.reduce(
    (a, d) => ({ came: a.came + d.present + d.late, all: a.all + d.present + d.late + d.absent }),
    { came: 0, all: 0 },
  );
  const dayLabel = (ymd: string) => {
    const q = vnParts(`${ymd}T05:00:00Z`);
    return `${DOW[q.dow]}, ${pad(q.date)}/${pad(q.month)}`;
  };
  return (
    <section className="space-y-5">
      <header>
        <p className="text-sm text-muted">
          {DOW[p.dow]}, {pad(p.date)}/{pad(p.month)}/{p.year}
        </p>
        <h1 className="text-2xl font-bold tracking-tight">{t("Teaching")}</h1>
        <p className="mt-1 text-sm text-muted">
          {t(hello, { name })} 👋 · {t("Times are center time (Asia/Ho_Chi_Minh).")}
        </p>
      </header>

      {/* CH-2: meetings set in staff chat */}
      <UpcomingMeetings />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <LinkTile
          tone="blue"
          icon="building"
          label="My classes"
          value={v.classes.length}
          hint={t("{n} learners", { n: learners })}
        />
        <LinkTile
          tone="purple"
          icon="clock"
          label="Sessions today"
          value={todays.filter((x) => !x.cancelled).length}
          hint={t("{n} more this week", { n: later.filter((x) => !x.cancelled).length })}
        />
        <LinkTile
          tone="pink"
          icon="check"
          label="To mark"
          value={toMark.data?.length ?? 0}
          hint={t("sessions without attendance")}
        />
        <LinkTile
          tone="orange"
          icon="star"
          label="Waiting for review"
          value={pending}
          hint={t("speaking, missions, self-study")}
        />
        <LinkTile
          to="/students"
          tone="green"
          icon="chart"
          label="Attendance"
          value={marks.all ? `${Math.round((marks.came / marks.all) * 100)}%` : "—"}
          hint={t("last 30 days")}
        />
      </div>

      <PlatformNotificationsApi>
        <EngineNotificationsView />
      </PlatformNotificationsApi>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Card
          title="Today's sessions"
          sub={t("{n} sessions · open one to take attendance", { n: todays.length })}
          glyph="clock"
          tone={0}
        >
          {todays.length ? (
            <SessionRows list={todays} now={v.now} />
          ) : (
            <p className="text-sm text-muted">{t("No sessions today.")}</p>
          )}
          {byDay.size ? (
            <div className="mt-5 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                {t("Next 7 days")}
              </p>
              {[...byDay.entries()].map(([d, list]) => (
                <div key={d}>
                  <p className="text-sm font-semibold">{dayLabel(d)}</p>
                  <SessionRows list={list} now={v.now} />
                </div>
              ))}
            </div>
          ) : null}
        </Card>
        <Card title="To mark" sub={t("Sessions held without attendance")} glyph="check" tone={2}>
          {toMark.data?.length ? (
            <ul className="space-y-2">
              {toMark.data.map((s) => (
                <li key={s.id}>
                  <Link
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2.5 hover:shadow-sm"
                    to={`/sessions/${encodeURIComponent(s.id)}`}
                  >
                    <span className="font-medium">{s.title}</span>
                    <span className="text-xs text-muted">{formatCenterDateTime(s.at, locale)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing to mark." />
          )}
        </Card>
      </div>

      <div className="space-y-3">
        <h2 className="flex items-center gap-2 font-semibold">
          {t("Waiting for review")}
          {pending ? (
            <span className="rounded-full bg-danger-weak px-2 py-0.5 text-xs text-danger">
              {pending}
            </span>
          ) : null}
        </h2>
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:h-full">
          <SpeakingReviewCard />
          <MissionReviewCard />
        </div>
        <PlatformMakeupApi>
          <SelfStudyToConfirmView />
        </PlatformMakeupApi>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Trend days={v.attendance} />
        <Card
          title="Learners to watch"
          sub={t("2+ absences in 30 days, or a course given that is overdue")}
          glyph="users"
          tone={1}
        >
          {v.watch.length ? (
            <ul className="space-y-2 text-sm">
              {v.watch.map((w) => (
                <li
                  key={`${w.classId}-${w.learnerId}`}
                  className="flex items-center gap-3 rounded-xl bg-surface-2 px-3 py-2.5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{w.name}</span>
                    <span className="block truncate text-xs text-muted">{w.className}</span>
                  </span>
                  {w.absences >= 2 ? (
                    <span className="rounded-full bg-danger-weak px-2 py-0.5 text-xs text-danger">
                      {t("{n} absences", { n: w.absences })}
                    </span>
                  ) : null}
                  {w.overdueCourses ? (
                    <span className="rounded-full bg-amber-weak px-2 py-0.5 text-xs text-amber-ink">
                      {t("{n} courses overdue", { n: w.overdueCourses })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{t("Everyone is on track.")}</p>
          )}
        </Card>
      </div>

      <div className="space-y-3">
        <h2 className="font-semibold">{t("My classes")}</h2>
        {v.classes.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {v.classes.map((c, i) => (
              <section
                key={c.id}
                data-tone={i % 4}
                className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm"
              >
                <header className="ogc-tone-head relative isolate flex items-center gap-3 p-4">
                  <svg
                    className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
                    width={140}
                    height={140}
                    viewBox="0 0 140 140"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.2}
                    aria-hidden="true"
                  >
                    {[20, 34, 48, 62].map((r) => (
                      <circle key={r} cx={70} cy={70} r={r} />
                    ))}
                  </svg>
                  <span
                    className="ogc-tone-solid inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold"
                    aria-hidden="true"
                  >
                    {c.name
                      .replace(/[^\p{L}\p{N}]/gu, "")
                      .slice(0, 2)
                      .toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/classes/${encodeURIComponent(c.id)}`}
                      className="block truncate text-base font-semibold hover:underline"
                    >
                      {c.name}
                    </Link>
                    <p className="truncate text-xs text-muted">{c.center}</p>
                  </div>
                </header>
                <div className="grid grid-cols-2 gap-2 p-4">
                  <div className="rounded-xl bg-surface-2 px-3 py-2">
                    <p className="text-xs text-muted">{t("Learners")}</p>
                    <p className="text-lg font-semibold">{c.learners}</p>
                  </div>
                  <div className="rounded-xl bg-surface-2 px-3 py-2">
                    <p className="text-xs text-muted">{t("Attendance")}</p>
                    <p
                      className={`text-lg font-semibold ${c.attendancePct !== null && c.attendancePct < 85 ? "text-danger" : ""}`}
                    >
                      {c.attendancePct === null ? "—" : `${Math.round(c.attendancePct)}%`}
                    </p>
                  </div>
                  <p className="col-span-2 truncate text-xs text-muted">
                    📘 {c.course ?? t("No course linked yet")}
                  </p>
                </div>
              </section>
            ))}
          </div>
        ) : (
          <EmptyState title="No classes yet." />
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {QUICK.map((to) => (
          <Link
            key={to}
            to={to}
            className="flex items-center gap-2.5 rounded-xl border border-border bg-surface px-3 py-2.5 text-sm shadow-sm transition hover:bg-surface-2"
          >
            <AppIcon to={to} size={26} />
            <span className="truncate">{t(LABEL[to]!)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
