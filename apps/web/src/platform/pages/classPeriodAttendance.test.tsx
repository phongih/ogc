// SP-2c: a ManageBac class's period attendance in the class page (read only).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "../../i18n";
import { ClassPeriodAttendanceView } from "./classTabs";

afterEach(cleanup);

describe("ClassPeriodAttendanceView", () => {
  it("shows the latest class-days by period and the year's summary", () => {
    render(
      <I18nProvider>
        <ClassPeriodAttendanceView
          v={{
            daysRead: 40,
            days: [{ date: "2026-12-18", labels: ["P2", "P3"] }],
            learners: [
              { id: "l1", name: "Học sinh A" },
              { id: "l2", name: "Học sinh B" },
            ],
            cells: [
              { learnerId: "l1", date: "2026-12-18", label: "P2", mark: "present" },
              { learnerId: "l1", date: "2026-12-18", label: "P3", mark: "absent" },
              { learnerId: "l2", date: "2026-12-18", label: "P3", mark: "excused" },
            ],
            summary: [
              {
                learnerId: "l1",
                recorded: 30,
                present: 27,
                late: 1,
                absent: 2,
                excused: 0,
                rate: 93.3,
              },
            ],
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByText("Điểm danh theo tiết · ManageBac")).toBeTruthy();
    expect(screen.getByText("P3")).toBeTruthy();
    expect(screen.getAllByText("93.3%").length).toBe(2);
    expect(screen.getByText(/40 lớp-ngày/)).toBeTruthy();
  });
});
