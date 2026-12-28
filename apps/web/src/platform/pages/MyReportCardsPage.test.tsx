// RC-2: a family's released report cards — the list, and a released card with its version.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReportCard } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { MyReportCardPage, MyReportCardsPage } from "./MyReportCardsPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Mai",
  role: "guardian" as const,
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
vi.mock("../children", () => ({ useChildren: () => ({ kids: [], active: "", loaded: true }) }));
afterEach(() => vi.restoreAllMocks());

const at = (path: string) =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/my-report-cards" element={<MyReportCardsPage />} />
            <Route path="/my-report-cards/:id" element={<MyReportCardPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("My report cards", () => {
  it("lists each child's released cards, the latest version", async () => {
    vi.spyOn(platformApi, "myReportCards").mockResolvedValue({
      learners: [
        {
          id: "l1",
          name: "Linh",
          cards: [
            {
              id: "r2",
              period: "Semester 1 – Quarter 1",
              programme: "IB MYP",
              year: "2026-2027",
              version: 2,
              releasedAt: "2027-01-12T03:00:00Z",
            },
          ],
        },
      ],
    });
    at("/my-report-cards");
    expect(await screen.findByText("Semester 1 – Quarter 1")).toBeTruthy();
    expect(screen.getByText(/(Version 2|Bản 2)/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /(Open the card|Mở phiếu)/ }).getAttribute("href"),
    ).toBe("/my-report-cards/r2");
  });

  it("shows a released card: levels, grade, comment, the version", async () => {
    const card: ReportCard = {
      period: {
        id: "p1",
        yearId: "y1",
        termId: "t1",
        termLabel: "Semester 1",
        label: "Semester 1 – Quarter 1",
        kind: "interim",
        seq: 1,
        closesOn: null,
        releasesOn: null,
        sections: { homeroom: true, finalGrade: false, attendance: true, atl: true },
        letter: {
          en: "Dear families,",
          vi: "Kính gửi Quý phụ huynh,",
          signers: [{ name: "A. Head", title: "Principal" }],
        },
      },
      school: "",
      programme: "IB MYP",
      year: "2026-2027",
      learner: { id: "l1", name: "Linh", grade: "MYP 1" },
      homeroom: null,
      subjects: [
        {
          classId: "c1",
          className: "MYP 1 Arts A",
          subject: "Arts",
          group: "Arts",
          teachers: ["Ben"],
          criteria: [{ code: "A", name: "Investigating", level: "6" }],
          total: null,
          grade: null,
          comment: "Bold ideas in the portfolio",
          state: "final",
          attendance: { present: 10, late: 0, absent: 0, sessions: 10 },
          atl: [{ skill: "communication", level: "practitioner" }],
        },
      ],
      boundaries: null,
      issues: [],
      released: { version: 1, releasedAt: "2027-01-10T03:00:00Z" },
      // RC-3b: what a DP or PYP card adds (one card carries both here)
      core: {
        tok: { grade: "B", comment: null },
        ee: { title: "Mangroves", status: "on_track", comment: null },
        cas: { status: "on_track", achieved: 4, planned: 7, experiences: "Choir", comment: null },
      },
      units: [
        {
          id: "u1",
          title: "How we share the planet",
          from: "2026-09-05",
          to: "2026-10-30",
          theme: ["Sharing the planet"],
          centralIdea: "Water connects communities",
          lines: null,
          keyConcepts: ["Connection"],
        },
      ],
    };
    vi.spyOn(platformApi, "myReportCard").mockResolvedValue(card);
    at("/my-report-cards/r1");
    expect(await screen.findByText("Investigating")).toBeTruthy();
    expect(screen.getByText("Bold ideas in the portfolio")).toBeTruthy();
    expect(screen.getByText(/(Version 1|Bản 1)/)).toBeTruthy();
    expect(screen.queryByText(/(Draft|Nháp)/)).toBeNull();
    // RC-3a: the bilingual letter with who signs it, and the subject's ATL
    expect(screen.getByText("Dear families,")).toBeTruthy();
    expect(screen.getByText("Kính gửi Quý phụ huynh,")).toBeTruthy();
    expect(screen.getByText("A. Head")).toBeTruthy();
    expect(screen.getByText(/(Communication: Practitioner|Giao tiếp: Thực hành)/)).toBeTruthy();
    expect(screen.getByText("How we share the planet")).toBeTruthy();
    expect(screen.getByText("Water connects communities")).toBeTruthy();
    expect(screen.getByText(/Mangroves/)).toBeTruthy();
    expect(screen.getByText(/(4 achieved, 7 planned|đã đạt 4, đã lên kế hoạch 7)/)).toBeTruthy();
  });
});
