/*
 * K12-R-3 (owner 25/12): unit planners of an international K-12 school.
 *
 * Each programme has a unit planner template (its coordinator adjusts it): sections of components,
 * each switched on or off, with the school's own title and hint, and whether it shows on the unit's
 * "At a glance". A course (a subject and grade, K12-CS) holds several units; a teacher writes each
 * unit along its programme's template. OGC's starting templates follow the IB programmes and
 * GDPT 2018; their hints are OGC's own words. The official IB names (learner profile attributes,
 * ATL skill categories, MYP key concepts and global contexts, PYP themes and concepts) are lists.
 */
import type { ProgrammePreset } from "./school.js";

export type UnitComponentKind = "text" | "checklist" | "standards" | "lessons";
export interface UnitComponent {
  /** stable key: a unit's answers are kept by it, even if the component is renamed or switched off */
  key: string;
  kind: UnitComponentKind;
  title: string;
  hint: string;
  on: boolean;
  /** shown on the unit's "At a glance" */
  glance: boolean;
  /** a checklist's choices */
  options?: string[];
}
export interface UnitSection {
  key: string;
  title: string;
  on: boolean;
  components: UnitComponent[];
}
export interface UnitTemplate {
  sections: UnitSection[];
}
/** A unit's answers, by component key: text, or the chosen options / standards / lesson ids. */
export type UnitAnswers = Record<string, string | string[]>;

export const UNIT_LIMITS = {
  sections: 20,
  components: 25,
  title: 80,
  hint: 600,
  options: 40,
  option: 80,
  text: 8000,
  units: 60,
  unitTitle: 120,
  comment: 2000,
} as const;

export const LEARNER_PROFILE = [
  "Inquirers",
  "Knowledgeable",
  "Thinkers",
  "Communicators",
  "Principled",
  "Open-minded",
  "Caring",
  "Risk-takers",
  "Balanced",
  "Reflective",
];
export const ATL_SKILLS = [
  "Thinking skills",
  "Communication skills",
  "Social skills",
  "Self-management skills",
  "Research skills",
];
export const MYP_KEY_CONCEPTS = [
  "Aesthetics",
  "Change",
  "Communication",
  "Communities",
  "Connections",
  "Creativity",
  "Culture",
  "Development",
  "Form",
  "Global interactions",
  "Identity",
  "Logic",
  "Perspective",
  "Relationships",
  "Systems",
  "Time, place and space",
];
export const MYP_GLOBAL_CONTEXTS = [
  "Identities and relationships",
  "Orientation in space and time",
  "Personal and cultural expression",
  "Scientific and technical innovation",
  "Globalization and sustainability",
  "Fairness and development",
];
export const PYP_THEMES = [
  "Who we are",
  "Where we are in place and time",
  "How we express ourselves",
  "How the world works",
  "How we organize ourselves",
  "Sharing the planet",
];
export const PYP_KEY_CONCEPTS = [
  "Form",
  "Function",
  "Causation",
  "Change",
  "Connection",
  "Perspective",
  "Responsibility",
];
export const GDPT_QUALITIES = ["Yêu nước", "Nhân ái", "Chăm chỉ", "Trung thực", "Trách nhiệm"];
export const GDPT_COMPETENCES = [
  "Tự chủ và tự học",
  "Giao tiếp và hợp tác",
  "Giải quyết vấn đề và sáng tạo",
];

const c = (
  key: string,
  title: string,
  hint: string,
  opts: { kind?: UnitComponentKind; glance?: boolean; on?: boolean; options?: string[] } = {},
): UnitComponent => ({
  key,
  kind: opts.kind ?? "text",
  title,
  hint,
  on: opts.on ?? true,
  glance: opts.glance ?? false,
  ...(opts.options ? { options: opts.options } : {}),
});
const s = (key: string, title: string, components: UnitComponent[], on = true): UnitSection => ({
  key,
  title,
  on,
  components,
});

// shared sections, in OGC's words
const assessment = (criteria: boolean) =>
  s("assessment", "Assessment", [
    c(
      "formative",
      "Formative assessment",
      "How will you find out what learners already know, and follow their learning during the unit? Which feedback will they get, and when?",
    ),
    c(
      "summative",
      "Summative assessment",
      "What will learners produce or do to show their understanding at the end of the unit? What makes it a fair, valid task?",
      { glance: true },
    ),
    ...(criteria
      ? [
          c(
            "criteria",
            "Assessment criteria",
            "Which of the subject's criteria does the summative task assess?",
            { glance: true },
          ),
        ]
      : []),
    c(
      "self_peer",
      "Self and peer assessment",
      "Where will learners judge their own work and each other's?",
      { on: false },
    ),
  ]);
const learning = () =>
  s("learning", "Learning experiences", [
    c(
      "prior",
      "Prior learning",
      "What should learners already know and be able to do? How will you check it?",
    ),
    c(
      "strategies",
      "Teaching strategies",
      "Which approaches will you use (inquiry, cooperative work, direct teaching, flipped…) and why do they fit this unit?",
    ),
    c(
      "activities",
      "Learning activities",
      "Through which experiences will learners build and practise the knowledge and skills?",
    ),
    c(
      "differentiation",
      "Differentiation",
      "How will learners with different needs reach the goals? Name the support and the extension, including learners with an individual plan.",
    ),
    c(
      "expectations",
      "What learners are told",
      "How will learners know what is expected of them, and what acceptable evidence of learning looks like?",
    ),
  ]);
const reflection = () =>
  s("reflection", "Reflection", [
    c(
      "before",
      "Before the unit",
      "Why was the unit planned this way? What might be hard for learners or for you?",
    ),
    c(
      "during",
      "During the unit",
      "What did learners find engaging? Which questions came up? What did you change?",
    ),
    c("worked", "What worked well", "Which parts (content, assessment, planning) went as hoped?"),
    c("not_worked", "What did not work well", "Which parts did not go as hoped, and why?"),
    c("next_time", "Next time", "Notes and changes for the next time this unit is taught."),
  ]);
const lessons = () =>
  s("lessons", "Lessons and resources", [
    c("lessons", "Lessons", "The lessons of this course that make up the unit, in order.", {
      kind: "lessons",
      glance: true,
    }),
    c("resources", "Resources", "Books, links, materials and equipment the unit needs."),
  ]);
const standards = (title: string, hint: string) =>
  c("standards", title, hint, { kind: "standards", glance: true });

/** OGC's starting template for a programme (the coordinator adjusts it). */
export function unitTemplatePreset(preset: ProgrammePreset): UnitTemplate {
  if (preset === "ib_dp")
    return {
      sections: [
        s("inquiry", "Inquiry and purpose", [
          c(
            "transfer",
            "Transfer goals",
            "The long-term goals this unit serves: what should learners be able to do on their own, in new situations, long after the unit? One to three goals.",
            { glance: true },
          ),
          c(
            "misconceptions",
            "Likely misconceptions",
            "What misunderstandings about the content, skills or concepts might learners bring or develop?",
          ),
        ]),
        s("curriculum", "Curriculum", [
          c(
            "aims",
            "Course aims",
            "Which aims and objectives of the course does this unit address?",
          ),
          c(
            "content",
            "Syllabus content",
            "Which parts of the syllabus does the unit cover? At the end, learners will know…",
          ),
          standards("Standards", "The school's standards this unit teaches."),
          c(
            "concepts",
            "Concepts",
            "The concepts learners explore: broad, transferable ideas drawn from the subject.",
          ),
        ]),
        s("atl", "Approaches to learning", [
          c(
            "atl_skills",
            "ATL skills",
            "Which approaches to learning are taught explicitly, and how?",
            { kind: "checklist", options: ATL_SKILLS, glance: true },
          ),
          c(
            "atl_how",
            "How they are taught",
            "Describe how learners practise and reflect on these skills.",
          ),
        ]),
        s("learner_profile", "Developing IB learners", [
          c(
            "lp",
            "Learner profile",
            "Which attributes does the unit develop, and how? Choose a few and be specific.",
            { kind: "checklist", options: LEARNER_PROFILE, glance: true },
          ),
        ]),
        s("connections", "Connections", [
          c(
            "international",
            "International-mindedness",
            "How will the unit help learners engage with issues of global significance or several perspectives?",
          ),
          c(
            "integrity",
            "Academic integrity",
            "How is academic honesty taught or reinforced in this unit?",
          ),
          c(
            "language",
            "Language and literacy",
            "Which explicit language and literacy learning happens in the unit?",
          ),
          c("tok", "TOK connections", "How does the unit connect with Theory of Knowledge?"),
          c(
            "cas",
            "CAS connections",
            "How might the unit inspire creativity, activity or service?",
          ),
        ]),
        assessment(true),
        learning(),
        reflection(),
        lessons(),
      ],
    };
  if (preset === "ib_myp")
    return {
      sections: [
        s("inquiry", "Inquiry", [
          c("key_concept", "Key concept", "The one key concept that frames the unit.", {
            kind: "checklist",
            options: MYP_KEY_CONCEPTS,
            glance: true,
          }),
          c(
            "related",
            "Related concepts",
            "Two or three concepts from the subject that deepen the key concept.",
            { glance: true },
          ),
          c(
            "global_context",
            "Global context",
            "The context that makes the unit matter to learners and the world.",
            { kind: "checklist", options: MYP_GLOBAL_CONTEXTS, glance: true },
          ),
          c(
            "soi",
            "Statement of inquiry",
            "One meaningful sentence joining the key concept, the related concepts and the global context.",
            { glance: true },
          ),
          c(
            "questions",
            "Inquiry questions",
            "Factual, conceptual and debatable questions that drive the inquiry.",
          ),
        ]),
        s("objectives", "Objectives", [
          c(
            "objectives",
            "Subject objectives",
            "Which strands of the subject's objectives does the unit address?",
          ),
          standards("Standards", "The school's standards this unit teaches."),
          c("content", "Content", "The knowledge and skills learners will meet."),
        ]),
        s("atl", "Approaches to learning", [
          c(
            "atl_skills",
            "ATL skills",
            "Which approaches to learning are taught explicitly, and how?",
            { kind: "checklist", options: ATL_SKILLS, glance: true },
          ),
          c(
            "atl_how",
            "How they are taught",
            "Describe how learners practise and reflect on these skills.",
          ),
        ]),
        s("learner_profile", "Learner profile", [
          c(
            "lp",
            "Learner profile attributes",
            "Which attributes does the unit develop, and how?",
            { kind: "checklist", options: LEARNER_PROFILE },
          ),
        ]),
        s("action", "Action", [
          c(
            "action",
            "Action and service",
            "How might learners take responsible action from what they learn?",
          ),
        ]),
        assessment(true),
        learning(),
        reflection(),
        lessons(),
      ],
    };
  if (preset === "ib_pyp")
    return {
      sections: [
        s("inquiry", "Inquiry", [
          c("theme", "Transdisciplinary theme", "The theme the unit of inquiry belongs to.", {
            kind: "checklist",
            options: PYP_THEMES,
            glance: true,
          }),
          c(
            "central_idea",
            "Central idea",
            "The enduring understanding at the heart of the unit.",
            { glance: true },
          ),
          c("lines", "Lines of inquiry", "Three or four lines that open up the central idea.", {
            glance: true,
          }),
          c("key_concepts", "Key concepts", "The concepts that drive the inquiry.", {
            kind: "checklist",
            options: PYP_KEY_CONCEPTS,
          }),
          c("related", "Related concepts", "Concepts from the subjects that deepen the inquiry."),
          c(
            "questions",
            "Teacher and learner questions",
            "Questions that provoke and guide the inquiry.",
          ),
        ]),
        s("curriculum", "Learning goals", [
          standards(
            "Learning outcomes",
            "The school's standards and outcomes this unit addresses.",
          ),
        ]),
        s("atl", "Approaches to learning", [
          c("atl_skills", "ATL skills", "Which approaches to learning are developed?", {
            kind: "checklist",
            options: ATL_SKILLS,
          }),
        ]),
        s("learner_profile", "Learner profile", [
          c(
            "lp",
            "Learner profile attributes",
            "Which attributes does the unit develop, and how?",
            { kind: "checklist", options: LEARNER_PROFILE },
          ),
        ]),
        s("action", "Action", [
          c("action", "Agency and action", "How might learners show agency and take action?"),
        ]),
        assessment(false),
        learning(),
        reflection(),
        lessons(),
      ],
    };
  if (preset.startsWith("gdpt"))
    return {
      sections: [
        s("goals", "Yêu cầu cần đạt", [
          standards(
            "Yêu cầu cần đạt",
            "Các yêu cầu cần đạt của chương trình môn học (GDPT 2018) mà chủ đề này giải quyết.",
          ),
          c("knowledge", "Kiến thức", "Học sinh sẽ biết gì sau chủ đề?", { glance: true }),
        ]),
        s("competences", "Năng lực và phẩm chất", [
          c("general", "Năng lực chung", "Những năng lực chung được hình thành và phát triển.", {
            kind: "checklist",
            options: GDPT_COMPETENCES,
            glance: true,
          }),
          c("specific", "Năng lực đặc thù", "Năng lực đặc thù của môn học trong chủ đề."),
          c("qualities", "Phẩm chất", "Những phẩm chất chủ yếu được bồi dưỡng.", {
            kind: "checklist",
            options: GDPT_QUALITIES,
          }),
        ]),
        s("materials", "Thiết bị và học liệu", [
          c(
            "materials",
            "Thiết bị dạy học và học liệu",
            "Thiết bị, đồ dùng, học liệu cho giáo viên và học sinh.",
          ),
        ]),
        s("process", "Tiến trình dạy học", [
          c("warmup", "Mở đầu", "Hoạt động khởi động, xác định vấn đề."),
          c("new", "Hình thành kiến thức mới", "Các hoạt động hình thành kiến thức, kỹ năng."),
          c("practice", "Luyện tập", "Các hoạt động luyện tập, củng cố."),
          c("apply", "Vận dụng", "Vận dụng vào tình huống thực tiễn."),
        ]),
        s("assessment", "Kiểm tra, đánh giá", [
          c(
            "formative",
            "Đánh giá thường xuyên",
            "Cách theo dõi, nhận xét quá trình học của học sinh.",
          ),
          c("periodic", "Đánh giá định kỳ", "Bài kiểm tra hoặc sản phẩm cuối chủ đề.", {
            glance: true,
          }),
        ]),
        s("reflection", "Rút kinh nghiệm", [
          c("notes", "Rút kinh nghiệm", "Điều chỉnh cho lần dạy sau."),
        ]),
        lessons(),
      ],
    };
  return {
    sections: [
      s("goals", "Goals", [
        c("goals", "Learning goals", "What will learners know and be able to do?", {
          glance: true,
        }),
        standards("Standards", "The school's standards this unit teaches."),
      ]),
      assessment(false),
      learning(),
      reflection(),
      lessons(),
    ],
  };
}

/** A template as stored or sent, made safe: lengths, keys, kinds (null: not a template). */
export function cleanUnitTemplate(v: unknown): UnitTemplate | null {
  const o = v as { sections?: unknown } | null;
  if (!o || !Array.isArray(o.sections) || o.sections.length > UNIT_LIMITS.sections) return null;
  const KEY = /^[a-z0-9_]{1,40}$/;
  const str = (x: unknown, n: number) => (typeof x === "string" ? x.slice(0, n) : "");
  const keys = new Set<string>();
  const sections: UnitSection[] = [];
  for (const sx of o.sections as Record<string, unknown>[]) {
    if (!sx || !KEY.test(String(sx.key)) || !Array.isArray(sx.components)) return null;
    if (sx.components.length > UNIT_LIMITS.components) return null;
    const components: UnitComponent[] = [];
    for (const cx of sx.components as Record<string, unknown>[]) {
      const key = String(cx?.key ?? "");
      const kind = cx?.kind as UnitComponentKind;
      if (!KEY.test(key) || keys.has(key)) return null;
      if (!["text", "checklist", "standards", "lessons"].includes(kind)) return null;
      keys.add(key);
      const title = str(cx.title, UNIT_LIMITS.title).trim();
      if (!title) return null;
      const options =
        kind === "checklist"
          ? (Array.isArray(cx.options) ? cx.options : [])
              .map((x) => str(x, UNIT_LIMITS.option).trim())
              .filter(Boolean)
              .slice(0, UNIT_LIMITS.options)
          : undefined;
      components.push({
        key,
        kind,
        title,
        hint: str(cx.hint, UNIT_LIMITS.hint),
        on: cx.on !== false,
        glance: cx.glance === true,
        ...(options ? { options } : {}),
      });
    }
    const title = str(sx.title, UNIT_LIMITS.title).trim();
    if (!title) return null;
    sections.push({ key: String(sx.key), title, on: sx.on !== false, components });
  }
  return { sections };
}

/** A unit's answers, kept to the template's components and their kinds. */
export function cleanUnitAnswers(t: UnitTemplate, v: unknown): UnitAnswers | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const kinds = new Map(t.sections.flatMap((s) => s.components.map((c) => [c.key, c] as const)));
  const out: UnitAnswers = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const comp = kinds.get(k);
    if (!comp) continue;
    if (comp.kind === "text") {
      if (typeof x !== "string" || x.length > UNIT_LIMITS.text) return null;
      if (x.trim()) out[k] = x;
    } else {
      if (
        !Array.isArray(x) ||
        x.length > 200 ||
        x.some((y) => typeof y !== "string" || y.length > 120)
      )
        return null;
      const list = [...new Set(x as string[])];
      if (comp.kind === "checklist" && list.some((y) => !(comp.options ?? []).includes(y)))
        return null;
      if (list.length) out[k] = list;
    }
  }
  return out;
}

// ── views ────────────────────────────────────────────────────────────────────────────────────
export interface UnitTemplateView {
  programmeId: string;
  programme: string;
  template: UnitTemplate;
  /** the school's own template (false: OGC's starting template) */
  custom: boolean;
  canEdit: boolean;
}
export interface UnitComment {
  id: string;
  by: string;
  byName: string;
  body: string;
  at: string;
}
export interface CourseUnit {
  id: string;
  title: string;
  position: number;
  /** planned weeks, e.g. 6 (null: not said) */
  weeks: number | null;
  answers: UnitAnswers;
  revision: number;
  updatedAt: string;
  updatedByName: string;
  /** CP-2: the subject's criteria this unit assesses summatively */
  summativeCriteria?: string[];
  comments: UnitComment[];
  /** K12-MB-4: a ManageBac unit (read-only), when it starts, what its planner has beyond the template */
  source?: "managebac";
  startsOn?: string | null;
  more?: { title: string; text: string }[];
  /** false while its planner is still to read */
  planned?: boolean;
}
export interface CourseUnitsView {
  /** the course's programme template (null: the course has no subject yet) */
  template: UnitTemplate | null;
  programme: string | null;
  units: CourseUnit[];
  /** the subject's standards and the course's lessons, to choose from */
  standards: { id: string; code: string; text: string }[];
  /** CP-1/CP-2: the subject's assessment criteria */
  criteria?: { id: string; code: string; name: string }[];
  lessons: { id: string; title: string }[];
  canEdit: boolean;
  canComment: boolean;
}

/** K12 class page (owner 26/12): a class's units come from the course its teachers chose. */
export interface ClassUnit {
  id: string;
  title: string;
  position: number;
  weeks: number | null;
  /** K12-MB-4: from ManageBac, with its own start date */
  source?: "managebac";
  startsOn?: string | null;
  comments: number;
  /** the template's "at a glance" components that have an answer */
  glance: { title: string; value: string }[];
}
export interface ClassCourseOption {
  ref: string;
  title: string;
  ownerName: string;
  grade: string | null;
}
export interface ClassUnitsView {
  /** false: not a K-12 subject class (no subject to plan along) */
  k12: boolean;
  course: ClassCourseOption | null;
  /** the subject's courses (same grade, or no grade) the class may follow */
  options: ClassCourseOption[];
  canChoose: boolean;
  /** the caller may open the course's plan in Course Studio */
  canOpen: boolean;
  programme: string | null;
  yearStartsOn: string | null;
  yearEndsOn: string | null;
  units: ClassUnit[];
}
