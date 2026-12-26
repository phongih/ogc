/*
 * K12-MB-4: a ManageBac unit's planner, put into the components of the programme's OGC template.
 * Text goes to the first text component the template has for it; a list (key concept, global
 * context, ATL, learner profile) is matched against the component's choices, and whatever does not
 * match stays as text, next to it or in "extra", so nothing the teacher wrote is lost.
 */
import { UNIT_LIMITS, type UnitAnswers, type UnitTemplate } from "@ogc/contracts";
import { plannerNames, plannerText, type MbPlannerField } from "../managebac.js";

/** For each ManageBac field: the template components it may fill, first one present wins. */
const TEXT_TO: Partial<Record<MbPlannerField, string[]>> = {
  statement_of_inquiry: ["soi", "central_idea", "transfer", "goals", "knowledge"],
  guiding_questions: ["questions"],
  objectives: ["objectives", "content", "specific", "goals"],
  aims: ["aims", "goals"],
  criteria: ["criteria", "summative", "periodic"],
  contextual_lens: ["lines", "international"],
  differentiation: ["differentiation", "notes"],
  community_engagement: ["action", "cas"],
};
/** Lists: the checklist they match, and the text component for what does not match */
const LIST_TO: Partial<Record<MbPlannerField, { list: string[]; rest: string[] }>> = {
  specified_concepts: { list: ["key_concept", "key_concepts"], rest: ["related", "concepts"] },
  global_contexts: { list: ["global_context", "theme"], rest: ["international"] },
  approaches_to_learning: { list: ["atl_skills"], rest: ["atl_how"] },
  learner_profiles: { list: ["lp"], rest: [] },
};
export const MB_FIELD_TITLE: Record<MbPlannerField, string> = {
  statement_of_inquiry: "Statement of inquiry",
  guiding_questions: "Inquiry questions",
  objectives: "Objectives",
  aims: "Aims",
  criteria: "Assessment criteria",
  specified_concepts: "Concepts",
  global_contexts: "Global context",
  contextual_lens: "Contextual lens",
  approaches_to_learning: "Approaches to learning",
  learner_profiles: "Learner profile",
  differentiation: "Differentiation",
  community_engagement: "Community engagement",
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** "Inquirer" ~ "Inquirers", "Thinking" ~ "Thinking skills", "Communities" = "Communities" */
export function matchOption(name: string, options: string[]): string | null {
  const n = norm(name);
  if (!n) return null;
  for (const o of options) if (norm(o) === n) return o;
  for (const o of options) {
    const x = norm(o);
    if (x.startsWith(n) || n.startsWith(x)) return o;
  }
  for (const o of options) {
    const first = norm(o).split(" ")[0]!;
    if (first.length >= 5 && n.split(" ")[0] === first) return o;
  }
  return null;
}

export interface MappedUnit {
  answers: UnitAnswers;
  /** what has no component in this template: shown as "More from ManageBac" */
  extra: { title: string; text: string }[];
}

export function mapPlanner(
  planner: Partial<Record<MbPlannerField, unknown>>,
  description: string,
  t: UnitTemplate,
): MappedUnit {
  const comps = new Map(t.sections.flatMap((s) => s.components.map((c) => [c.key, c] as const)));
  const answers: UnitAnswers = {};
  const extra: { title: string; text: string }[] = [];
  const addText = (key: string, text: string) => {
    const prev = typeof answers[key] === "string" ? (answers[key] as string) : "";
    answers[key] = (prev ? `${prev}\n\n${text}` : text).slice(0, UNIT_LIMITS.text);
  };
  const textTo = (keys: string[]) => keys.find((k) => comps.get(k)?.kind === "text") ?? null;
  for (const [field, raw] of Object.entries(planner) as [MbPlannerField, unknown][]) {
    const list = LIST_TO[field];
    if (list) {
      const names = plannerNames(raw);
      const key = list.list.find((k) => comps.get(k)?.kind === "checklist");
      const options = key ? (comps.get(key)!.options ?? []) : [];
      const hit = new Set<string>();
      const rest: string[] = [];
      for (const n of names) {
        const o = key ? matchOption(n, options) : null;
        if (o) hit.add(o);
        else rest.push(n);
      }
      if (key && hit.size) answers[key] = options.filter((o) => hit.has(o));
      // the details written under the list (how ATL is taught, …) count as text too
      const details = plannerText(raw)
        .split("\n")
        .filter((l) => !names.includes(l));
      const leftover = [...rest, ...details].join("\n").trim();
      if (leftover) {
        const into = textTo(list.rest);
        if (into) addText(into, leftover);
        else
          extra.push({ title: MB_FIELD_TITLE[field], text: leftover.slice(0, UNIT_LIMITS.text) });
      }
      continue;
    }
    const text = plannerText(raw).trim();
    if (!text) continue;
    const into = textTo(TEXT_TO[field] ?? []);
    if (into) addText(into, text);
    else extra.push({ title: MB_FIELD_TITLE[field], text: text.slice(0, UNIT_LIMITS.text) });
  }
  void description; // kept beside the answers by the caller
  return { answers, extra };
}
