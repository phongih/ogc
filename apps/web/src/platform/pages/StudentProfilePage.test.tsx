// SP-1: the student profile — the school side edits OGC's notes and reveals a phone; the family
// side sees no notes.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudentProfile } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { StudentProfilePage } from "./StudentProfilePage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Cô Lan",
  role: "teacher" as "teacher" | "guardian",
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
vi.mock("../children", () => ({ useChildren: () => ({ kids: [], active: "", loaded: true }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const profile = (over: Partial<StudentProfile> = {}): StudentProfile => ({
  side: "school",
  learner: {
    id: "l1",
    name: "Học sinh A",
    nickname: null,
    studentNo: "S001",
    birthday: "2013-06-28",
    gender: null,
    status: "active",
    joinedOn: null,
    photo: false,
  },
  enrolments: [{ programme: "IB MYP", grade: "MYP 3", year: "2026-2027", current: true }],
  homeroom: { name: "8A", teacher: "Cô Lan" },
  advisers: [],
  kpis: {
    attendance: { rate: 90.4, recorded: 83, absent: 0, excused: 8, late: 1 },
    tasks: { due: 12, graded: 9 },
    behaviour: { positive: 3, concern: 1, year: 8, last30: 4 },
    achievements: 0,
  },
  guardians: [{ id: "g1", name: "Phụ huynh A", phoneMasked: "•••• 670", canReveal: true }],
  classes: [
    {
      classId: "c1",
      name: "MYP3 Sciences",
      subject: "Sciences",
      programme: "IB MYP",
      grade: "MYP 3",
      teachers: ["Thầy Bình"],
    },
  ],
  ogc: { notes: null, support: null, updatedBy: null, updatedAt: null },
  canEdit: true,
  ...over,
});
const mount = () =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={["/students/l1"]}>
          <Routes>
            <Route path="/students/:id" element={<StudentProfilePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("StudentProfilePage", () => {
  it("shows the header numbers, edits the school's notes and reveals a parent's phone", async () => {
    vi.spyOn(platformApi, "studentProfile").mockResolvedValue(profile());
    const save = vi.spyOn(platformApi, "saveStudentProfile").mockResolvedValue({ ok: true });
    const reveal = vi
      .spyOn(platformApi, "revealPhone")
      .mockResolvedValue({ ok: true, phone: "0901234670" });
    mount();
    expect(await screen.findByRole("heading", { name: /Học sinh A/ })).toBeTruthy();
    expect(screen.getByText("90.4%")).toBeTruthy();
    expect(screen.getByText("9 / 12")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Sửa" }));
    await userEvent.type(screen.getByLabelText("Tên gọi khác"), "Jen");
    await userEvent.click(screen.getByRole("button", { name: "Lưu" }));
    expect(save).toHaveBeenCalledWith(session, "l1", { nickname: "Jen", notes: "", support: "" });
    await userEvent.click(screen.getByRole("tab", { name: /Phụ huynh/ }));
    expect(screen.getByText("•••• 670")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Xem số" }));
    expect(reveal).toHaveBeenCalledWith(session, "g1");
    expect(await screen.findByText("0901234670")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: /Lớp học/ }));
    expect(screen.getByRole("link", { name: "Mở lớp" })).toBeTruthy();
  });

  it("shows the family no school notes and no class links", async () => {
    session.role = "guardian";
    vi.spyOn(platformApi, "studentProfile").mockResolvedValue(
      profile({ side: "family", ogc: null, canEdit: false }),
    );
    mount();
    await screen.findByRole("heading", { name: /Học sinh A/ });
    expect(screen.queryByText("Ghi chú của nhà trường")).toBeNull();
    expect(screen.queryByRole("link", { name: "← Học sinh" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: /Lớp học/ }));
    expect(screen.queryByRole("link", { name: "Mở lớp" })).toBeNull();
    session.role = "teacher";
  });

  it("shows the attendance tab: the numbers, the periods affected and the school's follow-up", async () => {
    vi.spyOn(platformApi, "studentProfile").mockResolvedValue(profile());
    vi.spyOn(platformApi, "studentAttendance").mockResolvedValue({
      from: "2026-08-20",
      to: "2026-12-29",
      days: { recorded: 83, present: 74, late: 1, unexcused: 0, excused: 8, rate: 90.4 },
      periods: { recorded: 200, late: 0, absent: 4, excused: 15 },
      months: [{ month: "2026-12", recorded: 20, present: 18, late: 0, unexcused: 0, excused: 2 }],
      byClass: [
        { classId: "c1", subject: "Sciences", recorded: 28, absent: 2, excused: 4, late: 0 },
      ],
      history: [
        {
          date: "2026-12-04",
          homeroom: { mark: "excused", note: "Gia đình báo 9:00" },
          periods: [{ label: "P1", subject: "Sciences", mark: "absent" }],
        },
      ],
      followUp: {
        level: "monitor",
        lateWindow: 1,
        warnings: [{ code: "FREQUENT_ABSENCE", value: 8, threshold: 5 }],
      },
    });
    mount();
    await screen.findByRole("heading", { name: /Học sinh A/ });
    await userEvent.click(screen.getByRole("tab", { name: "Chuyên cần" }));
    expect(await screen.findByText("Lịch sử chuyên cần")).toBeTruthy();
    expect(screen.getByText("Gia đình báo 9:00")).toBeTruthy();
    expect(screen.getByText(/P1 Sciences/)).toBeTruthy();
    expect(screen.getByText("GVCN theo dõi")).toBeTruthy();
    expect(screen.getByText("19")).toBeTruthy();
  });
});
