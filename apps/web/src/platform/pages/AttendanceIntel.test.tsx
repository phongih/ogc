// AI-1: Attendance Intelligence — headline numbers, the follow-up centre, students needing
// attention with the next step, filters and the rules.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ATTENDANCE_RULES, type AttendanceIntel } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { AttendanceIntelView } from "./AttendanceIntel";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Admin",
  role: "staff" as const,
  orgAdmin: true,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const student = (id: string, name: string, level: "intervention" | "monitor" | "normal") => ({
  learnerId: id,
  name,
  programme: "IB MYP",
  grade: "MYP 1",
  homeroom: "6A",
  rate: level === "normal" ? 98 : 72.2,
  recorded: 18,
  present: 10,
  late: 3,
  lateWindow: 3,
  unexcused: 2,
  excused: 3,
  periodsAbsent: 2,
  periodsExcused: 4,
  level,
  warnings:
    level === "intervention"
      ? [
          { code: "TARDY_STAGE3" as const, value: 3, threshold: 3 },
          { code: "FREQUENT_ABSENCE" as const, value: 5, threshold: 5 },
        ]
      : [],
});
const v: AttendanceIntel = {
  asOf: "2026-12-29",
  lastMark: "2026-12-29T01:00:00Z",
  programmes: [
    {
      id: "p1",
      name: "IB MYP",
      term: "Semester 1",
      students: 2,
      rate: 85.1,
      intervention: 1,
      monitor: 0,
      dayOf: 85,
      schoolDays: 179,
      notTaken: 2,
      partlyTaken: 1,
    },
  ],
  grades: [
    {
      id: "g1",
      label: "MYP 1",
      programmeId: "p1",
      students: 2,
      rate: 85.1,
      intervention: 1,
      monitor: 0,
    },
  ],
  totals: {
    students: 2,
    rate: 85.1,
    recorded: 36,
    present: 25,
    late: 4,
    unexcused: 2,
    excused: 5,
    intervention: 1,
    monitor: 0,
    periodsAbsent: 2,
    periodsExcused: 4,
  },
  months: [
    {
      programmeId: "p1",
      month: "2026-11",
      rate: 90,
      recorded: 10,
      unexcused: 0,
      excused: 1,
      late: 0,
    },
    {
      programmeId: "p1",
      month: "2026-12",
      rate: 80,
      recorded: 26,
      unexcused: 2,
      excused: 4,
      late: 4,
    },
  ],
  centre: [
    { code: "TARDY_STAGE3", students: 1 },
    { code: "UNEXCUSED_ABSENCE", students: 0 },
    { code: "TARDY_STAGE2", students: 0 },
    { code: "FREQUENT_ABSENCE", students: 1 },
    { code: "LOW_ATTENDANCE", students: 0 },
  ],
  students: [student("l1", "Học sinh A", "intervention"), student("l2", "Học sinh B", "normal")],
  rules: { ...DEFAULT_ATTENDANCE_RULES, canEdit: true, updatedBy: null, updatedAt: null },
};

describe("AttendanceIntelView", () => {
  it("shows the overview, the students needing attention and saves the rules", async () => {
    const get = vi.spyOn(platformApi, "attendanceIntel").mockResolvedValue(v);
    const save = vi.spyOn(platformApi, "saveAttendanceRules").mockResolvedValue({ ok: true });
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <AttendanceIntelView />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(await screen.findByText("Tổng quan chuyên cần")).toBeTruthy();
    expect(screen.getAllByText("85.1%").length).toBeGreaterThan(0);
    expect(screen.getByText(/2 ngày chưa điểm danh, 1 ngày điểm danh một phần/)).toBeTruthy();
    // the attention list shows only who needs someone, with the next step
    expect(screen.getByRole("link", { name: "Học sinh A" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Học sinh B" })).toBeNull();
    expect(screen.getByText(/Họp phụ huynh với Hiệu trưởng \/ Phó Hiệu trưởng \+1/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Tất cả 2" }));
    expect(screen.getByRole("link", { name: "Học sinh B" })).toBeTruthy();
    // a year group focuses the page
    await userEvent.click(screen.getByRole("button", { name: /MYP 1/ }));
    expect(get).toHaveBeenCalledWith(session, { programme: "", grade: "g1", asOf: "" });
    // the rules
    await userEvent.click(screen.getByText("Cách tính các con số, và quy định của trường"));
    const stage3 = screen.getByLabelText(/Số ngày muộn → họp phụ huynh/);
    await userEvent.clear(stage3);
    await userEvent.type(stage3, "4");
    await userEvent.click(screen.getByRole("button", { name: "Lưu quy định" }));
    expect(save).toHaveBeenCalledWith(session, { ...DEFAULT_ATTENDANCE_RULES, tardyStage3: 4 });
  });
});
