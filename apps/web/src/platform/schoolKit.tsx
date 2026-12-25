// K12-1b: shared pieces of the School pages (school.tsx, schoolStandards.tsx).
import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SchoolOverview } from "@ogc/contracts";
import { useT } from "../i18n";
import { platformApi, type SchoolWriteResult } from "./client";
import { useSignedIn } from "./App";

export const INPUT = "rounded-ogc border border-border bg-surface px-3 py-2 text-sm";
export const REASONS: Record<string, string> = {
  not_staff: "Only staff change the school.",
  access_policy: "Your access policy does not include school:manage.",
  not_your_programme: "This belongs to a programme you do not coordinate.",
  already_appointed: "This person already holds this role.",
  not_a_member: "Only a teacher or a staff member of the school can hold an academic role.",
  no_k12_package: "This school does not have the K-12 package.",
  not_found: "Not found — reload the page.",
  invalid: "Check the fields.",
  name_taken: "That name is already used.",
  label_taken: "That label is already used.",
  dates: "Check the dates: the end comes after the start, and terms sit inside the year.",
  grade_mismatch: "The grade does not fit (another programme, or another grade than the homeroom).",
  not_enrolled: "That student is not enrolled in this year.",
  already_promoted: "This year was already promoted.",
  same_year: "Choose another year.",
  other_programme: "That belongs to another programme.",
  year_order: "The new year must start after this one.",
  not_core_subject:
    "Only a subject of an enrichment programme extends a subject of a core programme.",
  code_taken: "That code is already used in this subject.",
  not_moet: "MOET requirements load only into a GDPT 2018 lower-secondary subject.",
  already_linked: "These two standards are already linked.",
  own_proposal: "Someone else decides on a link you proposed.",
  decided: "This link was already decided.",
  note_required: "Say why when you reject.",
  not_allowed: "You cannot do this.",
  // K12-2b (ADR-089): homeroom attendance
  future: "That day has not come yet.",
  too_late: "A form teacher marks up to 7 days back; ask the office for older days.",
  not_member: "That student is not in this homeroom.",
  not_form_teacher: "Only the form teacher of this homeroom marks it.",
  // K12-2a (ADR-088): timetables
  times: "Check the times: each period ends after it starts and periods do not overlap.",
  in_use: "A period you removed is used by the timetable or by sessions: keep it.",
  overlap: "The dates overlap another timetable of this year.",
  has_slots: "Clear the lessons before changing the cycle.",
  generated: "Sessions were generated from this timetable: it stays.",
  break: "That period is a break.",
  day: "That day is not in this timetable.",
  clash: "This clashes with another lesson.",
  no_slots: "Place lessons first.",
  too_many: "Too many sessions at once: shorten the dates.",
};

/** A school write: refresh the school's queries on success, keep the reason to show. */
export function useSchoolWrite() {
  const s = useSignedIn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) =>
      platformApi.schoolWrite(s, path, body),
    onSuccess: (r) => {
      if (r.ok) void qc.invalidateQueries({ queryKey: ["school"] });
    },
  });
}
export function Problem({ r }: { r?: SchoolWriteResult }) {
  const t = useT();
  if (!r || r.ok) return null;
  return (
    <span role="alert" className="text-sm text-danger">
      {t(REASONS[r.reason] ?? r.reason)}
    </span>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  const t = useT();
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted">{t(label)}</span>
      {children}
    </label>
  );
}

/** "Programme · Subject" */
export const subjectLabel = (o: SchoolOverview, id: string) => {
  const x = o.subjects.find((s) => s.id === id);
  if (!x) return "—";
  return `${o.programmes.find((p) => p.id === x.programmeId)?.name ?? ""} · ${x.name}`;
};
