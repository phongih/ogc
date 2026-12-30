// WF-2b: next year's plan — scenario list, gaps by subject group, edits saved as one scenario.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { K12PlanView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { WorkforcePlan } from "./K12WorkforcePlan";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const G6 = "11111111-1111-4111-8111-111111111111";
const S1 = "22222222-2222-4222-8222-222222222222";
const plan: K12PlanView = {
  scenario: {
    id: "sc1",
    name: "Kế hoạch 2027-2028",
    note: null,
    retention: 95,
    intake: {},
    lines: [],
    staff: [],
    hires: [],
    chosen: true,
    updatedBy: "Quản trị",
    updatedAt: "2026-12-31T01:00:00Z",
  },
  standard: 32,
  grades: [
    {
      programme: "MYP",
      gradeId: G6,
      label: "Grade 6",
      number: 6,
      now: 40,
      next: 44,
      intake: 0,
      estimated: false,
      entry: false,
      last: false,
    },
  ],
  areas: [
    {
      key: "MYP · Sciences",
      programme: "MYP",
      group: "Sciences",
      demandNow: 20,
      demand: 24,
      supply: 16,
      hired: 0,
      gap: 8,
      fte: 0.3,
      lines: [
        {
          gradeId: G6,
          grade: "Grade 6",
          subjectId: S1,
          subject: "Sciences",
          classesNow: 2,
          periodsNow: 4,
          suggested: 2,
          classes: 2,
          periods: 4,
          set: false,
        },
      ],
      teachers: [{ teacherId: "t1", name: "Giáo viên A", periods: 8, leaving: false }],
    },
  ],
  teachers: [
    {
      teacherId: "t1",
      name: "Giáo viên A",
      fte: 1,
      periods: 28,
      areas: ["MYP · Sciences"],
      leaving: false,
      nextFte: null,
    },
  ],
  totals: {
    studentsNow: 40,
    students: 44,
    demandNow: 20,
    demand: 24,
    supply: 16,
    hired: 0,
    gap: 8,
    fte: 0.3,
    fteNow: 0.1,
    leaving: 0,
    hireFte: 0,
    short: 0,
  },
};

describe("WorkforcePlan", () => {
  it("changes classes, a leaver and a hire, then saves the scenario", async () => {
    vi.spyOn(platformApi, "k12Scenarios").mockResolvedValue({
      scenarios: [
        {
          id: "sc1",
          name: "Kế hoạch 2027-2028",
          chosen: true,
          updatedBy: "Quản trị",
          updatedAt: "2026-12-31T01:00:00Z",
          fte: 0.3,
        },
      ],
      total: 1,
    });
    vi.spyOn(platformApi, "k12Scenario").mockResolvedValue(plan);
    const save = vi.spyOn(platformApi, "k12ScenarioSave").mockResolvedValue({ ok: true });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <WorkforcePlan />
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Học sinh theo khối")).toBeTruthy();
    expect(screen.getByText("thiếu 0.3 FTE")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /Sciences/ }));
    const cls = screen.getByRole("spinbutton", { name: /Số lớp năm sau của Sciences/ });
    await u.clear(cls);
    await u.type(cls, "3");
    await u.click(screen.getByRole("checkbox", { name: "Nghỉ" }));
    await u.type(screen.getByRole("textbox", { name: /Vị trí/ }), "GV Hoá");
    await u.click(screen.getByRole("button", { name: /Thêm vị trí tuyển/ }));
    expect(screen.getByText(/Có thay đổi chưa lưu/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Lưu và tính lại" }));
    expect(save).toHaveBeenCalledWith(
      expect.anything(),
      "sc1",
      expect.objectContaining({
        lines: [{ gradeId: G6, subjectId: S1, classes: 3, periods: 4 }],
        staff: [{ teacherId: "t1", leaving: true, fte: null }],
        hires: [expect.objectContaining({ area: "MYP · Sciences", label: "GV Hoá", fte: 1 })],
      }),
    );
  });
});
