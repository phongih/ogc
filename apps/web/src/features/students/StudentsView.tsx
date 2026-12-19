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
import { Card, EmptyState, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { useStudentsApi } from "./studentsApi";
import { vnd } from "../growth/format";
import { useI18n, useT } from "../../i18n";

export const CARE_LABEL: Record<CareLevel, string> = {
  ok: "OK",
  watch: "Watch",
  support: "Needs support",
};
const CARE_STYLE: Record<CareLevel, string> = {
  ok: "border-border text-muted",
  watch: "border-brand text-brand",
  support: "border-danger text-danger",
};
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
  const list = all.filter(
    (c) =>
      (level === "all" || c.care.level === level) &&
      c.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <section className="space-y-4">
      <PageHeader title="Current students" subtitle={[t("Care level with evidence"), api.note].filter(Boolean).join(" · ")} />
      <p className="text-xs text-muted">
        {t(
          "Three levels — OK, Watch, Needs support — each with the data behind it. No labels about how a learner feels. Learners and guardians do not see this page. Overdue tuition is shown for information and never changes the level.",
        )}
      </p>
      {api.Banner ? <api.Banner /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile
          label={t("Needs support")}
          value={<span data-testid="count-support">{count("support")}</span>}
          hint={t("of {n} learners", { n: all.length })}
        />
        <StatTile
          label={t("Watch")}
          value={<span data-testid="count-watch">{count("watch")}</span>}
          hint={t("of {n} learners", { n: all.length })}
        />
        <StatTile
          label={t("OK")}
          value={<span data-testid="count-ok">{count("ok")}</span>}
          hint={t("of {n} learners", { n: all.length })}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          aria-label={t("Search learners")}
          placeholder={t("Search by name")}
          className="rounded-ogc border border-border bg-surface px-3 py-2"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label={t("Care level")}
          className="rounded-ogc border border-border bg-surface px-3 py-2"
          value={level}
          onChange={(e) => setLevel(e.target.value as typeof level)}
        >
          <option value="all">{t("All levels")}</option>
          <option value="support">{t("Needs support")}</option>
          <option value="watch">{t("Watch")}</option>
          <option value="ok">{t("OK")}</option>
        </select>
      </div>
      {list.length === 0 ? (
        <EmptyState title="No learners match" />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Students">
          {list.map((c) => (
            <li key={c.learnerId}>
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
  const a = c.attendance;
  return (
    <Card className="space-y-2">
      <section aria-label={`Student ${c.name}`} className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-medium">{c.name}</h2>
          <span
            className={`rounded-full border px-2 py-0.5 text-xs ${CARE_STYLE[c.care.level]}`}
            data-testid={`care-${c.name}`}
          >
            {t(CARE_LABEL[c.care.level])}
          </span>
        </div>
        <p className="text-xs text-muted">
          {c.classes
            .map((k) => `${k.name} · ${k.centerName}${k.teacherName ? ` · ${k.teacherName}` : ""}`)
            .join(" / ")}
        </p>
        <p className="text-sm">
          {t("Attendance")}{" "}
          {a.pct === null ? (
            t("— (nothing marked yet)")
          ) : (
            <>
              {t("{n} of {total}", { n: a.present + a.late, total: a.marked })} ({a.pct}%){" "}
              <span
                aria-label={`Recent: ${a.recent.map((m) => MARK[m].label).join(", ")}`}
                title={t("last marked sessions, oldest first")}
              >
                {a.recent.map((m) => MARK[m].sym).join(" ")}
              </span>
            </>
          )}
        </p>
        <p className="text-sm text-muted">
          {t("Progress {pct}%", { pct: c.progressPct })} · {t("last practice")}{" "}
          {c.lastPracticeAt ? formatCenterDate(c.lastPracticeAt, locale) : "—"}
          {c.makeups.open
            ? ` · ${t(c.makeups.open === 1 ? "{n} make-up open" : "{n} make-ups open", { n: c.makeups.open })}`
            : ""}
          {c.makeups.overdue ? ` (${t("{n} overdue", { n: c.makeups.overdue })})` : ""}
        </p>
        {c.studio ? (
          <p className="text-sm text-muted" data-testid={`studio-${c.name}`}>
            {t("Class course")} · {c.studio.title}:{" "}
            {t("{n} of {total} lessons", { n: c.studio.completedLessons, total: c.studio.totalLessons })} ·{" "}
            {t("last activity")} {c.studio.lastActivityAt ? formatCenterDate(c.studio.lastActivityAt, locale) : "—"}
          </p>
        ) : null}
        {c.care.evidence.length ? (
          <ul className="space-y-0.5 text-sm" aria-label={`Evidence for ${c.name}`}>
            {c.care.evidence.map((e, i) => (
              <li key={i} className={e.level === "support" ? "text-danger" : ""}>
                {e.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("No signals.")}</p>
        )}
        {c.recommendations.length || c.tuition ? (
          <button
            type="button"
            className="text-sm text-brand underline"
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
        {open ? (
          <div className="space-y-2 border-t border-border pt-2 text-sm">
            {c.recommendations.length ? (
              <ul className="space-y-1" aria-label={`Suggestions for ${c.name}`}>
                {c.recommendations.map((r) => (
                  <li key={r.kind}>
                    {r.link ? (
                      <Link className="text-brand underline" to={r.link}>
                        {r.text}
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
                {t("Tuition (information only): {amount} to pay", { amount: vnd(c.tuition.balanceVnd) })}
                {c.tuition.overdueVnd ? `, ${t("{amount} overdue", { amount: vnd(c.tuition.overdueVnd) })}` : ""}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>
    </Card>
  );
}
