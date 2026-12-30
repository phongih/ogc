/*
 * Current Students (owner decision 22/11): enrolled learners with ONE of three care levels —
 * OK / Watch / Needs support — always with the evidence behind it. No psychological labels.
 * Center staff and the learner's own class teacher see this; learners and guardians do not.
 * Recommendations are suggestions for people; nothing here acts on its own. Shared by the demo
 * (mock) and the Platform (API) through StudentsApi.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { AttendanceMark, CareLevel, StudentCard } from "@ogc/contracts";
import { formatCenterDate } from "../../lib/centerTime";
import {
  Chip,
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
  StatTile,
  type StatTone,
} from "../../ui";
import { useStudentsApi } from "./studentsApi";
import { vnd } from "../growth/format";
import { useI18n, useT } from "../../i18n";

export const CARE_LABEL: Record<CareLevel, string> = {
  ok: "OK",
  watch: "Watch",
  support: "Needs support",
};
/** S-1: the level's colour — red, orange, green — on its tile, card head and chip */
const CARE_TONE: Record<CareLevel, StatTone> = { support: "red", watch: "orange", ok: "green" };
const CARE_CARD: Record<CareLevel, string> = { support: "red", watch: "2", ok: "3" };
const CARE_CHIP = { support: "danger", watch: "warn", ok: "success" } as const;
const shortDate = (iso: string) => {
  const d = new Date(Date.parse(iso) + 7 * 3_600_000);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const ORDER: Record<CareLevel, number> = { support: 0, watch: 1, ok: 2 };
const MARK: Record<AttendanceMark, { sym: string; label: string }> = {
  present: { sym: "●", label: "present" },
  late: { sym: "◐", label: "late" },
  absent: { sym: "○", label: "absent" },
};

export function StudentsView({ back }: { back: { to: string; label: string } | null }) {
  const t = useT();
  const api = useStudentsApi();
  const q = useQuery({ queryKey: [...api.key, "list"], queryFn: () => api.list() });
  const [level, setLevel] = useState<"all" | CareLevel>("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <Spinner label="Loading students" />;
  if (q.isError)
    return <ErrorState message="Could not load students." onRetry={() => q.refetch()} />;
  if (!q.data)
    return <EmptyState title="Current students are for center staff and class teachers" />;
  const all = q.data;
  const count = (l: CareLevel) => all.filter((c) => c.care.level === l).length;
  const list = all
    .filter(
      (c) =>
        (level === "all" || c.care.level === level) &&
        c.name.toLowerCase().includes(search.trim().toLowerCase()),
    )
    // those who need support first; the server's order within a level
    .map((c, i) => ({ c, i }))
    .sort((a, z) => ORDER[a.c.care.level] - ORDER[z.c.care.level] || a.i - z.i)
    .map((x) => x.c);
  return (
    <section className="space-y-4">
      <PageHeader
        title="Current students"
        subtitle={[t("Care level with evidence"), api.note].filter(Boolean).join(" · ")}
      />
      <details className="text-xs text-muted">
        <summary className="cursor-pointer select-none font-medium text-brand">
          {t("How the levels work")}
        </summary>
        <p className="mt-1">
          {t(
            "Three levels — OK, Watch, Needs support — each with the data behind it. No labels about how a learner feels. Learners and guardians do not see this page. Overdue tuition is shown for information and never changes the level.",
          )}
        </p>
      </details>
      {api.Banner ? <api.Banner /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(["support", "watch", "ok"] as const).map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={level === l}
            onClick={() => setLevel(level === l ? "all" : l)}
            className={`rounded-ogc-lg text-left transition ${level === l ? "ring-2 ring-brand ring-offset-2" : ""}`}
          >
            <StatTile
              tone={CARE_TONE[l]}
              icon={l === "ok" ? "check" : l === "watch" ? "clock" : "users"}
              label={t(CARE_LABEL[l])}
              value={<span data-testid={`count-${l}`}>{count(l)}</span>}
              hint={t("of {n} learners", { n: all.length })}
            />
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          aria-label={t("Search learners")}
          placeholder={t("Search by name")}
          className="rounded-full border border-border bg-surface px-4 py-2 shadow-sm"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label={t("Care level")}
          className="rounded-full border border-border bg-surface px-4 py-2 shadow-sm"
          value={level}
          onChange={(e) => setLevel(e.target.value as typeof level)}
        >
          <option value="all">{t("All levels")}</option>
          <option value="support">{t("Needs support")}</option>
          <option value="watch">{t("Watch")}</option>
          <option value="ok">{t("OK")}</option>
        </select>
      </div>
      {api.Extra ? <api.Extra /> : null}
      {list.length === 0 ? (
        <EmptyState title="No learners match" />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Students">
          {list.map((c) => (
            <li key={c.learnerId} className="min-w-0">
              <StudentCardView
                card={c}
                open={open === c.learnerId}
                onToggle={() => setOpen(open === c.learnerId ? null : c.learnerId)}
              />
            </li>
          ))}
        </ul>
      )}
      {back ? (
        <Link to={back.to} className="inline-block text-sm text-brand">
          ← {back.label}
        </Link>
      ) : null}
    </section>
  );
}

function StudentCardView({
  card: c,
  open,
  onToggle,
}: {
  card: StudentCard;
  open: boolean;
  onToggle: () => void;
}) {
  const { t, locale } = useI18n();
  const api = useStudentsApi();
  const a = c.attendance;
  const initials = c.name
    .replace(/[^\p{L}\s]/gu, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  const studioPct = c.studio?.totalLessons
    ? Math.round((c.studio.completedLessons / c.studio.totalLessons) * 100)
    : null;
  return (
    <section
      aria-label={`Student ${c.name}`}
      data-tone={CARE_CARD[c.care.level]}
      className="ogc-tone flex h-full flex-col overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm"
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
        {api.Avatar ? (
          <api.Avatar id={c.learnerId} name={c.name} />
        ) : (
          <span
            className="ogc-tone-solid inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold"
            aria-hidden="true"
          >
            {initials}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">
            {api.links?.profile ? (
              <Link to={api.links.profile(c.learnerId)} className="hover:underline">
                {c.name}
              </Link>
            ) : (
              c.name
            )}
          </h2>
          <p className="truncate text-xs text-muted">
            {c.classes
              .map(
                (k) => `${k.name} · ${k.centerName}${k.teacherName ? ` · ${k.teacherName}` : ""}`,
              )
              .join(" / ")}
          </p>
        </div>
        <span data-testid={`care-${c.name}`}>
          <Chip tone={CARE_CHIP[c.care.level]}>{t(CARE_LABEL[c.care.level])}</Chip>
        </span>
      </header>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-xl bg-surface-2 px-2.5 py-2">
            <p className="text-muted">{t("Attendance")}</p>
            <p
              className={`text-base font-semibold ${a.pct !== null && a.pct < 80 ? "text-danger" : ""}`}
            >
              {a.pct === null ? "—" : `${Math.round(a.pct)}%`}
            </p>
            <p className="truncate text-muted">
              {a.pct === null ? (
                t("nothing marked yet")
              ) : (
                <>
                  {t("{n} of {total}", { n: a.present + a.late, total: a.marked })}{" "}
                  <span
                    aria-label={`Recent: ${a.recent.map((m) => MARK[m].label).join(", ")}`}
                    title={t("last marked sessions, oldest first")}
                  >
                    {a.recent.map((m) => MARK[m].sym).join("")}
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="rounded-xl bg-surface-2 px-2.5 py-2">
            <p className="text-muted">{t("Progress")}</p>
            <p className="text-base font-semibold">{c.progressPct}%</p>
            <div className="mt-1 h-1.5 rounded-full bg-surface">
              <div
                className="h-1.5 rounded-full"
                style={{ width: `${Math.min(100, c.progressPct)}%`, background: "var(--stat-c)" }}
              />
            </div>
          </div>
          <div className="rounded-xl bg-surface-2 px-2.5 py-2">
            <p className="text-muted">{t("Last practice")}</p>
            <p
              className="truncate text-base font-semibold"
              title={c.lastPracticeAt ? formatCenterDate(c.lastPracticeAt, locale) : undefined}
            >
              {c.lastPracticeAt ? shortDate(c.lastPracticeAt) : "—"}
            </p>
          </div>
        </div>
        {c.makeups.open ? (
          <p className={`text-xs ${c.makeups.overdue ? "text-danger" : "text-muted"}`}>
            🔁{" "}
            {t(c.makeups.open === 1 ? "{n} make-up open" : "{n} make-ups open", {
              n: c.makeups.open,
            })}
            {c.makeups.overdue ? ` (${t("{n} overdue", { n: c.makeups.overdue })})` : ""}
          </p>
        ) : null}
        {c.studio ? (
          <div data-testid={`studio-${c.name}`}>
            <p className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate">
                📘 {t("Class course")} · {c.studio.title}
              </span>
              <span className="shrink-0 text-muted">
                {t("{n} of {total} lessons", {
                  n: c.studio.completedLessons,
                  total: c.studio.totalLessons,
                })}
              </span>
            </p>
            <div className="mt-1 h-1.5 rounded-full bg-surface-2">
              <div
                className="h-1.5 rounded-full"
                style={{ width: `${studioPct ?? 0}%`, background: "var(--cat-learn)" }}
              />
            </div>
            <p className="mt-0.5 text-xs text-muted">
              {t("last activity")}{" "}
              {c.studio.lastActivityAt ? formatCenterDate(c.studio.lastActivityAt, locale) : "—"}
            </p>
          </div>
        ) : null}
        {c.care.evidence.length ? (
          <ul className="flex flex-wrap gap-1.5" aria-label={`Evidence for ${c.name}`}>
            {c.care.evidence.map((e, i) => (
              <li
                key={i}
                className={`rounded-xl px-2.5 py-1 text-xs ${e.level === "support" ? "bg-danger-weak text-danger" : e.level === "watch" ? "bg-amber-weak text-amber-ink" : "bg-surface-2"}`}
              >
                {e.kind === "attendance_rule" ? ruleText(e.text, t) : e.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted">{t("No signals.")}</p>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {api.links ? (
            <>
              <Link
                to={api.links.letter(c.learnerId)}
                className="rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-brand-fg hover:opacity-90"
              >
                ✉️ {t("Send encouragement")}
              </Link>
              {c.classes[0] ? (
                <Link
                  to={api.links.cls(c.classes[0].id)}
                  className="rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface-2"
                >
                  {t("Open class")}
                </Link>
              ) : null}
            </>
          ) : null}
          {c.recommendations.length || c.tuition ? (
            <button
              type="button"
              className="text-xs text-brand underline"
              aria-expanded={open}
              onClick={onToggle}
            >
              {t(
                open
                  ? c.tuition
                    ? "Hide suggestions and tuition · {name}"
                    : "Hide suggestions · {name}"
                  : c.tuition
                    ? "Show suggestions and tuition · {name}"
                    : "Show suggestions · {name}",
                { name: c.name },
              )}
            </button>
          ) : null}
        </div>
        {open ? (
          <div className="space-y-2 rounded-xl bg-surface-2 p-3 text-sm">
            {c.recommendations.length ? (
              <ul className="space-y-1" aria-label={`Suggestions for ${c.name}`}>
                {c.recommendations.map((r) => (
                  <li key={r.kind}>
                    {r.link ? (
                      <Link className="text-brand underline" to={r.link}>
                        {r.kind === "attendance_rule" ? t(r.text) : r.text}
                      </Link>
                    ) : (
                      r.text
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {c.tuition ? (
              <p className="text-muted" data-testid={`tuition-${c.name}`}>
                {t("Tuition (information only): {amount} to pay", {
                  amount: vnd(c.tuition.balanceVnd),
                })}
                {c.tuition.overdueVnd
                  ? `, ${t("{amount} overdue", { amount: vnd(c.tuition.overdueVnd) })}`
                  : ""}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** K-12: the school's attendance rules, as the API words them, in the reader's language */
const RULE_TEXTS: [RegExp, string][] = [
  [/^Late (\d+) days \(school rule: (\d+)\)$/, "Late {n} days (school rule: {r})"],
  [
    /^Unexcused absence (\d+) days \(school rule: (\d+)\)$/,
    "Unexcused absence {n} days (school rule: {r})",
  ],
  [
    /^Absent (\d+) days, excused or not \(school rule: (\d+)\)$/,
    "Absent {n} days, excused or not (school rule: {r})",
  ],
  [
    /^Attendance ([\d.]+)% of homeroom days \(school rule: under ([\d.]+)%\)$/,
    "Attendance {n}% of homeroom days (school rule: under {r}%)",
  ],
];
function ruleText(
  text: string,
  t: (k: string, v?: Record<string, string | number>) => string,
): string {
  for (const [re, key] of RULE_TEXTS) {
    const m = re.exec(text);
    if (m) return t(key, { n: m[1]!, r: m[2]! });
  }
  return text;
}
