// IB-2: Community Engagement — the roster's tiles and views, a worksheet reviewed and written.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreRoster, CoreWorksheet } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { CoreRosterView, CoreWorksheetView } from "./ibCore";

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

const roster: CoreRoster = {
  kind: "ce",
  yearId: "y",
  year: "2026-2027",
  programmeId: "p",
  canReview: true,
  rows: [
    {
      learnerId: "l1",
      name: "Học sinh A",
      grade: "MYP 3",
      advisor: "Cô Lan",
      indicator: "on_track",
      completed: false,
      outcomes: 3,
      experiences: 2,
      toReview: 1,
      plannedHours: 10,
      hours: 4,
      reflections: 2,
      evidence: 1,
      meetings: 1,
      strands: {},
      lastActivity: "2026-12-20T03:00:00Z",
    },
    {
      learnerId: "l2",
      name: "Học sinh B",
      grade: "MYP 3",
      advisor: null,
      indicator: null,
      completed: false,
      outcomes: 0,
      experiences: 0,
      toReview: 0,
      plannedHours: 0,
      hours: 0,
      reflections: 0,
      evidence: 0,
      meetings: 0,
      strands: {},
      lastActivity: null,
    },
  ],
};
const sheet = (viewer: CoreWorksheet["viewer"]): CoreWorksheet => ({
  kind: "ce",
  learner: { id: "l1", name: "Học sinh A" },
  yearId: "y",
  year: "2026-2027",
  viewer,
  canReview: viewer === "school",
  canWrite: viewer !== "guardian",
  advisor: "Cô Lan",
  experiences: [
    {
      id: "x1",
      title: "Dọn rác bãi biển",
      description: null,
      plannedHours: 6,
      hours: 2,
      startsOn: null,
      endsOn: null,
      outcomes: ["LO2"],
      strands: [],
      state: "proposed",
      reviewNote: null,
      reviewedBy: null,
      reviewedAt: null,
      byLearner: true,
      canEdit: true,
      entries: [],
    },
  ],
  progress: { outcomes: [], indicator: null, completed: false },
  terms: [],
});

describe("IB core", () => {
  it("the roster filters by indicator; the reviewer approves all", async () => {
    vi.spyOn(platformApi, "coreRoster").mockResolvedValue(roster);
    const all = vi
      .spyOn(platformApi, "coreApproveAll")
      .mockResolvedValue({ ok: true, approved: 1, skipped: 0 });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    wrap(<CoreRosterView kind="ce" />);
    expect(await screen.findByText("Học sinh A")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /Chưa xác định/ }));
    expect(screen.queryByText("Học sinh A")).toBeNull();
    await u.click(screen.getByRole("button", { name: /Chưa xác định/ }));
    await u.click(screen.getByRole("button", { name: "Duyệt tất cả" }));
    expect(all).toHaveBeenCalledWith(expect.anything(), "ce", ["l1"]);
  });

  it("the advisor approves and ticks an outcome; the student writes a reflection", async () => {
    vi.spyOn(platformApi, "coreWorksheet").mockResolvedValue(sheet("school"));
    const act = vi.spyOn(platformApi, "coreAct").mockResolvedValue({ ok: true });
    const prog = vi.spyOn(platformApi, "coreProgress").mockResolvedValue({ ok: true });
    wrap(<CoreWorksheetView kind="ce" learnerId="l1" />);
    expect(await screen.findByText("Dọn rác bãi biển")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Duyệt" }));
    expect(act).toHaveBeenCalledWith(expect.anything(), "x1", { action: "approve" });
    await u.click(screen.getByLabelText(/LO2/));
    await u.click(screen.getByRole("button", { name: "Lưu tiến độ" }));
    expect(prog).toHaveBeenCalledWith(expect.anything(), "ce", "l1", {
      outcomes: ["LO2"],
      indicator: null,
      completed: false,
    });
    cleanup();
    vi.spyOn(platformApi, "coreWorksheet").mockResolvedValue(sheet("learner"));
    const entry = vi.spyOn(platformApi, "coreEntry").mockResolvedValue({ ok: true, id: "e1" });
    wrap(<CoreWorksheetView kind="ce" learnerId="l1" />);
    expect(await screen.findByText("Dọn rác bãi biển")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Duyệt" })).toBeNull();
    await u.type(screen.getByPlaceholderText("Suy ngẫm"), "Em học được cách làm việc nhóm");
    await u.click(screen.getByRole("button", { name: "Thêm" }));
    expect(entry).toHaveBeenCalledWith(expect.anything(), "x1", {
      kind: "reflection",
      body: "Em học được cách làm việc nhóm",
    });
  });
});
