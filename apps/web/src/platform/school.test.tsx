// K12-1 (ADR-084): the School page — the package gate, the read-only teacher view, and a year's
// students with their second programme.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SchoolOverview, SchoolYearDetail } from "@ogc/contracts";
import { I18nProvider } from "../i18n";
import { ApiError, platformApi } from "./client";
import { advisorRolesFor, SchoolPage } from "./school";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Phong",
  role: "staff" as "staff" | "teacher",
  orgAdmin: false,
}));
vi.mock("./App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => {
  vi.restoreAllMocks();
  session.role = "staff";
  localStorage.clear();
});

const G6 = "g6";
const overview: SchoolOverview = {
  programmes: [
    {
      id: "p1",
      preset: "gdpt_lower",
      name: "THCS (GDPT 2018)",
      grades: [
        { id: G6, number: 6, label: "Lớp 6" },
        { id: "g7", number: 7, label: "Lớp 7" },
      ],
    },
  ],
  years: [
    {
      id: "y1",
      programmeId: "p1",
      label: "2026-2027",
      startsOn: "2026-09-05",
      endsOn: "2027-05-31",
      current: true,
      terms: [],
      students: 1,
      promotedTo: null,
    },
  ],
  subjects: [
    {
      id: "s1",
      programmeId: "p1",
      name: "Toán",
      group: "Bắt buộc",
      grades: [6, 7],
      source: "gdpt2018",
      active: true,
    },
  ],
  teachers: [{ id: "t1", name: "Tara" }],
  learnerCap: 400,
  learners: 12,
  canManage: true,
};
const year: SchoolYearDetail = {
  year: overview.years[0]!,
  programme: overview.programmes[0]!,
  students: [
    {
      learnerId: "l1",
      name: "Linh",
      gradeId: G6,
      status: "active",
      homeroomId: null,
      advisors: [],
      alsoIn: ["IB MYP"],
    },
  ],
  homerooms: [],
  classes: [],
  available: [{ learnerId: "l2", name: "Minh" }],
  unlinkedClasses: [],
  canManage: true,
};
const renderAt = (path: string) =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[path]}>
          <SchoolPage />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("School page", () => {
  it("a school without the K-12 package is told so", async () => {
    vi.spyOn(platformApi, "school").mockRejectedValue(
      new ApiError(404, { error: "no_k12_package" }),
    );
    renderAt("/school");
    expect(await screen.findByText(/K-12 package|gói K-12/)).toBeTruthy();
  });

  it("a teacher reads programmes and subjects, without the student tabs", async () => {
    session.role = "teacher";
    vi.spyOn(platformApi, "school").mockResolvedValue({ ...overview, canManage: false });
    renderAt("/school");
    expect(await screen.findByText("THCS (GDPT 2018)")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Year-end promotion|Lên lớp cuối năm/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Add|Thêm)$/ })).toBeNull();
  });

  it("staff see a year's students, their second programme, and enrol more", async () => {
    vi.spyOn(platformApi, "school").mockResolvedValue(overview);
    vi.spyOn(platformApi, "schoolYear").mockResolvedValue(year);
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, added: 1 });
    renderAt("/school?tab=students");
    expect(await screen.findByText("Linh")).toBeTruthy();
    expect(screen.getByText(/IB MYP/)).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Minh" }));
    await userEvent.click(screen.getByRole("button", { name: /Enrol 1|Ghi danh 1/ }));
    expect(write).toHaveBeenCalledWith(session, "/years/y1/enrol", {
      learnerIds: ["l2"],
      gradeId: G6,
    });
  });

  it("IB programmes use CAS and personal-project advisors", () => {
    expect(advisorRolesFor("ib_dp")).toEqual(["homeroom", "cas"]);
    expect(advisorRolesFor("ib_myp")).toEqual(["homeroom", "pp"]);
    expect(advisorRolesFor("gdpt_upper")).toEqual(["homeroom"]);
  });
});
