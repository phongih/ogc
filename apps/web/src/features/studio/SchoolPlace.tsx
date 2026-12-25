/*
 * K12-CS (owner 25/12): in a K-12 school a course belongs to a subject and a grade of the school's
 * structure (programme → subject → grade) instead of a language level.
 */
import { useQuery } from "@tanstack/react-query";
import type { CourseSchoolPlace } from "@ogc/contracts";
import { useT } from "../../i18n";
import { useCourseStudioApi, type SchoolOptions } from "./courseStudioApi";

export interface PlaceChoice {
  subject: string;
  grade: string | null;
}

/** "IB DP · Business Management · DP 1" */
export const placeLabel = (p: CourseSchoolPlace) =>
  [p.programme, p.subject, p.grade].filter(Boolean).join(" · ");

/** The school's structure, for the pickers (null: not a K-12 school). */
export function useSchoolOptions(): SchoolOptions | null {
  const api = useCourseStudioApi();
  const q = useQuery({
    queryKey: [...api.key, "school-options"],
    queryFn: () => api.school!.options(),
    enabled: !!api.school,
    staleTime: 300_000,
  });
  return api.school ? (q.data ?? null) : null;
}

/** The label a choice gives the course's "level" (the grade's name, else the subject's). */
export function levelOf(o: SchoolOptions, c: PlaceChoice): string {
  for (const p of o.programmes) {
    const g = p.grades.find((x) => x.id === c.grade);
    if (g) return g.label.slice(0, 20);
    const s = p.subjects.find((x) => x.id === c.subject);
    if (s) return s.name.slice(0, 20);
  }
  return "";
}

export function SchoolPlacePicker({
  options,
  value,
  onChange,
  className = "rounded-full border border-border bg-surface px-3 py-2",
}: {
  options: SchoolOptions;
  value: PlaceChoice | null;
  onChange: (v: PlaceChoice | null) => void;
  className?: string;
}) {
  const t = useT();
  const prog =
    options.programmes.find((p) => p.subjects.some((s) => s.id === value?.subject)) ?? null;
  return (
    <div className="flex flex-wrap gap-2">
      <select
        aria-label={t("Subject")}
        className={className}
        value={value?.subject ?? ""}
        onChange={(e) => onChange(e.target.value ? { subject: e.target.value, grade: null } : null)}
      >
        <option value="">{t("Programme · subject")}</option>
        {options.programmes.map((p) => (
          <optgroup key={p.id} label={p.name}>
            {p.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {p.name} · {s.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <select
        aria-label={t("Grade")}
        className={className}
        value={value?.grade ?? ""}
        disabled={!prog}
        onChange={(e) =>
          value && onChange({ subject: value.subject, grade: e.target.value || null })
        }
      >
        <option value="">{t("Every grade")}</option>
        {(prog?.grades ?? []).map((g) => (
          <option key={g.id} value={g.id}>
            {g.label}
          </option>
        ))}
      </select>
    </div>
  );
}
