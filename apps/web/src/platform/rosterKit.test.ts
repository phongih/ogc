// R-2: roster import — reading, planning (no side effects), and queueing in dependency order.
import { describe, expect, it } from "vitest";
import type { MembersView } from "./client";
import { planRoster, rowsOf, rowsOfPaste, runPlan, type RunStep } from "./rosterKit";

const member = (id: string, name: string, role: string, email: string | null = null) =>
  ({
    id,
    name,
    role,
    email,
    signIn: "none",
    classes: [],
  }) as unknown as MembersView["members"][number];
const view = (extra: MembersView["members"] = []): MembersView => ({
  centers: [{ id: "c1", name: "Anh Ngữ London" }],
  members: [
    member("t-1", "Johnny Tran", "teacher", "johnny@x.vn"),
    member("lrn-1", "Monica", "learner"),
    ...extra,
  ],
  classes: [{ id: "cls-1", name: "B1", center: "c1", teacher: "t-1", learners: ["lrn-1"] }],
  requests: [],
});

describe("roster import", () => {
  it("reads headers in Vietnamese or English, any order; else the default order", () => {
    const a = rowsOf([
      ["Lớp", "Tên học viên", "Email phụ huynh", "Phụ huynh"],
      ["B1", "An", "ha@x.vn", "Hà"],
      ["", "", "", ""],
    ]);
    expect(a).toEqual([
      {
        line: 2,
        learner: "An",
        cls: "B1",
        learnerEmail: "",
        guardian: "Hà",
        guardianEmail: "ha@x.vn",
        teacher: "",
      },
    ]);
    const b = rowsOfPaste("Student\tClass\tStudent email\nBo\tA2\tBO@X.VN\n");
    expect(b[0]).toMatchObject({ learner: "Bo", cls: "A2", learnerEmail: "bo@x.vn" });
    const c = rowsOfPaste("Lan,A1\nMai,A1");
    expect(c.map((r) => [r.learner, r.cls])).toEqual([
      ["Lan", "A1"],
      ["Mai", "A1"],
    ]);
  });

  it("plans: matches existing learners and classes, flags problems, keeps the 15-learner cap", () => {
    const rows = rowsOf([
      ["Học viên", "Lớp", "Email học viên", "Phụ huynh", "Email phụ huynh", "Giáo viên"],
      ["Monica", "B1", "", "", "", ""], // already in B1
      ["monica", "Starter", "", "", "", "Johnny Tran"], // existing learner, new class with a known teacher
      ["An", "Starter", "", "Hà", "ha@x.vn", ""],
      ["An", "Starter", "", "", "", ""], // duplicate row
      ["", "Starter", "", "", "", ""],
      ["Bo", "", "", "", "", ""],
      ["Cu", "B1", "johnny@x.vn", "", "", ""], // a teacher's e-mail
      ["Di", "B1", "bad", "", "", ""],
      ["Em", "B1", "", "Ba", "", ""], // parent without e-mail
      ["Gi", "B1", "", "", "johnny@x.vn", ""], // parent e-mail already a member
    ]);
    const p = planRoster(rows, view());
    expect(p.rows.map((r) => r.skip)).toEqual([
      "already_in_class",
      null,
      null,
      "duplicate",
      "no_name",
      "no_class",
      "email_in_use",
      "bad_email",
      null,
      null,
    ]);
    expect(p.rows[1]).toMatchObject({
      learnerId: "lrn-1",
      classId: null,
      notes: ["existing_learner", "new_class"],
    });
    expect(p.newClasses).toEqual([{ name: "Starter", teacher: "t-1" }]);
    expect(p.rows[2]!.notes).toEqual(["new_learner", "new_class", "new_parent"]);
    expect(p.rows[8]!.notes).toContain("parent_no_email");
    expect(p.rows[9]!.notes).toContain("parent_exists");
    expect(p.newLearners).toBe(3); // An, Em, Gi
    expect(p.newParents).toBe(1);

    const many = rowsOf(Array.from({ length: 16 }, (_, i) => [`L${i}`, "B1"]));
    const capped = planRoster(many, view());
    expect(capped.rows.filter((r) => r.skip === "learner_cap")).toHaveLength(2); // 1 existing + 14 new = 15
    // K12-1 (ADR-084): a K-12 school's cap is 400
    expect(planRoster(many, view(), 400).rows.filter((r) => r.skip === "learner_cap")).toHaveLength(0);
  });

  it("queues classes, then learners, then enrolments, then parents (one per e-mail)", async () => {
    const rows = rowsOf([
      ["Học viên", "Lớp", "Phụ huynh", "Email phụ huynh"],
      ["An", "Starter", "Hà", "ha@x.vn"],
      ["Bình", "Starter", "Hà", "ha@x.vn"],
      ["Monica", "Starter", "", ""],
    ]);
    const plan = planRoster(rows, view());
    const calls: [string, Record<string, unknown>][] = [];
    let n = 0;
    const steps: RunStep[] = [];
    await runPlan(
      plan,
      "c1",
      async (kind, payload) => {
        calls.push([kind, payload]);
        if (payload.name === "Bình")
          throw Object.assign(new Error("x"), { body: { error: "learner_cap" } });
        return { id: `${kind === "add_class" ? "cls" : "lrn"}-n${++n}` };
      },
      (s) => steps.push(s),
    );
    expect(
      calls.map(([k, p]) => `${k}:${String(p.name ?? `${String(p.learner)}>${String(p.class)}`)}`),
    ).toEqual([
      "add_class:Starter",
      "add_person:An",
      "add_person:Bình",
      "add_to_class:lrn-n2>cls-n1",
      "add_to_class:lrn-1>cls-n1",
      "add_person:Hà",
    ]);
    expect(calls.at(-1)![1]).toEqual({
      role: "guardian",
      name: "Hà",
      email: "ha@x.vn",
      learners: ["lrn-n2"],
    });
    expect(steps.filter((s) => !s.ok)).toEqual([
      { what: "learner", label: "Bình", ok: false, error: "learner_cap" },
    ]);
  });
});
