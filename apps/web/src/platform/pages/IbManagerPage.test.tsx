// IB-1: IB Manager — coverage, a dropdown per student, "everyone shown", CSV preview.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IbManagerView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { IbManagerPage } from "./IbManagerPage";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const view: IbManagerView = {
  programmes: [
    { id: "p-dp", name: "IB DP", preset: "ib_dp", yearId: "y-dp", year: "2026-2027" },
    { id: "p-myp", name: "IB MYP", preset: "ib_myp", yearId: "y-myp", year: "2026-2027" },
  ],
  programmeId: "p-dp",
  yearId: "y-dp",
  grades: [{ id: "g1", label: "DP 1" }],
  roles: ["homeroom", "cas", "ee", "tok"],
  students: [
    {
      learnerId: "l1",
      name: "Học sinh A",
      studentNo: "S001",
      gradeId: "g1",
      grade: "DP 1",
      homeroom: "DP1-A",
      roles: ["homeroom", "cas", "ee", "tok"],
      advisors: { cas: { teacherId: "t1", name: "Norma O", source: "managebac" } },
    },
    {
      learnerId: "l2",
      name: "Học sinh B",
      studentNo: "S002",
      gradeId: "g1",
      grade: "DP 1",
      homeroom: "DP1-A",
      roles: ["homeroom", "cas", "ee", "tok"],
      advisors: {},
    },
  ],
  teachers: [
    { id: "t1", name: "Norma O" },
    { id: "t2", name: "Gerard B" },
  ],
  coverage: [
    { role: "homeroom", students: 2, assigned: 0 },
    { role: "cas", students: 2, assigned: 1 },
    { role: "ee", students: 2, assigned: 0 },
    { role: "tok", students: 2, assigned: 0 },
  ],
  load: [{ teacherId: "t1", name: "Norma O", role: "cas", students: 1 }],
  canEdit: true,
};

describe("IbManagerPage", () => {
  it("assigns one student, everyone shown, and previews a CSV", async () => {
    vi.spyOn(platformApi, "ibManager").mockResolvedValue(view);
    const assign = vi
      .spyOn(platformApi, "ibAssign")
      .mockResolvedValue({ ok: true, changed: 1, skipped: [] });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <IbManagerPage />
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("1 / 2")).toBeTruthy();
    expect(screen.getByText("MB")).toBeTruthy();
    const u = userEvent.setup();
    await u.selectOptions(screen.getByLabelText("EE · Học sinh B"), "t2");
    expect(assign).toHaveBeenLastCalledWith(expect.anything(), {
      yearId: "y-dp",
      role: "ee",
      teacherId: "t2",
      learnerIds: ["l2"],
    });
    await u.selectOptions(screen.getByLabelText("Cùng TOK cho mọi học sinh đang hiện"), "t1");
    await u.click(screen.getByRole("button", { name: "Áp dụng TOK cho mọi học sinh đang hiện" }));
    expect(assign).toHaveBeenLastCalledWith(expect.anything(), {
      yearId: "y-dp",
      role: "tok",
      teacherId: "t1",
      learnerIds: ["l1", "l2"],
    });
    await u.click(screen.getByRole("tab", { name: "Nhập CSV" }));
    await u.click(screen.getByLabelText("CSV"));
    await u.paste("Student No,Student,Grade,Role,Advisor\nS002,,DP 1,CAS,Gerard B\nS009,,,CAS,X");
    expect(screen.getByText("1 thay đổi · 1 dòng có lỗi")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Lưu 1 thay đổi" }));
    expect(assign).toHaveBeenLastCalledWith(expect.anything(), {
      yearId: "y-dp",
      role: "cas",
      teacherId: "t2",
      learnerIds: ["l2"],
    });
  });
});

describe("IbManagerPage on a phone", () => {
  it("shows one card per student with a labelled dropdown per role", async () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      vi.spyOn(platformApi, "ibManager").mockResolvedValue(view);
      const assign = vi
        .spyOn(platformApi, "ibAssign")
        .mockResolvedValue({ ok: true, changed: 2, skipped: [] });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider>
            <IbManagerPage />
          </I18nProvider>
        </QueryClientProvider>,
      );
      expect(await screen.findByText("Học sinh B")).toBeTruthy();
      expect(screen.queryByRole("table")).toBeNull();
      const u = userEvent.setup();
      await u.selectOptions(screen.getByLabelText("EE · Học sinh B"), "t2");
      expect(assign).toHaveBeenLastCalledWith(expect.anything(), {
        yearId: "y-dp",
        role: "ee",
        teacherId: "t2",
        learnerIds: ["l2"],
      });
      await u.click(screen.getByText("Cùng một cố vấn cho mọi học sinh đang hiện"));
      await u.selectOptions(screen.getByLabelText("Vai trò"), "tok");
      await u.selectOptions(screen.getByLabelText("Cố vấn"), "t1");
      await u.click(screen.getByRole("button", { name: /Áp dụng cho mọi học sinh/ }));
      expect(assign).toHaveBeenLastCalledWith(expect.anything(), {
        yearId: "y-dp",
        role: "tok",
        teacherId: "t1",
        learnerIds: ["l1", "l2"],
      });
    } finally {
      window.matchMedia = mm;
    }
  });
});
