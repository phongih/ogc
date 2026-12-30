// IB-3: projects by milestones — the roster's tiles and deadlines, a student's project.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROJECT_STEPS, type ProjectRoster, type ProjectWorksheet } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ProjectRosterView, ProjectView } from "./ibProjects";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});
const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>{ui}</I18nProvider>
    </QueryClientProvider>,
  );

const roster: ProjectRoster = {
  kind: "pp",
  yearId: "y",
  year: "2026-2027",
  canReview: true,
  canSetDeadlines: true,
  deadlines: { goal: "2026-10-01" },
  rows: [
    {
      learnerId: "l1",
      name: "Học sinh A",
      grade: "MYP 5",
      supervisor: "Cô Lan",
      title: "Vườn rau",
      group: null,
      status: "in_progress",
      done: 0,
      total: 7,
      next: { label: "Learning goal and product goal", dueOn: "2026-10-01" },
      overdue: 1,
      grades: {},
      meetings: 2,
      lastActivity: null,
    },
    {
      learnerId: "l2",
      name: "Học sinh B",
      grade: "MYP 5",
      supervisor: null,
      title: null,
      group: null,
      status: "not_started",
      done: 0,
      total: 7,
      next: { label: "Learning goal and product goal", dueOn: null },
      overdue: 0,
      grades: {},
      meetings: 0,
      lastActivity: null,
    },
  ],
};
const sheet = (viewer: ProjectWorksheet["viewer"]): ProjectWorksheet => ({
  kind: "pp",
  learner: { id: "l1", name: "Học sinh A" },
  yearId: "y",
  year: "2026-2027",
  viewer,
  canReview: viewer === "school",
  canWrite: viewer !== "guardian",
  supervisor: "Cô Lan",
  title: "Vườn rau",
  question: null,
  subject: null,
  group: null,
  status: "in_progress",
  grades: {},
  steps: PROJECT_STEPS.pp.map((s) => ({ ...s, dueOn: null, doneAt: null, doneBy: null })),
  entries: [],
  portfolio: [{ id: "00000000-0000-4000-8000-000000000001", title: "Ảnh vườn rau" }],
});

describe("IB projects", () => {
  it("the roster filters overdue; the coordinator saves deadlines", async () => {
    vi.spyOn(platformApi, "projectRoster").mockResolvedValue(roster);
    const save = vi.spyOn(platformApi, "projectDeadlines").mockResolvedValue({ ok: true });
    wrap(<ProjectRosterView kind="pp" />);
    expect(await screen.findByText("Học sinh A")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /Chưa bắt đầu/ }));
    expect(screen.queryByText("Học sinh A")).toBeNull();
    expect(screen.getByText("Học sinh B")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: /Chưa bắt đầu/ }));
    await u.click(screen.getByRole("button", { name: "Hạn nộp" }));
    await u.click(screen.getByRole("button", { name: "Lưu hạn nộp" }));
    expect(save).toHaveBeenCalledWith(expect.anything(), "pp", {
      yearId: "y",
      deadlines: expect.objectContaining({ goal: "2026-10-01", criteria: null }),
    });
  });

  it("the student ticks their milestone, not the supervisor's, and attaches portfolio evidence", async () => {
    const act = vi.spyOn(platformApi, "projectAct").mockResolvedValue({ ok: true });
    wrap(<ProjectView w={sheet("learner")} />);
    const u = userEvent.setup();
    await u.click(screen.getByLabelText("Mục tiêu học tập và mục tiêu sản phẩm"));
    expect(act).toHaveBeenCalledWith(expect.anything(), "pp", "l1", {
      action: "step",
      code: "goal",
    });
    expect(
      (screen.getByLabelText("GV hướng dẫn đã xem kế hoạch") as HTMLInputElement).disabled,
    ).toBe(true);
    await u.selectOptions(screen.getByLabelText("Loại"), "evidence");
    await u.type(screen.getByPlaceholderText("Minh chứng"), "Ảnh tuần 1");
    await u.selectOptions(screen.getByLabelText("Từ Portfolio"), "Ảnh vườn rau");
    await u.click(screen.getByRole("button", { name: "Thêm" }));
    expect(act).toHaveBeenLastCalledWith(expect.anything(), "pp", "l1", {
      action: "entry",
      kind: "evidence",
      body: "Ảnh tuần 1",
      portfolioItemId: "00000000-0000-4000-8000-000000000001",
    });
  });

  it("the family reads only", async () => {
    wrap(<ProjectView w={sheet("guardian")} />);
    expect(screen.getByText("Vườn rau")).toBeTruthy();
    expect(
      (screen.getByLabelText("Mục tiêu học tập và mục tiêu sản phẩm") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Thêm" })).toBeNull();
  });
});
