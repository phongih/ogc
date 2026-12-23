// TR-1 (owner 23/12): what happened for a learner in each live lesson — attendance, stars and
// answers — for the family (their own children), the class teacher and staff.
import { useQuery } from "@tanstack/react-query";
import type { ClassReport } from "@ogc/contracts";
import { useI18n } from "../../i18n";
import { formatCenterDateTime } from "../../lib/centerTime";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { useChildren } from "../children";

const MARK: Record<string, { label: string; cls: string }> = {
  present: { label: "Present", cls: "bg-success-weak text-success-ink" },
  late: { label: "Late", cls: "bg-amber-weak text-amber-ink" },
  absent: { label: "Absent", cls: "bg-danger-weak text-danger" },
};

export function ClassReports({
  learnerId,
  limit = 6,
  className = "",
}: {
  /** staff / teacher: this learner; families: their own (the child chosen in the header) */
  learnerId?: string;
  limit?: number;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const { active } = useChildren(learnerId ? null : s);
  const q = useQuery({
    queryKey: ["class-reports", learnerId ?? "me", s.principalId],
    queryFn: () =>
      learnerId ? platformApi.learnerClassReports(s, learnerId) : platformApi.myClassReports(s),
  });
  const list = (q.data ?? []).filter((r) => !active || r.learnerId === active).slice(0, limit);
  if (!list.length) return null;
  const many = new Set((q.data ?? []).map((r) => r.learnerId)).size > 1 && !active;
  return (
    <section aria-label={t("In class")} className={`space-y-2 ${className}`}>
      <h2 className="text-base font-semibold">🏫 {t("In class")}</h2>
      <ul className="space-y-2">
        {list.map((r) => (
          <ReportRow
            key={`${r.liveId}-${r.learnerId}`}
            r={r}
            who={many}
            when={formatCenterDateTime(r.at, locale)}
          />
        ))}
      </ul>
    </section>
  );
}

function ReportRow({ r, who, when }: { r: ClassReport; who: boolean; when: string }) {
  const { t } = useI18n();
  const mark = r.attendance ? MARK[r.attendance] : null;
  return (
    <li className="rounded-ogc-lg border border-border bg-surface p-3 text-sm shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">
          {who ? `${r.learnerName} · ` : ""}
          {r.className}
          {r.lessonTitle ? (
            <span className="font-normal text-muted"> · {r.lessonTitle}</span>
          ) : null}
        </p>
        <span className="text-xs text-muted">{when}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-semibold">
        {mark ? (
          <span className={`rounded-full px-2.5 py-0.5 ${mark.cls}`}>{t(mark.label)}</span>
        ) : null}
        <span className="rounded-full bg-amber-weak px-2.5 py-0.5 text-amber-ink">
          ⭐ {t("{n} stars", { n: r.stars })}
        </span>
        {r.scored ? (
          <span className="rounded-full bg-brand-weak px-2.5 py-0.5 text-brand-ink">
            ✔ {t("{right}/{total} right", { right: r.right, total: r.scored })}
          </span>
        ) : null}
        {r.answered ? (
          <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-muted">
            {t("{n} answers in class", { n: r.answered })}
          </span>
        ) : null}
      </div>
    </li>
  );
}
