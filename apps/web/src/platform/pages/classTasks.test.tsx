// CP-3 (owner 27/12): a class's tasks linked to a unit of its plan and to criteria; OGC suggests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassGradebook, ClassTasksView, ClassTermGrades } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { ApiError, platformApi } from "../client";
import { ClassTasksTab } from "./classTabs";
import { ClassGradebookTab } from "./classGradebook";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Ben",
  role: "teacher" as const,
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const view: ClassTasksView = {
  tasks: [
    {
      id: "t1",
      title: "Essay (Criterion A)",
      kind: "summative",
      category: null,
      dueAt: "2099-09-10T05:00:00Z",
      notes: null,
      source: "managebac",
      unitId: null,
      criteria: [],
      suggestion: { unitId: "u1", criteria: ["c1"] },
    },
    {
      id: "t2",
      title: "Quiz",
      kind: "formative",
      category: null,
      dueAt: "2099-09-12T05:00:00Z",
      notes: null,
      source: "ogc",
      unitId: "u1",
      criteria: ["c1"],
      suggestion: null,
    },
  ],
  units: [{ id: "u1", title: "Essays", from: "2099-09-01", to: "2099-09-28" }],
  criteria: [{ id: "c1", code: "A", name: "Analysing" }],
  canEdit: true,
};

const renderTab = () =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <ClassTasksTab classId="k1" />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("class tasks (CP-3)", () => {
  it("shows each task's unit and criteria, OGC's suggestion, and accepts it", async () => {
    vi.spyOn(platformApi, "classTasks").mockResolvedValue(view);
    const write = vi
      .spyOn(platformApi, "classTaskWrite")
      .mockResolvedValue({ ok: true, linked: 1 });
    renderTab();
    expect(await screen.findByText(/(Suggested|Gợi ý): Essays · A/)).toBeTruthy();
    expect(screen.getByText(/(Criteria|Tiêu chí) A/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: /(Accept 1 suggestions|Nhận 1 gợi ý)/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "k1", "/accept", {});
  });

  it("adds a task of the class with its unit and criteria", async () => {
    vi.spyOn(platformApi, "classTasks").mockResolvedValue(view);
    const write = vi.spyOn(platformApi, "classTaskWrite").mockResolvedValue({ ok: true, id: "t3" });
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: /^\+ Task$/ }));
    await userEvent.type(
      screen.getByRole("textbox", { name: /(Task title|Tên task)/ }),
      "Lab report",
    );
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /^Unit$/ }), "u1");
    await userEvent.click(screen.getByRole("button", { name: /A · Analysing/ }));
    await userEvent.click(screen.getByRole("button", { name: /(Add the task|Thêm task)/ }));
    expect(write).toHaveBeenCalledWith(session, "k1", "", {
      title: "Lab report",
      kind: "formative",
      dueAt: null,
      unitId: "u1",
      criteria: ["c1"],
    });
  });
});

describe("class gradebook (K12-3a)", () => {
  const gb: ClassGradebook = {
    classId: "k1",
    preset: "ib_myp",
    terms: [{ id: "t1", label: "First Semester", from: "2099-08-01", to: "2099-12-31" }],
    tasks: [
      {
        id: "a",
        title: "Essay",
        kind: "summative",
        dueAt: "2099-09-10T05:00:00Z",
        source: "managebac",
        unitId: null,
      },
      {
        id: "b",
        title: "Paper 1",
        kind: "summative",
        dueAt: "2100-02-10T05:00:00Z",
        source: "managebac",
        unitId: null,
      },
    ],
    learners: [
      { id: "l1", name: "Learner One" },
      { id: "l2", name: "Learner Two" },
    ],
    cells: [
      {
        taskId: "a",
        learnerId: "l1",
        points: null,
        maxPoints: null,
        mark: null,
        levels: [
          { code: "A", score: 5 },
          { code: "B", score: 6 },
        ],
        status: "graded",
        comment: "Clear argument",
        gradedAt: "2099-09-12T03:00:00Z",
        source: "managebac",
      },
      {
        taskId: "b",
        learnerId: "l1",
        points: 35,
        maxPoints: 40,
        mark: "7",
        levels: [],
        status: "graded",
        comment: null,
        gradedAt: "2100-02-12T03:00:00Z",
        source: "managebac",
      },
      {
        taskId: "a",
        learnerId: "l2",
        points: null,
        maxPoints: null,
        mark: null,
        levels: [],
        status: "na",
        comment: null,
        gradedAt: null,
        source: "managebac",
      },
    ],
    criteria: [{ code: "A", name: "Analysing" }],
    lastGradedAt: "2100-02-12T03:00:00Z",
  };
  const renderGb = () =>
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <ClassGradebookTab classId="k1" />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
  it("reads criterion levels, points and grades, N/A; a term shows its tasks", async () => {
    vi.spyOn(platformApi, "classGradebook").mockResolvedValue(gb);
    renderGb();
    expect(await screen.findByText("Learner One")).toBeTruthy();
    expect(screen.getByTitle("Clear argument")).toBeTruthy();
    expect(screen.getByText(/35\/40/)).toBeTruthy();
    expect(screen.getByText("N/A")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "First Semester" }));
    expect(screen.queryByText(/35\/40/)).toBeNull();
  });
  it("tells others the gradebook is not theirs to see", async () => {
    vi.spyOn(platformApi, "classGradebook").mockRejectedValue(
      new ApiError(403, { error: "not_allowed" }),
    );
    renderGb();
    expect(
      await screen.findByText(
        /(Subject Lead see the gradebook|Subject Lead của môn xem được sổ điểm)/,
      ),
    ).toBeTruthy();
  });
});

describe("grading an OGC task (K12-3b)", () => {
  const book: ClassGradebook = {
    classId: "k1",
    preset: "ib_dp",
    terms: [],
    tasks: [
      {
        id: "p1",
        title: "Paper 1",
        kind: "summative",
        dueAt: null,
        source: "ogc",
        unitId: null,
        criteria: [],
        maxPoints: 40,
        boundaries: [
          { grade: "7", min: 33 },
          { grade: "6", min: 28 },
        ],
        publishedAt: null,
      },
    ],
    learners: [{ id: "l1", name: "Learner One" }],
    cells: [],
    criteria: [],
    lastGradedAt: null,
    canGrade: true,
  };
  it("points give the grade from the boundaries; saves, then publishes", async () => {
    vi.spyOn(platformApi, "classGradebook").mockResolvedValue(book);
    const grade = vi.spyOn(platformApi, "gradeTask").mockResolvedValue({ ok: true, saved: 1 });
    const pub = vi.spyOn(platformApi, "classTaskWrite").mockResolvedValue({ ok: true });
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <ClassGradebookTab classId="k1" />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    await screen.findByText("Paper 1");
    await userEvent.click(await screen.findByRole("button", { name: /^(Grade this task|Chấm)$/ }));
    await userEvent.type(screen.getByRole("spinbutton", { name: /Learner One/ }), "35");
    expect(screen.getByText("→ 7")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^(Save grades|Lưu điểm)$/ }));
    expect(grade).toHaveBeenCalledWith(session, "k1", "p1", [
      { learnerId: "l1", status: "graded", levels: [], points: 35, mark: null, comment: null },
    ]);
    await userEvent.click(
      screen.getByRole("button", {
        name: /(Publish to learners and families|Công bố cho học sinh)/,
      }),
    );
    expect(pub).toHaveBeenCalledWith(session, "k1", "/p1/publish", { publish: true });
  });
});

describe("term grades (K12-3c)", () => {
  const tg: ClassTermGrades = {
    classId: "k1",
    preset: "ib_myp",
    terms: [{ id: "t1", label: "First Semester", from: "2099-08-01", to: "2099-12-31" }],
    term: { id: "t1", label: "First Semester", from: "2099-08-01", to: "2099-12-31" },
    criteria: ["A", "B", "C", "D"].map((code) => ({
      code,
      name: `Crit ${code}`,
      scale: "myp_0_8" as const,
    })),
    boundaries: [
      { grade: "7", min: 28 },
      { grade: "6", min: 24 },
      { grade: "5", min: 19 },
      { grade: "1", min: 0 },
    ],
    gradeScale: "myp",
    rows: [
      {
        learnerId: "l1",
        name: "Learner One",
        state: null,
        levels: Object.fromEntries(
          ["A", "B", "C", "D"].map((c) => [
            c,
            { set: null, suggested: 6, evidence: [{ task: "Essay", due: "2099-09-10", score: 6 }] },
          ]),
        ),
        grade: { set: null, suggested: "6" },
        total: null,
        comment: null,
        setBy: null,
        setAt: null,
      },
    ],
    canSet: true,
  };
  it("fills in OGC's suggestions, shows the total /32 and its grade, finalises", async () => {
    vi.spyOn(platformApi, "classTermGrades").mockResolvedValue(tg);
    const set = vi.spyOn(platformApi, "setTermGrades").mockResolvedValue({ ok: true, saved: 1 });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <ClassGradebookTab classId="k1" />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    vi.spyOn(platformApi, "classGradebook").mockResolvedValue({
      classId: "k1",
      preset: "ib_myp",
      terms: [],
      tasks: [],
      learners: [],
      cells: [],
      criteria: [],
      lastGradedAt: null,
    });
    await userEvent.click(screen.getByRole("tab", { name: /^(Term grades|Điểm kỳ)$/ }));
    await userEvent.click(
      await screen.findByRole("button", { name: /(Fill in OGC's suggestions|Điền gợi ý)/ }),
    );
    expect(screen.getByText("24")).toBeTruthy();
    expect(screen.getAllByText("6").length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: /^(Finalise|Chốt)$/ }));
    expect(set).toHaveBeenCalledWith(session, "k1", {
      term: "t1",
      rows: [
        {
          learnerId: "l1",
          levels: ["A", "B", "C", "D"].map((code) => ({ code, score: 6 })),
          comment: null,
        },
      ],
      finalise: true,
    });
  });

  it("RC-3a: picks up to two ATL skills for the period and records each learner's level", async () => {
    vi.spyOn(platformApi, "classGradebook").mockResolvedValue({
      classId: "k1",
      preset: "ib_myp",
      terms: [],
      tasks: [],
      learners: [],
      cells: [],
      criteria: [],
      lastGradedAt: null,
    });
    vi.spyOn(platformApi, "classAtl").mockResolvedValue({
      periods: [{ id: "p1", label: "Quarter 1", termLabel: "Semester 1" }],
      periodId: "p1",
      released: false,
      skills: ["communication"],
      learners: [{ id: "l1", name: "Learner One", levels: { communication: "learner" } }],
    });
    const set = vi.spyOn(platformApi, "setClassAtl").mockResolvedValue({ ok: true, set: 2 });
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <ClassGradebookTab classId="k1" />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    await userEvent.click(screen.getByRole("tab", { name: /^ATL$/ }));
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /(Critical thinking|Tư duy phản biện)/ }),
    );
    // a third skill cannot be added
    expect(
      (screen.getByRole("checkbox", { name: /(Transfer|Vận dụng)/ }) as HTMLInputElement).disabled,
    ).toBe(true);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /Learner One · (Critical thinking|Tư duy phản biện)/ }),
      "expert",
    );
    await userEvent.click(screen.getByRole("button", { name: /(Save ATL|Lưu ATL)/ }));
    expect(set).toHaveBeenCalledWith(session, "k1", {
      periodId: "p1",
      skills: ["communication", "critical-thinking"],
      levels: [
        { learnerId: "l1", skill: "communication", level: "learner" },
        { learnerId: "l1", skill: "critical-thinking", level: "expert" },
      ],
    });
  });
});
