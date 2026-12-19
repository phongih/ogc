// Shared wording for a make-up item, so staff, teacher, learner and guardian read the same thing.
import type { MakeupItem } from "@ogc/contracts";
import { formatCenterDateTime } from "../../lib/centerTime";
import type { T } from "../../i18n";

const plain: T = (s, v) => (v ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m)) : s);

export const MAKEUP_STATUS: Record<MakeupItem["status"], string> = {
  open: "Needs a make-up",
  booked: "Booked",
  to_confirm: "Waiting for teacher",
  done: "Made up",
};

/** "joins A2 Evening — Tue/Thu · Tue, 24/11/2026, 18:00 · Ben" / "self-study · Tara confirms". */
export function bookingText(item: MakeupItem, t: T = plain, locale?: string): string | null {
  const b = item.booking;
  if (!b) return null;
  if (b.kind === "selfstudy") {
    const s = b.selfStudy;
    const who = b.teacherName ?? t("the class teacher");
    if (s?.confirmedAt) return t("self-study · confirmed by {who}", { who });
    if (s?.submittedAt) return t("self-study · submitted, waiting for {who}", { who });
    if (s?.returnedNote) return t("self-study · returned by {who}: “{note}”", { who, note: s.returnedNote });
    return t("self-study · {who} confirms", { who });
  }
  const where = b.kind === "join" ? t("joins {name}", { name: b.className ?? "" }) : t("make-up session");
  return [where, b.at ? formatCenterDateTime(b.at, locale) : null, b.teacherName]
    .filter(Boolean)
    .join(" · ");
}
