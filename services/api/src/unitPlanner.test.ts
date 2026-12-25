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
