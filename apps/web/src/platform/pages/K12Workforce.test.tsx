// WF-1: K-12 teacher load — tiles, filters, the panel with the decision and the classes; FTE saved.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { K12TeacherLoad, K12WorkforceView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { K12WorkforcePage } from "./K12Workforce";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const teacher = (o: Partial<K12TeacherLoad>): K12TeacherLoad => ({
  teacherId: "t1",
  name: "Alex Videau",
  fte: 1,
  standard: 32,
  minimum: 25,
  shortage: 20,
  periods: 32,
  periodsYear: 1120,
  pct: 100,
  band: "meet",
  programmes: ["DP"],
  homeroom: null,
  duties: [],
  students: 76,
  classes: [
    {
      classId: "c1",
      name: "IB DP Mathematics AA SL (DP 1)",
      programme: "DP",
      role: "teacher",
      periods: 6,
      periodsYear: 210,
      students: 14,
    },
  ],
  ...o,
});
const view: K12WorkforceView = {
  settings: { standard: 32, minimum: 25, shortage: 20, weeks: null },
  canManage: true,
  totalPeriods: 70,
  totalStandard: 64,
  utilizationPct: 109.4,
  bands: { over: 1, meet: 1, under: 0, shortage: 0, none: 1 },
  unscheduled: 3,
  teachers: [
    teacher({
      teacherId: "t2",
      name: "Aharon Ashkenazi",
      periods: 38,
      pct: 119,
      band: "over",
      programmes: ["MYP", "DP"],
      homeroom: "Grade 9",
    }),
    teacher({}),
    teacher({
      teacherId: "t3",
      name: "Advisor Account",
      periods: 0,
      pct: null,
      band: "none",
      programmes: [],
      classes: [],
    }),
  ],
};

describe("K12WorkforcePage", () => {
  it("lists teaching teachers, shows the decision and saves an FTE", async () => {
    vi.spyOn(platformApi, "k12Workforce").mockResolvedValue(view);
    const save = vi.spyOn(platformApi, "k12WorkforceTeacher").mockResolvedValue({ ok: true });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <MemoryRouter>
            <K12WorkforcePage />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect((await screen.findAllByText("Aharon Ashkenazi")).length).toBeGreaterThan(0);
    // non-teaching left out by default
    expect(screen.queryByText("Advisor Account")).toBeNull();
    expect(screen.getByText("Giảm tải")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /Alex Videau/ }));
    expect(screen.getByText("Giữ phân công hiện tại")).toBeTruthy();
    expect(screen.getByText("IB DP Mathematics AA SL (DP 1)")).toBeTruthy();
    await u.clear(screen.getByRole("spinbutton"));
    await u.type(screen.getByRole("spinbutton"), "0.5");
    await u.click(screen.getByRole("button", { name: "Lưu FTE" }));
    expect(save).toHaveBeenCalledWith(expect.anything(), "t1", { fte: 0.5 });
    await u.click(screen.getByRole("button", { name: /Dạy nhiều chương trình/ }));
    expect(screen.queryByRole("button", { name: /Alex Videau/ })).toBeNull();
  });
});
