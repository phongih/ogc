/*
 * SP-4a: Student Profile › Behaviour — ManageBac's behaviour notes (read only) and OGC's own
 * (Conduct page, K12-4b), after EduOS's tab (code only): four group tiles, a summary line with
 * This year / All years, month bars by group, types with counts, the notes with group filters.
 * The family sees what is shared with it; the school adds notes on the Conduct page.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { BehaviourGroup, StudentBehaviour } from "@ogc/contracts";
import { Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const GROUP: Record<BehaviourGroup, { en: string; vi: string; color: string; icon: string }> = {
  attendance: { en: "Attendance", vi: "Chuyên cần", color: "#0ea5e9", icon: "🕘" },
  learning: { en: "Learning", vi: "Học tập", color: "#f59e0b", icon: "📚" },
  conduct: { en: "Conduct", vi: "Nề nếp", color: "#ef4444", icon: "⚠️" },
  recognition: { en: "Recognition", vi: "Ghi nhận", color: "#10b981", icon: "🌟" },
  records: { en: "Records", vi: "Hồ sơ", color: "#64748b", icon: "🗂️" },
};
const ORDER: BehaviourGroup[] = ["attendance", "learning", "conduct", "recognition", "records"];
const PAGE = 30;
const SHORT = 220;

/** a long note (a letter home, a test report) shows its start, with "More" */
function Details({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const long = text.length > SHORT + 40;
  return (
    <p className="mt-1 whitespace-pre-line break-words text-sm">
      {open || !long ? text : `${text.slice(0, SHORT).trimEnd()}… `}
      {long ? (
        <button
          type="button"
          className="text-brand-ink hover:underline"
          onClick={() => setOpen(!open)}
        >
          {t(open ? "Less" : "More")}
        </button>
      ) : null}
    </p>
  );
}

export function StudentBehaviourTab({ learnerId }: { learnerId: string }) {
  const t = useT();
  const { lang, locale } = useI18n();
  const s = useSignedIn();
  const [range, setRange] = useState<"year" | "all">("year");
  const [filter, setFilter] = useState<BehaviourGroup | "all">("all");
  const [shown, setShown] = useState(PAGE);
  const q = useQuery({
    queryKey: ["student-behaviour", learnerId, range],
    queryFn: () => platformApi.studentBehaviour(s, learnerId, range),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const b: StudentBehaviour = q.data;
  const label = (g: BehaviourGroup) => (lang === "vi" ? GROUP[g].vi : GROUP[g].en);
  const list = b.notes.filter((n) => filter === "all" || n.group === filter);
  const maxMonth = Math.max(
    1,
    ...b.months.map((m) => ORDER.reduce((sum, g) => sum + m.groups[g], 0)),
  );
  const maxType = Math.max(1, ...b.types.map((x) => x.n));
  const dt = (iso: string, time: boolean) =>
    new Date(iso).toLocaleString(locale, {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "numeric",
      month: "short",
      year: "numeric",
      ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
    });
  const day = (ymd: string) => dt(`${ymd}T05:00:00Z`, false);
  const month = (ym: string) =>
    new Date(`${ym}-15T05:00:00Z`).toLocaleString(locale, { month: "short" });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(["attendance", "learning", "conduct", "recognition"] as const).map((g) => (
          <Card key={g}>
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted">{label(g)}</p>
              <span aria-hidden>{GROUP[g].icon}</span>
            </div>
            <p
              className="mt-1 text-3xl font-semibold"
              style={b.groups[g] ? { color: GROUP[g].color } : undefined}
            >
              {b.groups[g]}
            </p>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <span>
            <b>{b.total}</b> {t(range === "year" ? "notes this school year" : "notes in all years")}
          </span>
          <span>
            <b>{b.last30}</b> {t("in the last 30 days")}
          </span>
          <span>
            <b>{b.followUps}</b> {t("with a follow-up")}
          </span>
          {b.groups.records ? (
            <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs">
              🗂️ {t(b.groups.records === 1 ? "{n} record" : "{n} records", { n: b.groups.records })}
            </span>
          ) : null}
          <span className="ml-auto flex gap-1">
            {(
              [
                ["year", "This year"],
                ["all", "All years"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                aria-pressed={range === k}
                onClick={() => {
                  setRange(k);
                  setShown(PAGE);
                }}
                className={`rounded-full border px-3 py-1 text-xs ${
                  range === k
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border bg-surface text-muted hover:bg-surface-2"
                }`}
              >
                {t(l)}
              </button>
            ))}
          </span>
        </div>
      </Card>

      {b.total ? (
        <div className="grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <h3 className="font-semibold">{t("By month")}</h3>
            <div className="mt-4 flex h-44 items-end gap-3 overflow-x-auto">
              {b.months.map((m) => {
                const sum = ORDER.reduce((x, g) => x + m.groups[g], 0);
                return (
                  <div
                    key={m.month}
                    className="flex min-w-8 flex-1 flex-col items-center gap-1"
                    title={ORDER.filter((g) => m.groups[g])
                      .map((g) => `${label(g)} ${m.groups[g]}`)
                      .join(" · ")}
                  >
                    <span className="text-[11px] text-muted">{sum}</span>
                    <div
                      className="flex w-full max-w-10 flex-col-reverse gap-0.5"
                      style={{ height: `${(sum / maxMonth) * 8.5}rem` }}
                    >
                      {ORDER.map((g) =>
                        m.groups[g] ? (
                          <div
                            key={g}
                            className="w-full first:rounded-b last:rounded-t"
                            style={{ flex: m.groups[g], background: GROUP[g].color }}
                          />
                        ) : null,
                      )}
                    </div>
                    <span className="text-xs text-muted">{month(m.month)}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
              {ORDER.map((g) => (
                <span key={g} className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full" style={{ background: GROUP[g].color }} />
                  {label(g)}
                </span>
              ))}
            </div>
          </Card>
          <Card className="lg:col-span-2">
            <h3 className="font-semibold">{t("By type")}</h3>
            <ul className="mt-3 space-y-3">
              {b.types.slice(0, 8).map((x) => (
                <li key={x.label}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate">{x.label}</span>
                    <span className="font-semibold">{x.n}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(x.n / maxType) * 100}%`,
                        background: GROUP[x.group].color,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-2 font-semibold">{t("Notes")}</h3>
          {(["all", ...ORDER] as const).map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={filter === g}
              onClick={() => {
                setFilter(g);
                setShown(PAGE);
              }}
              className={`rounded-full border px-3 py-1 text-xs ${
                filter === g
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {g === "all" ? t("All") : label(g)}
            </button>
          ))}
          {b.canAdd ? (
            <Link
              to="/conduct"
              className="ml-auto rounded-full bg-brand px-4 py-1.5 text-sm font-semibold text-white"
            >
              {t("+ Add note")}
            </Link>
          ) : null}
        </div>
        {!b.notes.length ? (
          <div className="mt-3">
            <EmptyState
              title={t(
                range === "year" ? "No behaviour note this school year." : "No behaviour note.",
              )}
            />
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {list.slice(0, shown).map((n) => {
              const g = GROUP[n.group];
              return (
                <li key={n.id} className="flex gap-3 rounded-ogc border border-border px-3 py-3">
                  <span
                    aria-hidden
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-ogc"
                    style={{ background: `${g.color}1f` }}
                  >
                    {g.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{n.type}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ color: g.color, background: `${g.color}17` }}
                      >
                        {label(n.group)}
                      </span>
                      {n.source === "ogc" ? (
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">
                          OGC
                        </span>
                      ) : null}
                      {n.state ? (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] ${
                            n.state === "open"
                              ? "bg-amber-weak text-amber-ink"
                              : "bg-success-weak text-success-ink"
                          }`}
                        >
                          {t(n.state === "open" ? "Not resolved yet" : "Resolved")}
                        </span>
                      ) : null}
                      <span className="ml-auto whitespace-nowrap text-xs text-muted">
                        {dt(n.at, n.source === "managebac")}
                      </span>
                    </div>
                    {n.details ? <Details text={n.details} /> : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                      {n.nextStep ? (
                        <span className={n.followUp ? "font-semibold text-amber-ink" : ""}>
                          → {n.nextStep}
                          {n.nextStepOn ? ` · ${day(n.nextStepOn)}` : ""}
                        </span>
                      ) : null}
                      {n.toParents ? <span>👪 {t("Parents")}</span> : null}
                      {n.toStudent ? <span>🎓 {t("Student")}</span> : null}
                      {n.author ? <span>{n.author}</span> : null}
                    </div>
                  </div>
                </li>
              );
            })}
            {!list.length ? <li className="text-sm text-muted">{t("No note here.")}</li> : null}
          </ul>
        )}
        {list.length > shown ? (
          <div className="mt-3 text-center">
            <button
              type="button"
              className="rounded-full border border-border px-4 py-1 text-sm hover:bg-surface-2"
              onClick={() => setShown(shown + PAGE * 2)}
            >
              {t("Show more ({n})", { n: list.length - shown })}
            </button>
          </div>
        ) : null}
      </Card>
      <p className="text-xs text-muted">
        {t(
          "From ManageBac (read only) and the Conduct page of OGC. ManageBac's note types are grouped as attendance, learning, conduct, recognition and records (records are neutral: parent e-mails, test results). A follow-up is a meeting, action plan, detention, suspension or counselling.",
        )}
      </p>
    </div>
  );
}
