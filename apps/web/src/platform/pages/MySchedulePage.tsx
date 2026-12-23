// MS-1 (owner 23/12): "My schedule" for learners and parents — the next class, then a week of
// sessions (regular and booked make-ups) with teacher, room and center; marks once taken and
// requests to be excused. Read-only; asking to be excused is on Attendance.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { MyScheduleSession } from "@ogc/contracts";
import { EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { Avatar } from "../avatars";

const VN = 7 * 3_600_000;
const DAY = 86_400_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  });
const dayLabel = (ymd: string, locale: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString(locale.startsWith("vi") ? "vi-VN" : "en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });

function inWords(iso: string, t: (k: string, v?: Record<string, string | number>) => string) {
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return t("now");
  const h = Math.round(ms / 3_600_000);
  if (h < 1) return t("in {n} minutes", { n: Math.max(1, Math.round(ms / 60_000)) });
  if (h < 24) return t("in {n} hours", { n: h });
  const d = Math.round((Date.parse(vnDay(Date.parse(iso))) - Date.parse(vnDay(Date.now()))) / DAY);
  return d === 1 ? t("tomorrow") : t("in {n} days", { n: d });
}

function Chips({ s }: { s: MyScheduleSession }) {
  const t = useT();
  const chip = "rounded-full px-2 py-0.5 text-[11px] font-semibold";
  return (
    <span className="flex flex-wrap gap-1">
      {s.kind === "makeup" ? (
        <span className={`${chip} bg-amber-weak text-amber-ink`}>
          🔁 {s.makeupFor ? t("make-up for {what}", { what: s.makeupFor }) : t("make-up")}
        </span>
      ) : null}
      {s.substitute ? (
        <span className={`${chip} bg-surface-2 text-muted`}>{t("Substitute")}</span>
      ) : null}
      {s.status === "cancelled" ? (
        <span className={`${chip} bg-surface-2 text-muted`}>{t("Cancelled")}</span>
      ) : null}
      {s.excuse === "accepted" ? (
        <span className={`${chip} bg-brand-weak text-brand-ink`}>📝 {t("Excused")}</span>
      ) : s.excuse === "pending" ? (
        <span className={`${chip} bg-amber-weak text-amber-ink`}>📝 {t("Excuse requested")}</span>
      ) : null}
      {s.mark === "present" ? (
        <span className={`${chip} bg-success-weak text-success-ink`}>✅ {t("Present")}</span>
      ) : s.mark === "late" ? (
        <span className={`${chip} bg-amber-weak text-amber-ink`}>⏰ {t("Late")}</span>
      ) : s.mark === "absent" ? (
        <span className={`${chip} bg-danger-weak text-danger`}>❌ {t("Absent")}</span>
      ) : null}
    </span>
  );
}

function NextCard({ s, who }: { s: MyScheduleSession; who: string | null }) {
  const { t, locale } = useI18n();
  return (
    <section
      data-tone={0}
      aria-label={t("Next class")}
      className="ogc-tone overflow-hidden rounded-[1.75rem] border border-border bg-surface shadow-sm"
    >
      <div className="ogc-tone-head relative isolate flex flex-wrap items-center gap-4 p-5">
        <svg
          className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
          width={170}
          height={170}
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
        <span className="ogc-tone-solid inline-flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl leading-tight">
          <span className="text-[11px] font-semibold uppercase">
            {
              (locale.startsWith("vi")
                ? ["CN", "T2", "T3", "T4", "T5", "T6", "T7"]
                : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"])[
                new Date(`${vnDay(Date.parse(s.at))}T12:00:00Z`).getUTCDay()
              ]
            }
          </span>
          <span className="text-xl font-bold">{vnDay(Date.parse(s.at)).slice(8)}</span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            {t("Next class")} {who ? `· ${who}` : ""} · {inWords(s.at, t)}
          </p>
          <p className="font-brand text-xl font-bold">
            {hhmm(s.at)}–{hhmm(s.endAt)} · {s.className}
          </p>
          <p className="text-sm text-muted">{s.title}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 p-5 pt-3 text-sm">
        {s.teacherName ? <span>👩‍🏫 {s.teacherName}</span> : null}
        {s.room ? <span>🚪 {t("Room {name}", { name: s.room })}</span> : null}
        <span>
          🏫 {s.centerName}
          {s.centerAddress ? <span className="text-muted"> · {s.centerAddress}</span> : null}
        </span>
        <Chips s={s} />
        <span className="flex-1" />
        {s.kind === "regular" && !s.excuse ? (
          <Link
            to="/my-attendance"
            className="rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-semibold hover:bg-surface-2"
          >
            📝 {t("Ask to be excused")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

export function MySchedulePage() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const [week, setWeek] = useState<string | null>(null);
  const [child, setChild] = useState("");
  const q = useQuery({
    queryKey: ["my-schedule", s.principalId, week],
    queryFn: () => platformApi.mySchedule(s, week),
  });
  if (q.isLoading) return <Spinner label="Loading the schedule" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load the schedule." onRetry={() => void q.refetch()} />;
  const v = q.data;
  const many = v.learners.length > 1;
  const nameOf = (id: string) => v.learners.find((l) => l.id === id)?.name ?? "";
  const sessions = v.sessions.filter((x) => !child || x.learnerId === child);
  const next = v.next.filter((x) => !child || x.learnerId === child);
  const days = Array.from({ length: 7 }, (_, i) => addDays(v.weekStart, i));
  const today = vnDay(Date.now());
  const thisWeek = days.includes(today);
  return (
    <section className="space-y-5">
      <PageHeader
        title="My schedule"
        subtitle={t(
          s.role === "guardian"
            ? "Your child's classes, week by week."
            : "Your classes, week by week.",
        )}
      />
      {!v.learners.length ? <EmptyState title="No learner linked yet" /> : null}
      {many ? (
        <div role="group" aria-label={t("Child")} className="flex flex-wrap gap-2">
          {[{ id: "", name: t("All") }, ...v.learners].map((l) => (
            <button
              key={l.id || "all"}
              type="button"
              aria-pressed={child === l.id}
              onClick={() => setChild(l.id)}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${
                child === l.id
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface"
              }`}
            >
              {l.id ? <Avatar session={s} id={l.id} name={l.name} size={22} /> : null}
              {l.name}
            </button>
          ))}
        </div>
      ) : null}
      {next.map((n) => (
        <NextCard
          key={`${n.learnerId}-${n.sessionId}`}
          s={n}
          who={many ? nameOf(n.learnerId) : null}
        />
      ))}
      {v.learners.length && !next.length ? (
        <p className="rounded-ogc-lg border border-border bg-surface p-4 text-sm text-muted shadow-sm">
          {t("No classes coming up in the next 60 days.")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label={t("Previous week")}
          className="h-9 w-9 rounded-full border border-border bg-surface hover:bg-surface-2"
          onClick={() => setWeek(addDays(v.weekStart, -7))}
        >
          ‹
        </button>
        <span className="min-w-[10rem] text-center font-semibold">
          {dayLabel(days[0]!, locale)} – {dayLabel(days[6]!, locale)}
        </span>
        <button
          type="button"
          aria-label={t("Next week")}
          className="h-9 w-9 rounded-full border border-border bg-surface hover:bg-surface-2"
          onClick={() => setWeek(addDays(v.weekStart, 7))}
        >
          ›
        </button>
        {!thisWeek ? (
          <button
            type="button"
            className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:bg-surface-2"
            onClick={() => setWeek(null)}
          >
            {t("This week")}
          </button>
        ) : null}
      </div>

      <ol className="grid gap-3 lg:grid-cols-7" aria-label={t("Week")}>
        {days.map((d) => {
          const list = sessions.filter((x) => vnDay(Date.parse(x.at)) === d);
          const isToday = d === today;
          return (
            <li
              key={d}
              className={`rounded-ogc-lg border bg-surface p-2.5 shadow-sm ${
                isToday ? "border-brand ring-1 ring-brand" : "border-border"
              } ${list.length ? "" : "hidden lg:block"}`}
            >
              <p
                className={`mb-2 text-xs font-semibold uppercase ${isToday ? "text-brand" : "text-muted"}`}
              >
                {dayLabel(d, locale)}
                {isToday ? ` · ${t("Today")}` : ""}
              </p>
              <ul className="space-y-2">
                {list.map((x) => (
                  <li
                    key={`${x.learnerId}-${x.sessionId}`}
                    className={`rounded-xl border-l-4 p-2 text-xs ${
                      x.status === "cancelled"
                        ? "border-l-border bg-surface-2 text-muted line-through"
                        : x.kind === "makeup"
                          ? "border-l-amber bg-amber-weak"
                          : x.status === "past"
                            ? "border-l-success bg-surface-2"
                            : "border-l-brand bg-brand-weak"
                    }`}
                  >
                    <p className="font-bold">
                      {hhmm(x.at)}–{hhmm(x.endAt)}
                    </p>
                    <p className="font-semibold">{x.className}</p>
                    <p className="text-muted">{x.title}</p>
                    {many && !child ? <p className="text-muted">{nameOf(x.learnerId)}</p> : null}
                    {x.room || x.teacherName ? (
                      <p className="text-muted">
                        {[x.room ? `🚪 ${x.room}` : "", x.teacherName ? `👩‍🏫 ${x.teacherName}` : ""]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                    <div className="mt-1 no-underline">
                      <Chips s={x} />
                    </div>
                  </li>
                ))}
              </ul>
              {!list.length ? <p className="text-xs text-muted">—</p> : null}
            </li>
          );
        })}
      </ol>
      {!sessions.length ? <p className="text-sm text-muted">{t("No classes this week.")}</p> : null}
    </section>
  );
}
