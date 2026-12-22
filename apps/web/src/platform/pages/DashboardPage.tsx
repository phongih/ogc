/*
 * D-1 (owner 22/12, OGC-ADR-068): the center dashboard — the staff's first page. The whole
 * organization or one center: today, attendance, class fill, admissions & tuition, learning.
 * Every figure links to the page where staff act on it.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { DashboardDay, DashboardView, LeadStage } from "@ogc/contracts";
import {
  ErrorState,
  Spinner,
  StatGlyph,
  StatTile,
  type StatIconName,
  type StatTone,
} from "../../ui";
import { useI18n, useT } from "../../i18n";
import { STAGE_LABEL } from "../../features/admissions/AdmissionsView";
import { AppIcon } from "../appIcons";
import { platformApi } from "../client";
import { useSignedIn } from "../App";

const CENTER_KEY = "ogc.dashboard.center";
const VN = 7 * 3_600_000;
export const vnParts = (iso: string) => {
  const d = new Date(Date.parse(iso) + VN);
  return {
    h: d.getUTCHours(),
    m: d.getUTCMinutes(),
    dow: d.getUTCDay(),
    date: d.getUTCDate(),
    month: d.getUTCMonth() + 1,
    year: d.getUTCFullYear(),
  };
};
export const pad = (n: number) => String(n).padStart(2, "0");
export const hhmm = (iso: string) => {
  const p = vnParts(iso);
  return `${pad(p.h)}:${pad(p.m)}`;
};
const money = (n: number, locale: string) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toLocaleString(locale.startsWith("vi") ? "vi-VN" : "en-US", { maximumFractionDigits: 1 })} ${locale.startsWith("vi") ? "tr" : "M"}`
    : `${Math.round(n).toLocaleString(locale.startsWith("vi") ? "vi-VN" : "en-US")}`;
const pctOf = (d: DashboardDay) => {
  const n = d.present + d.late + d.absent;
  return n ? ((d.present + d.late) / n) * 100 : null;
};

/** A card in the style of the Courses page: tinted header with a solid icon and rings. */
export function Card({
  title,
  sub,
  glyph,
  tone = 0,
  action,
  children,
}: {
  title: string;
  sub?: string;
  glyph: StatIconName;
  tone?: 0 | 1 | 2 | 3 | 4 | "red";
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section
      data-tone={tone}
      className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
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
          className="ogc-tone-solid inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
          aria-hidden="true"
        >
          <StatGlyph name={glyph} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{t(title)}</h2>
          {sub ? <p className="text-xs text-muted">{sub}</p> : null}
        </div>
        {action}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

/** A StatTile that opens the page behind the figure. */
export function LinkTile({
  to,
  tone,
  label,
  value,
  hint,
  icon,
}: {
  to?: string;
  tone: StatTone;
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: StatIconName;
}) {
  const t = useT();
  const tile = <StatTile tone={tone} label={t(label)} value={value} hint={hint} icon={icon} />;
  return to ? (
    <Link to={to} className="block rounded-ogc-lg focus-visible:outline focus-visible:outline-2">
      {tile}
    </Link>
  ) : (
    tile
  );
}

export function Trend({ days }: { days: DashboardDay[] }) {
  const { t, locale } = useI18n();
  const [range, setRange] = useState<7 | 14 | 30>(30);
  const shown = days.slice(-range);
  const pts = shown.map((d, i) => ({ i, d, p: pctOf(d) })).filter((x) => x.p !== null) as {
    i: number;
    d: DashboardDay;
    p: number;
  }[];
  const W = 640;
  const H = 200;
  const lo = Math.max(0, Math.min(80, ...pts.map((x) => Math.floor(x.p / 5) * 5)));
  const x = (i: number) => 36 + (i / Math.max(1, shown.length - 1)) * (W - 48);
  const y = (p: number) => 12 + ((100 - p) / (100 - lo || 1)) * (H - 36);
  const line = pts
    .map((q, k) => `${k ? "L" : "M"}${x(q.i).toFixed(1)},${y(q.p).toFixed(1)}`)
    .join(" ");
  const area = pts.length
    ? `${line} L${x(pts.at(-1)!.i)},${H - 24} L${x(pts[0]!.i)},${H - 24} Z`
    : "";
  const sum = shown.reduce(
    (a, d) => ({ came: a.came + d.present + d.late, all: a.all + d.present + d.late + d.absent }),
    { came: 0, all: 0 },
  );
  const last = pts.at(-1);
  const lowest = pts.reduce<(typeof pts)[number] | null>((a, q) => (!a || q.p < a.p ? q : a), null);
  const fmt = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
  const ticks = [lo, Math.round((lo + 100) / 2), 100];
  return (
    <Card
      title="Attendance trend"
      sub={t("Present + late of the attendance recorded")}
      glyph="chart"
      tone={3}
      action={
        <div
          className="flex rounded-full bg-surface-2 p-1 text-xs"
          role="group"
          aria-label={t("Range")}
        >
          {([7, 14, 30] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
              className={`rounded-full px-3 py-1 ${range === r ? "bg-surface font-semibold shadow-sm" : "text-muted"}`}
            >
              {t("{n}d", { n: r })}
            </button>
          ))}
        </div>
      }
    >
      {pts.length ? (
        <>
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-4xl font-semibold tracking-tight">
              {Math.round((sum.came / sum.all) * 100)}%
            </span>
            <span className="text-sm text-muted">
              {t("{n} days with attendance", { n: pts.length })}
            </span>
          </p>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="mt-3 w-full"
            role="img"
            aria-label={t("Attendance trend")}
          >
            <defs>
              <linearGradient id="ogc-att" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" style={{ stopColor: "var(--stat-c)" }} stopOpacity="0.22" />
                <stop offset="1" style={{ stopColor: "var(--stat-c)" }} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((p) => (
              <g key={p}>
                <line
                  x1={36}
                  x2={W - 12}
                  y1={y(p)}
                  y2={y(p)}
                  stroke="currentColor"
                  className="text-border"
                  strokeDasharray="3 4"
                />
                <text
                  x={30}
                  y={y(p) + 4}
                  textAnchor="end"
                  fontSize="11"
                  className="fill-current text-muted"
                >
                  {p}%
                </text>
              </g>
            ))}
            <path d={area} fill="url(#ogc-att)" />
            <path
              d={line}
              fill="none"
              style={{ stroke: "var(--stat-c)" }}
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {pts.map((q) => (
              <circle key={q.i} cx={x(q.i)} cy={y(q.p)} r={3} style={{ fill: "var(--stat-c)" }}>
                <title>{`${fmt(q.d.day)} · ${Math.round(q.p)}% (${q.d.present + q.d.late}/${q.d.present + q.d.late + q.d.absent})`}</title>
              </circle>
            ))}
            {shown.map((d, i) =>
              i % Math.ceil(shown.length / 6) === 0 || i === shown.length - 1 ? (
                <text
                  key={d.day}
                  x={x(i)}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize="11"
                  className="fill-current text-muted"
                >
                  {fmt(d.day)}
                </text>
              ) : null,
            )}
          </svg>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {[
              {
                l: "Latest day",
                v: last
                  ? `${last.d.present + last.d.late} / ${last.d.present + last.d.late + last.d.absent}`
                  : "—",
                c: "var(--cat-adapt)",
              },
              {
                l: "Average",
                v: `${(Math.round((sum.came / sum.all) * 1000) / 10).toLocaleString(locale.startsWith("vi") ? "vi-VN" : "en-US")}%`,
                c: "var(--cat-learn)",
              },
              {
                l: "Lowest day",
                v: lowest ? `${Math.round(lowest.p)}% · ${fmt(lowest.d.day)}` : "—",
                c: "var(--cat-warm)",
              },
            ].map((b) => (
              <div key={b.l} className="rounded-2xl bg-surface-2 px-4 py-3">
                <p className="flex items-center gap-1.5 text-xs text-muted">
                  <span className="h-2 w-2 rounded-full" style={{ background: b.c }} />
                  {t(b.l)}
                </p>
                <p className="mt-1 font-semibold">{b.v}</p>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted">{t("No attendance recorded in these days.")}</p>
      )}
    </Card>
  );
}

const PALETTE = [
  "var(--cat-learn)",
  "var(--cat-practice)",
  "var(--cat-warm)",
  "var(--cat-adapt)",
  "var(--cat-assess)",
];

function Donut({ v }: { v: DashboardView }) {
  const t = useT();
  // learners by center, or by class within one center
  const parts = useMemo(() => {
    const by = new Map<string, number>();
    for (const k of v.classes) {
      const key = v.center || v.centers.length < 2 ? k.name : k.center;
      by.set(key, (by.get(key) ?? 0) + k.learners);
    }
    return [...by.entries()].sort((a, z) => z[1] - a[1]);
  }, [v]);
  const total = parts.reduce((a, [, n]) => a + n, 0);
  let acc = 0;
  const R = 70;
  const C = 2 * Math.PI * R;
  return (
    <Card
      title={v.center || v.centers.length < 2 ? "Learners by class" : "Learners by center"}
      sub={t("{n} places in classes", { n: total })}
      glyph="users"
      tone={1}
    >
      <div className="flex justify-center">
        <svg
          viewBox="0 0 180 180"
          className="h-44 w-44"
          role="img"
          aria-label={t("Learners by class")}
        >
          <circle
            cx="90"
            cy="90"
            r={R}
            fill="none"
            stroke="currentColor"
            className="text-surface-2"
            strokeWidth="22"
          />
          {parts.map(([name, n], i) => {
            const len = total ? (n / total) * C : 0;
            const el = (
              <circle
                key={name}
                cx="90"
                cy="90"
                r={R}
                fill="none"
                style={{ stroke: PALETTE[i % PALETTE.length] }}
                strokeWidth="22"
                strokeDasharray={`${Math.max(0, len - 3)} ${C}`}
                strokeDashoffset={-acc}
                transform="rotate(-90 90 90)"
                strokeLinecap="round"
              />
            );
            acc += len;
            return el;
          })}
          <text x="90" y="92" textAnchor="middle" fontSize="30" className="fill-current">
            {total}
          </text>
          <text
            x="90"
            y="112"
            textAnchor="middle"
            fontSize="11"
            className="fill-current text-muted"
          >
            {t("places")}
          </text>
        </svg>
      </div>
      <ul className="mt-4 space-y-3">
        {parts.slice(0, 6).map(([name, n], i) => (
          <li key={name}>
            <div className="flex items-center gap-2 text-sm">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: PALETTE[i % PALETTE.length] }}
              />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="font-semibold">{n}</span>
              <span className="w-10 text-right text-xs text-muted">
                {total ? Math.round((n / total) * 100) : 0}%
              </span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-surface-2">
              <div
                className="h-1.5 rounded-full"
                style={{
                  width: `${total ? (n / total) * 100 : 0}%`,
                  background: PALETTE[i % PALETTE.length],
                }}
              />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const QUICK: { title: string; tone: 0 | 1 | 2 | 3; items: string[] }[] = [
  {
    title: "Operations",
    tone: 0,
    items: ["/schedule", "/makeups", "/workforce", "/zalo-notify"],
  },
  { title: "Learning", tone: 3, items: ["/courses", "/classes", "/students", "/letters"] },
  {
    title: "Admissions & finance",
    tone: 2,
    items: ["/admissions", "/billing", "/partners", "/growth"],
  },
];
const LABEL: Record<string, string> = {
  "/schedule": "Schedule",
  "/makeups": "Make-ups",
  "/workforce": "Workforce",
  "/zalo-notify": "Zalo reminders",
  "/courses": "Courses",
  "/students": "Students",
  "/letters": "Letters",
  "/classes": "Classes",
  "/admissions": "Admissions",
  "/billing": "Billing",
  "/partners": "Partners",
  "/growth": "Growth",
};
const OPEN_STAGES: LeadStage[] = ["new", "assigned", "contacted", "placement", "offer"];

export function DashboardPage() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const [center, setCenter] = useState<string>(() => {
    try {
      return localStorage.getItem(CENTER_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const q = useQuery({
    queryKey: ["dashboard", center],
    queryFn: () => platformApi.dashboard(s, center || null),
    refetchInterval: 5 * 60_000,
  });
  const pick = (c: string) => {
    setCenter(c);
    try {
      localStorage.setItem(CENTER_KEY, c);
    } catch {
      /* per-viewer convenience */
    }
  };
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError) {
    if (center) pick("");
    return <ErrorState message="Could not load the dashboard." onRetry={() => q.refetch()} />;
  }
  const v = q.data!;
  const p = vnParts(v.now);
  const DOW = locale.startsWith("vi")
    ? ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"]
    : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const hello =
    p.h < 11
      ? "Good morning, {name}"
      : p.h < 18
        ? "Good afternoon, {name}"
        : "Good evening, {name}";
  const first = s.displayName.trim().split(/\s+/).at(-1) ?? s.displayName;
  const live = v.today.sessions.filter((x) => !x.cancelled);
  const marked = live.filter((x) => x.marked > 0).length;
  const due = live.filter((x) => Date.parse(x.at) <= Date.parse(v.now));
  const openLeads = v.admissions.stages
    .filter((x) => (OPEN_STAGES as string[]).includes(x.stage))
    .reduce((a, x) => a + x.n, 0);
  const stageMax = Math.max(
    1,
    ...OPEN_STAGES.map((st) => v.admissions.stages.find((x) => x.stage === st)?.n ?? 0),
  );
  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">
            {DOW[p.dow]}, {pad(p.date)}/{pad(p.month)}/{p.year}
          </p>
          <h1 className="text-2xl font-bold tracking-tight">{t(hello, { name: first })} 👋</h1>
          <p className="mt-1 text-sm text-muted">
            {t("Here is how {where} is doing today", {
              where: v.center ? (v.centers.find((c) => c.id === v.center)?.name ?? "") : s.orgName,
            })}
          </p>
        </div>
        {v.centers.length > 1 || !v.wholeOrg ? (
          <label className="text-sm">
            <span className="sr-only">{t("Center")}</span>
            <select
              value={v.center ?? ""}
              onChange={(e) => pick(e.target.value)}
              className="rounded-full border border-border bg-surface px-4 py-2 shadow-sm"
            >
              {v.wholeOrg ? <option value="">{t("All centers")}</option> : null}
              {v.centers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <LinkTile
          to="/classes"
          tone="blue"
          icon="building"
          label="Classes"
          value={v.kpis.classes}
          hint={t("{n} teachers", { n: v.kpis.teachers })}
        />
        <LinkTile
          to="/students"
          tone="purple"
          icon="users"
          label="Learners"
          value={v.kpis.learners}
          hint={t("in classes now")}
        />
        <LinkTile
          to="/schedule"
          tone="orange"
          icon="clock"
          label="Sessions this month"
          value={v.kpis.sessionsMonth}
          hint={t("scheduled")}
        />
        <LinkTile
          to="/schedule"
          tone="green"
          icon="check"
          label="Attendance"
          value={v.kpis.attendancePct === null ? "—" : `${Math.round(v.kpis.attendancePct)}%`}
          hint={t("last 30 days")}
        />
        <LinkTile
          to="/billing"
          tone="pink"
          icon="money"
          label="Collected this month"
          value={money(v.tuition.collectedMonth, locale)}
          hint={t("VND")}
        />
      </div>

      <section
        aria-label={t("Needs attention")}
        className="rounded-ogc-lg border border-border bg-surface p-2 shadow-sm"
      >
        <ul className="grid divide-y divide-border sm:grid-cols-5 sm:divide-x sm:divide-y-0">
          {[
            {
              to: "/schedule",
              l: "Attendance taken today",
              v: live.length ? `${marked}/${due.length}` : "—",
              h: live.length ? t("{n} sessions today", { n: live.length }) : t("no sessions today"),
              warn: due.length > marked,
            },
            {
              to: "/makeups",
              l: "Make-ups to arrange",
              v: v.today.makeupsPending,
              h: t("absences in the last 30 days"),
              warn: v.today.makeupsPending > 0,
            },
            {
              to: "/workforce",
              l: "Substitutes today",
              v: v.today.substitutes,
              h: t("sessions with another teacher"),
              warn: false,
            },
            {
              to: "/admissions",
              l: "Leads this month",
              v: v.admissions.newMonth,
              h: t("{n} open · {e} enrolled this month", {
                n: openLeads,
                e: v.admissions.enrolledMonth,
              }),
              warn: false,
            },
            {
              to: "/billing",
              l: "Overdue tuition",
              v: money(v.tuition.overdue, locale),
              h: t("{n} invoices · {s} due within 7 days", {
                n: v.tuition.overdueCount,
                s: money(v.tuition.dueSoon, locale),
              }),
              warn: v.tuition.overdueCount > 0,
            },
          ].map((x) => (
            <li key={x.l}>
              <Link
                to={x.to}
                className="block h-full rounded-2xl px-4 py-3 transition hover:bg-surface-2"
              >
                <p className="text-xs font-medium text-muted">{t(x.l)}</p>
                <p className={`mt-1 text-xl font-bold ${x.warn ? "text-danger" : ""}`}>{x.v}</p>
                <p className="mt-0.5 text-xs text-muted">{x.h}</p>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-3 lg:grid-cols-3">
        {QUICK.map((g) => (
          <section
            key={g.title}
            data-tone={g.tone}
            className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface p-4 shadow-sm"
          >
            <h2
              className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider"
              style={{ color: "var(--stat-c)" }}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: "var(--stat-c)" }} />
              {t(g.title)}
            </h2>
            <div className="grid grid-cols-2 gap-2">
              {g.items.map((to) => (
                <Link
                  key={to}
                  to={to}
                  className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5 text-sm transition hover:bg-surface-2"
                >
                  <AppIcon to={to} size={26} />
                  <span className="truncate">{t(LABEL[to]!)}</span>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Trend days={v.attendance.days} />
        <Donut v={v} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Card
          title="Today's sessions"
          sub={t("{n} sessions · tap one to take attendance", { n: live.length })}
          glyph="clock"
          tone={0}
          action={
            <Link to="/schedule" className="rounded-full border border-border px-3 py-1 text-xs">
              {t("Schedule")} →
            </Link>
          }
        >
          {v.today.sessions.length ? (
            <ul className="divide-y divide-border">
              {v.today.sessions.map((x) => {
                const past = Date.parse(x.at) <= Date.parse(v.now);
                const state = x.cancelled
                  ? ["Cancelled", "bg-surface-2 text-muted"]
                  : x.marked
                    ? ["Attendance taken", "bg-success-weak text-success-ink"]
                    : past
                      ? ["Not taken yet", "bg-danger-weak text-danger"]
                      : ["Upcoming", "bg-brand-weak text-brand-ink"];
                return (
                  <li key={x.id}>
                    <Link
                      to={`/sessions/${encodeURIComponent(x.id)}`}
                      className="flex flex-wrap items-center gap-3 py-2.5 text-sm hover:bg-surface-2"
                    >
                      <span className="w-12 font-mono font-semibold">{hhmm(x.at)}</span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate font-medium ${x.cancelled ? "line-through" : ""}`}
                        >
                          {x.className}
                          {x.kind === "makeup" ? (
                            <span className="ml-2 text-xs text-muted">· {t("Make-up")}</span>
                          ) : null}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {x.teacher ?? t("No teacher")}
                          {x.substitute ? ` · ${t("substitute")}` : ""}
                          {x.room ? ` · ${x.room}` : ""} · {t("{n} learners", { n: x.roster })}
                        </span>
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${state[1]}`}
                      >
                        {t(state[0]!)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">{t("No sessions today.")}</p>
          )}
        </Card>
        <Card title="Learning follow-up" glyph="book" tone={1}>
          <ul className="space-y-2 text-sm">
            {[
              {
                to: "/courses",
                l: "Courses given, overdue",
                n: v.learning.assignedOverdue,
                warn: v.learning.assignedOverdue > 0,
              },
              {
                to: "/courses",
                l: "Courses given, due within 7 days",
                n: v.learning.assignedDueSoon,
              },
              {
                to: "/courses",
                l: "Courses waiting for review",
                n: v.learning.reviewsPending,
                warn: v.learning.reviewsPending > 0,
              },
              { to: "/letters", l: "Letters this week", n: v.learning.lettersWeek },
              { to: "/letters", l: "Letters not read yet", n: v.learning.lettersUnread },
            ].map((r) => (
              <li key={r.l}>
                <Link
                  to={r.to}
                  className="flex items-center gap-3 rounded-xl bg-surface-2 px-3 py-2.5 hover:shadow-sm"
                >
                  <span className="flex-1">{t(r.l)}</span>
                  <span className={`text-lg font-semibold ${r.warn ? "text-danger" : ""}`}>
                    {r.n}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Card
          title="Class enrolment"
          sub={t("Learners in each class · room capacity when set")}
          glyph="building"
          tone={0}
          action={
            <Link to="/classes" className="rounded-full border border-border px-3 py-1 text-xs">
              {t("View all")} →
            </Link>
          }
        >
          <ul className="space-y-3">
            {[...v.classes]
              .sort(
                (a, z) =>
                  (z.capacity ? z.learners / z.capacity : z.learners / 100) -
                    (a.capacity ? a.learners / a.capacity : a.learners / 100) ||
                  z.learners - a.learners,
              )
              .slice(0, 8)
              .map((k, i) => {
                const cap = k.capacity ?? Math.max(...v.classes.map((c) => c.learners), 1);
                return (
                  <li key={k.id}>
                    <Link to={`/classes/${encodeURIComponent(k.id)}`} className="block">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="min-w-0 flex-1 truncate">{k.name}</span>
                        {v.centers.length > 1 && !v.center ? (
                          <span className="hidden truncate text-xs text-muted sm:inline">
                            {k.center}
                          </span>
                        ) : null}
                        <span className="font-semibold">
                          {k.learners}
                          {k.capacity ? (
                            <span className="font-normal text-muted"> / {k.capacity}</span>
                          ) : null}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-surface-2">
                        <div
                          className="h-1.5 rounded-full"
                          style={{
                            width: `${Math.min(100, (k.learners / cap) * 100)}%`,
                            background: PALETTE[(i + 2) % PALETTE.length],
                          }}
                        />
                      </div>
                    </Link>
                  </li>
                );
              })}
          </ul>
          {v.attendance.lowClasses.length ? (
            <div className="mt-5 rounded-2xl bg-surface-2 p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                {t("Lowest attendance (30 days)")}
              </p>
              <ul className="space-y-1 text-sm">
                {v.attendance.lowClasses.map((c) => (
                  <li key={c.classId} className="flex gap-2">
                    <Link
                      to={`/classes/${encodeURIComponent(c.classId)}`}
                      className="min-w-0 flex-1 truncate hover:underline"
                    >
                      {c.name}
                    </Link>
                    <span className={c.pct < 85 ? "font-semibold text-danger" : "font-semibold"}>
                      {Math.round(c.pct)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
        <Card
          title="Admissions & tuition"
          glyph="funnel"
          tone={2}
          action={
            <Link to="/admissions" className="rounded-full border border-border px-3 py-1 text-xs">
              {t("Pipeline")} →
            </Link>
          }
        >
          <ul className="space-y-2">
            {OPEN_STAGES.map((st) => {
              const n = v.admissions.stages.find((x) => x.stage === st)?.n ?? 0;
              return (
                <li key={st} className="flex items-center gap-3 text-sm">
                  <span className="w-24 shrink-0 text-muted">{t(STAGE_LABEL[st])}</span>
                  <span className="h-6 flex-1 rounded-lg bg-surface-2">
                    <span
                      className="block h-6 rounded-lg opacity-80"
                      style={{
                        width: `${(n / stageMax) * 100}%`,
                        minWidth: n ? 8 : 0,
                        background: "var(--stat-c)",
                      }}
                    />
                  </span>
                  <span className="w-6 text-right font-semibold">{n}</span>
                </li>
              );
            })}
          </ul>
          <div className="mt-5 grid grid-cols-2 gap-3 text-sm">
            <Link to="/billing" className="rounded-2xl bg-surface-2 p-3">
              <p className="text-xs text-muted">{t("Collected this month")}</p>
              <p className="mt-1 text-lg font-semibold text-success-ink">
                {money(v.tuition.collectedMonth, locale)}
              </p>
            </Link>
            <Link to="/billing" className="rounded-2xl bg-surface-2 p-3">
              <p className="text-xs text-muted">{t("Still to collect")}</p>
              <p className="mt-1 text-lg font-semibold">{money(v.tuition.outstanding, locale)}</p>
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
