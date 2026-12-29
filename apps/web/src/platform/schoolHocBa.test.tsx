// HB-2: the học bạ tab — what is missing per learner; the principal releases the complete ones;
// the card reads as the official document.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HocBa, HocBaView } from "@ogc/contracts";
import { I18nProvider } from "../i18n";
import { platformApi } from "./client";
import { HocBaTab } from "./schoolHocBa";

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
vi.mock("./App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const card = (over: Partial<HocBa>): HocBa => ({
  learnerId: "l1",
  name: "Học sinh A",
  studentCode: "S001",
  dateOfBirth: "2014-05-02",
  school: "",
  programme: "THCS",
  year: "2026-2027",
  grade: "Lớp 6",
  homeroom: "6A1",
  homeroomTeacher: "Cô Lan",
  subjects: [
    {
      subjectId: "s1",
      name: "Toán",
      assess: "score",
      teacher: "Thầy Bình",
      hk1: { assess: "score", avg: 8.6 },
      hk2: { assess: "score", avg: 9 },
      year: { assess: "score", avg: 8.9 },
      comment: "Tốt",
    },
    {
      subjectId: "s2",
      name: "Giáo dục thể chất",
      assess: "comment",
      teacher: null,
      hk1: { assess: "comment", pass: true },
      hk2: { assess: "comment", pass: true },
      year: { assess: "comment", pass: true },
      comment: null,
    },
  ],
  conduct: { hk1: "tot", hk2: "tot", year: "tot" },
  learning: { hk1: "tot", hk2: "tot", year: "tot" },
  title: "gioi",
  daysAbsent: 2,
  outcome: "len_lop",
  comment: "Chăm ngoan.",
  issues: [],
  ...over,
});
const view: HocBaView = {
  years: [{ id: "y", label: "2026-2027", programme: "THCS" }],
  yearId: "y",
  homerooms: [{ id: "h", name: "6A1" }],
  homeroomId: "h",
  rows: [
    {
      learnerId: "l1",
      name: "Học sinh A",
      card: card({}),
      state: "draft",
      version: null,
      releasedAt: null,
    },
    {
      learnerId: "l2",
      name: "Học sinh B",
      card: card({
        learnerId: "l2",
        name: "Học sinh B",
        issues: [
          { code: "marks_missing", subject: "Toán", term: "hk2" },
          { code: "comment_missing" },
        ],
      }),
      state: "draft",
      version: null,
      releasedAt: null,
    },
  ],
  canComment: true,
  canRelease: true,
};

describe("HocBaTab", () => {
  it("shows what is missing, releases the complete học bạ and opens the card", async () => {
    vi.spyOn(platformApi, "hocBa").mockResolvedValue(view);
    const w = vi
      .spyOn(platformApi, "hocBaWrite")
      .mockResolvedValue({ ok: true, released: 1, held: [] });
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <HocBaTab />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(
      await screen.findByText(/Toán: thiếu điểm học kỳ II · Thiếu nhận xét của GVCN/),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Duyệt và phát hành 1 học bạ" }));
    expect(w).toHaveBeenCalledWith(session, "release", { yearId: "y", learnerIds: ["l1"] });
    expect(await screen.findByText("Đã phát hành 1 học bạ cho gia đình.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Học sinh A" }));
    expect(screen.getByRole("heading", { name: "HỌC BẠ" })).toBeTruthy();
    expect(screen.getByText("8.9")).toBeTruthy();
    expect(screen.getAllByText("Đ").length).toBeGreaterThan(0);
    expect(screen.getByText("Học sinh Giỏi")).toBeTruthy();
    expect(screen.getByText("Được lên lớp")).toBeTruthy();
    expect(screen.getByText("02/05/2014")).toBeTruthy();
  });
});
