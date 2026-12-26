import { describe, expect, it } from "vitest";
import {
  PROGRAMME_PRESETS,
  cleanUnitAnswers,
  cleanUnitTemplate,
  unitTemplatePreset,
} from "@ogc/contracts";

describe("unit planner templates (K12-R-3)", () => {
  it("every programme's starting template is a valid template, keys unique", () => {
    for (const p of PROGRAMME_PRESETS) {
      const t = unitTemplatePreset(p);
      expect(cleanUnitTemplate(t), p).toEqual(t);
      const keys = t.sections.flatMap((s) => s.components.map((c) => c.key));
      expect(new Set(keys).size, p).toBe(keys.length);
    }
    expect(unitTemplatePreset("ib_myp").sections[0]!.components.map((c) => c.key)).toContain("soi");
  });
  it("refuses a broken template", () => {
    expect(
      cleanUnitTemplate({
        sections: [{ key: "a", title: "A", components: [{ key: "x", kind: "html", title: "X" }] }],
      }),
    ).toBeNull();
    expect(
      cleanUnitTemplate({
        sections: [
          {
            key: "a",
            title: "A",
            components: [
              { key: "x", kind: "text", title: "X" },
              { key: "x", kind: "text", title: "Y" },
            ],
          },
        ],
      }),
    ).toBeNull();
    expect(
      cleanUnitTemplate({ sections: [{ key: "A B", title: "A", components: [] }] }),
    ).toBeNull();
  });
  it("keeps a unit's answers to the template's components and choices", () => {
    const t = unitTemplatePreset("ib_myp");
    expect(
      cleanUnitAnswers(t, {
        key_concept: ["Change"],
        soi: "Change shapes us",
        unknown: "x",
        lessons: [],
      }),
    ).toEqual({
      key_concept: ["Change"],
      soi: "Change shapes us",
    });
    expect(cleanUnitAnswers(t, { key_concept: ["Not a key concept"] })).toBeNull();
    expect(cleanUnitAnswers(t, { soi: ["not text"] })).toBeNull();
  });
});

describe("ManageBac planner into the OGC template (K12-MB-4)", async () => {
  const { mapPlanner, matchOption } = await import("./domains/mbUnitsMap.js");
  const { plannerText, richText } = await import("./managebac.js");
  it("reads rich text as plain lines", () => {
    expect(richText("<p>One &amp; two</p><ul><li>three</li><li> four </li></ul>")).toBe(
      "One & two\nthree\nfour",
    );
    expect(
      plannerText({ inquiry_questions: [{ id: 1, question: "<p>Why?</p>" }], meta: { id: 9 } }),
    ).toBe("Why?");
  });
  it("matches ManageBac names to the template's choices", () => {
    expect(matchOption("Inquirer", ["Inquirers", "Thinkers"])).toBe("Inquirers");
    expect(matchOption("Thinking", ["Thinking skills", "Social skills"])).toBe("Thinking skills");
    expect(matchOption("Logic", ["Change", "Systems"])).toBeNull();
  });
  it("puts what has no component of the template aside, and keeps unmatched names as text", () => {
    const dp = mapPlanner(
      {
        statement_of_inquiry: "Something to transfer",
        guiding_questions: { inquiry_questions: [{ question: "Q?" }] },
        learner_profiles: [{ name: "Caring" }, { name: "Brave" }],
      },
      "",
      unitTemplatePreset("ib_dp"),
    );
    expect(dp.answers).toMatchObject({ transfer: "Something to transfer", lp: ["Caring"] });
    expect(dp.extra).toEqual([
      { title: "Inquiry questions", text: "Q?" },
      { title: "Learner profile", text: "Brave" },
    ]);
    const gdpt = mapPlanner(
      { objectives: "<p>Đọc hiểu</p>" },
      "",
      unitTemplatePreset("gdpt_lower"),
    );
    expect(gdpt.answers).toEqual({ specific: "Đọc hiểu" });
  });
});
