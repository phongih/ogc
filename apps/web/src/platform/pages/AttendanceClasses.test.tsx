// SP-2d: the Classes tab of a K-12 school's Attendance — ManageBac's period attendance per class,
// OGC's session page one click away.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassesPeriodAttendance } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { AttendanceClassesView } from "./AttendanceClasses";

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

const row = (id: string, subject: string, rate: number) => ({
  classId: id,
  name: `${subject} 9A`,
  subject,
  programme: "IB MYP",
  grade: "MYP 4",
  teacher: "Thầy Bình",
  recorded: 100,
  present: rate,
  late: 0,
  absent: 100 - rate,
  excused: 0,
  rate,
  lastDate: "2026-12-18",
});
const v: ClassesPeriodAttendance = {
  from: "2026-11-30",
  to: "2026-12-29",
  daysRead: 1200,
  totals: { recorded: 200, present: 180, late: 0, absent: 20, excused: 0, rate: 90, classes: 2 },
  classes: [row("c1", "Sciences", 98), row("c2", "Mathematics", 82)],
};

const mount = () =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <AttendanceClassesView sessions={<p>OGC sessions page</p>} />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("AttendanceClassesView", () => {
  it("lists classes by period attendance, lowest first, and opens OGC's sessions on demand", async () => {
    const get = vi.spyOn(platformApi, "classesPeriodAttendance").mockResolvedValue(v);
    mount();
    const links = await screen.findAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Mathematics", "Sciences"]);
    expect(links[0]!.getAttribute("href")).toBe("/classes/c2?tab=attendance");
    await userEvent.click(screen.getByRole("button", { name: "Năm học" }));
    expect(get).toHaveBeenLastCalledWith(session, "year");
    await userEvent.click(screen.getByRole("button", { name: "Buổi học điểm danh trong OGC" }));
    expect(screen.getByText("OGC sessions page")).toBeTruthy();
  });

  it("keeps OGC's session page when nothing was read from ManageBac", async () => {
    vi.spyOn(platformApi, "classesPeriodAttendance").mockResolvedValue({
      ...v,
      daysRead: 0,
      classes: [],
    });
    mount();
    expect(await screen.findByText("OGC sessions page")).toBeTruthy();
  });
});
