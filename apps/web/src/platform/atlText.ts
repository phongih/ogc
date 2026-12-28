// RC-3a: ATL labels. IB's English names stay as they are; the Vietnamese ones live here rather
// than in vi.ts, where words such as "Learner" and "Transfer" already mean something else.
import { ATL_CLUSTERS, ATL_LEVEL_LABEL, type AtlLevel, type AtlSkill } from "@ogc/contracts";
import type { Lang } from "../i18n";

const SKILL_VI: Record<AtlSkill, string> = {
  communication: "Giao tiếp",
  collaboration: "Hợp tác",
  organization: "Tổ chức",
  affective: "Cảm xúc",
  reflection: "Phản tư",
  "information-literacy": "Hiểu biết về thông tin",
  "media-literacy": "Hiểu biết về truyền thông",
  "critical-thinking": "Tư duy phản biện",
  "creative-thinking": "Tư duy sáng tạo",
  transfer: "Vận dụng (Transfer)",
};
const CATEGORY_VI: Record<string, string> = {
  Communication: "Giao tiếp",
  Social: "Xã hội",
  "Self-management": "Tự quản lý",
  Research: "Nghiên cứu",
  Thinking: "Tư duy",
};
const LEVEL_VI: Record<AtlLevel, string> = {
  novice: "Mới bắt đầu (Novice)",
  learner: "Đang học (Learner)",
  practitioner: "Thực hành (Practitioner)",
  expert: "Thành thạo (Expert)",
};

export function atlSkillText(lang: Lang, code: string): string {
  const c = ATL_CLUSTERS.find((x) => x.code === code);
  if (!c) return code;
  return lang === "vi" ? SKILL_VI[c.code] : c.name;
}
export function atlCategoryText(lang: Lang, category: string): string {
  return lang === "vi" ? (CATEGORY_VI[category] ?? category) : category;
}
export function atlLevelText(lang: Lang, level: AtlLevel): string {
  return lang === "vi" ? LEVEL_VI[level] : ATL_LEVEL_LABEL[level];
}
