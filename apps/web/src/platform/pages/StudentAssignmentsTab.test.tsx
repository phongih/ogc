// SP-3: Student Profile › Assignments — tiles, the class bars, the task filters.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudentAssignments } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { StudentAssignmentsTab } from "./StudentAssignmentsTab";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const data: StudentAssignments = {
  today: "2026-12-30",
  tiles: {
    toDo: 1,
    dueThisWeek: 0,
    handedIn: 1,
    graded: 1,
    average: { value: 5.5, scale: "level" },
    pastDue: 1,
    noHandin: 1,
  },
  classes: [
    {
      classId: "c1",
      subject: "Sciences",
      name: "MYP4 Sciences",
      tasks: 3,
      graded: 1,
      handedIn: 1,
      pastDue: 1,
      noHandin: 0,
      toDo: 0,
      criteria: [{ code: "A", mean: 5.5 }],
      average: { value: 5.5, scale: "level" },
    },
    {
      classId: "c2",
      subject: "Design",
      name: "MYP4 Design",
      tasks: 2,
      graded: 0,
      handedIn: 0,
      pastDue: 0,
      noHandin: 1,
      toDo: 1,
      criteria: [],
      average: null,
    },
  ],
  tasks: [
    {
      id: "t1",
      classId: "c1",
      subject: "Sciences",
      title: "Lab report",
      kind: "summative",
      dueAt: "2026-12-16",
      state: "graded",
      levels: [
        { code: "A", score: 6 },
        { code: "B", score: 5 },
      ],
      mark: null,
      points: null,
      maxPoints: null,
    },
    {
      id: "t2",
      classId: "c1",
      subject: "Sciences",
      title: "Wave reflection",
      kind: "formative",
      dueAt: "2026-12-15",
      state: "handed_in",
      levels: [],
      mark: null,
      points: null,
      maxPoints: null,
    },
    {
      id: "t3",
      classId: "c1",
      subject: "Sciences",
      title: "Unit quiz",
      kind: "formative",
      dueAt: "2026-12-10",
      state: "past_due",
      levels: [],
      mark: null,
      points: null,
      maxPoints: null,
    },
    {
      id: "t4",
      classId: "c2",
      subject: "Design",
      title: "Sketchbook",
      kind: "formative",
      dueAt: "2026-12-03",
      state: "no_handin",
      levels: [],
      mark: null,
      points: null,
      maxPoints: null,
    },
    {
      id: "t5",
      classId: "c2",
      subject: "Design",
      title: "Final product",
      kind: "summative",
      dueAt: "2027-01-20",
      state: "to_do",
      levels: [],
      mark: null,
      points: null,
      maxPoints: null,
    },
  ],
};

const view = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <StudentAssignmentsTab learnerId="l1" side="school" />
      </I18nProvider>
    </QueryClientProvider>,
  );

describe("StudentAssignmentsTab", () => {
  it("shows the tiles, the classes and filters the tasks", async () => {
    vi.spyOn(platformApi, "studentAssignments").mockResolvedValue(data);
    view();
    expect(await screen.findByText("Lab report")).toBeTruthy();
    expect(screen.getByText("A 6 · B 5")).toBeTruthy();
    expect(screen.getAllByText("5.5 / 8").length).toBeGreaterThan(0);
    expect(screen.getByText("+1 bài không nộp trực tuyến")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Quá hạn" }));
    expect(screen.getByText("Unit quiz")).toBeTruthy();
    expect(screen.queryByText("Lab report")).toBeNull();
    await u.click(screen.getByRole("button", { name: "Tất cả" }));
    await u.click(screen.getByRole("button", { name: /Design/ }));
    expect(screen.getByText("Sketchbook")).toBeTruthy();
    expect(screen.queryByText("Wave reflection")).toBeNull();
  });
});
