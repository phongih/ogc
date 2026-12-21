// C-4 (owner 21/12): due dates of courses given to a learner — the chip, and the reminder shown to
// learners and guardians from 3 days before the date (and once it has passed).
import type { MyClassCourse } from "@ogc/contracts";
import { Chip } from "../../ui";
import { useI18n } from "../../i18n";

/** Today in the center (Asia/Ho_Chi_Minh, UTC+7) as YYYY-MM-DD. */
export const centerToday = (now = Date.now()) => new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
export const SOON_DAYS = 3;

export type DueState = { kind: "done" | "overdue" | "soon" | "later"; days: number } | null;
export function dueState(c: Pick<MyClassCourse, "dueOn" | "pct">, today = centerToday()): DueState {
  if (!c.dueOn) return null;
  const d = days(today, c.dueOn);
  if (c.pct >= 100) return { kind: "done", days: d };
  return { kind: d < 0 ? "overdue" : d <= SOON_DAYS ? "soon" : "later", days: d };
}

/** "24/12" (Vietnamese) or "24 Dec" (English). */
export function dueLabel(dueOn: string, locale: string) {
  const [, m, d] = dueOn.split("-");
  return locale.startsWith("vi") ? `${d}/${m}` : new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${dueOn}T00:00:00Z`));
}

export function DueChip({ c }: { c: Pick<MyClassCourse, "dueOn" | "pct"> }) {
  const { t, locale } = useI18n();
  const s = dueState(c);
  if (!s || !c.dueOn) return null;
  const date = dueLabel(c.dueOn, locale);
  if (s.kind === "done") return <Chip tone="success" icon="check">{t("Due {date}", { date })}</Chip>;
  if (s.kind === "overdue") return <Chip tone="danger" icon="clock">{t("Overdue since {date}", { date })}</Chip>;
  if (s.kind === "soon")
    return <Chip tone="warn" icon="clock">{s.days === 0 ? t("Due today") : t("Due in {n} days ({date})", { n: s.days, date })}</Chip>;
  return <Chip icon="clock">{t("Due {date}", { date })}</Chip>;
}

/** A reminder card: courses due within 3 days, or overdue, and not finished. */
export function DueReminder({ courses, who }: { courses: MyClassCourse[]; who?: string }) {
  const { t, locale } = useI18n();
  const today = centerToday();
  const list = courses
    .map((c) => ({ c, s: dueState(c, today) }))
    .filter((x) => x.s && (x.s.kind === "soon" || x.s.kind === "overdue"))
    .sort((a, z) => a.s!.days - z.s!.days);
  if (!list.length) return null;
  return (
    <div role="status" className="ogc-proposed flex gap-3 rounded-ogc-lg border p-4 text-sm">
      <span aria-hidden="true" className="text-xl leading-none">⏰</span>
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">{who ? t("{name}: courses to finish soon", { name: who }) : t("Courses to finish soon")}</p>
        <ul className="space-y-0.5">
          {list.map(({ c, s }) => (
            <li key={c.ref}>
              <span className="font-medium">{c.title}</span> —{" "}
              {s!.kind === "overdue"
                ? <span className="text-danger">{t("overdue since {date}", { date: dueLabel(c.dueOn!, locale) })}</span>
                : s!.days === 0
                  ? t("due today")
                  : t("due in {n} days", { n: s!.days })}
              {` · ${t("{n} of {total} lessons done", { n: c.completedLessons, total: c.lessons.length })}`}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
