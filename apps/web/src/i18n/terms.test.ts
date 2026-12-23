import { describe, expect, it } from "vitest";
import { translate, withTerms } from "./index";

describe("PK-0 package words", () => {
  it("a K-12 school says students / học sinh; the default keeps learners / học viên", () => {
    expect(withTerms("vi", "Học viên đang học · 3 học viên", "k12")).toBe(
      "Học sinh đang học · 3 học sinh",
    );
    expect(withTerms("en", "Learners and learner", "k12")).toBe("Students and student");
    expect(withTerms("en", "Learners", "default")).toBe("Learners");
    expect(translate("en", "Learner {name}", { name: "A" }, "k12")).toBe("Student A");
  });
});
