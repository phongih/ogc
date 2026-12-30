// K12-C1: the K-12 Classes page — programme tiles, search, my classes, grid / list, quick links.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SchoolClassRow } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { SchoolClasses } from "./SchoolClasses";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const row = (o: Partial<SchoolClassRow>): SchoolClassRow => ({
  classId: "c1",
  name: "IB MYP Sciences (Grade 9) A1",
  mbId: "13025951",
  programme: { id: "p-myp", name: "IB Middle Years", preset: "ib_myp" },
  subject: "Sciences",
  group: "Sciences",
  grade: "Grade 9",
  year: "2026-2027",
  current: true,
  teachers: [{ name: "Andrew Patterson", role: "teacher" }],
  students: 19,
  units: 4,
  tasks: 18,
  summative: 6,
  attendance: 95.5,
  mine: false,
  ...o,
});
const classes = [
  row({}),
  row({
    classId: "c2",
    name: "IB DP Biology HL (DP 1)",
    programme: { id: "p-dp", name: "IB Diploma", preset: "ib_dp" },
    subject: "Biology",
    group: "Sciences",
    grade: "DP 1",
    teachers: [
      { name: "Rebecca Waddell", role: "teacher" },
      { name: "Jo Hart", role: "co_teacher" },
    ],
    mine: true,
  }),
];

describe("SchoolClasses", () => {
  it("filters by programme, mine and search; links to the gradebook", async () => {
    vi.spyOn(platformApi, "schoolClasses").mockResolvedValue({ range: "current", classes });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <MemoryRouter>
            <SchoolClasses />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("IB MYP Sciences (Grade 9) A1")).toBeTruthy();
    expect(screen.getByText("Rebecca Waddell +1")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Sổ điểm · IB DP Biology HL (DP 1)" }).getAttribute("href"),
    ).toBe("/classes/c2?tab=gradebook");
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /^DP/ }));
    expect(screen.queryByText("IB MYP Sciences (Grade 9) A1")).toBeNull();
    await u.click(screen.getByRole("button", { name: /^Tất cả\s*\d/ }));
    await u.type(screen.getByLabelText("Tìm lớp, mã, môn hoặc giáo viên"), "patterson");
    expect(screen.queryByText("IB DP Biology HL (DP 1)")).toBeNull();
    await u.clear(screen.getByLabelText("Tìm lớp, mã, môn hoặc giáo viên"));
    await u.click(screen.getByRole("button", { name: "Lớp của tôi" }));
    expect(screen.queryByText("IB MYP Sciences (Grade 9) A1")).toBeNull();
    await u.click(screen.getByRole("button", { name: "Danh sách" }));
    expect(screen.getByText("Task (18)")).toBeTruthy();
  });
});
