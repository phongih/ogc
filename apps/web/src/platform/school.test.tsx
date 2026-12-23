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
      kind: "core",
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
      coreSubjectId: null,
      standards: 2,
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

  it("K12-1b: the Standards tab lists a subject's standards and a teacher proposes a link", async () => {
    session.role = "teacher";
    const two: SchoolOverview = {
      ...overview,
      canManage: false,
      programmes: [
        ...overview.programmes,
        {
          id: "p2",
          preset: "integrated",
          kind: "enrichment",
          name: "Tích hợp",
          grades: [{ id: "i6", number: 6, label: "Lớp 6" }],
        },
      ],
      subjects: [
        ...overview.subjects,
        {
          id: "s2",
          programmeId: "p2",
          name: "Toán (tiếng Anh)",
          group: "Tích hợp",
          grades: [6],
          source: "school",
          active: true,
          coreSubjectId: "s1",
          standards: 1,
        },
      ],
    };
    const std = (id: string, subjectId: string, code: string, description: string) => ({
      id,
      subjectId,
      grade: 6,
      code,
      description,
      topic: "",
      framework: "moet2018" as const,
      source: "school" as const,
      active: true,
    });
    vi.spyOn(platformApi, "school").mockResolvedValue(two);
    vi.spyOn(platformApi, "schoolStandards").mockImplementation(async (_s, subjectId) => ({
      subjectId,
      standards:
        subjectId === "s2"
          ? [std("a", "s2", "INT-M6-01", "Use set notation in English")]
          : [std("b", "s1", "MOET2018-T6-SDS-01", "Sử dụng được thuật ngữ tập hợp")],
      links: [],
      linked: [],
      canManage: false,
      canPropose: true,
      canLoadMoet: subjectId === "s1",
    }));
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, id: "l1" });
    renderAt("/school?tab=standards&subject=s2");
    expect(await screen.findByText("Use set notation in English")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Load MOET|Nạp yêu cầu/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Link…|Gắn…/ }));
    // the core subject it extends is offered first
    await userEvent.selectOptions(
      await screen.findByRole("listbox", { name: /Standard|Chuẩn/ }),
      "b",
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Propose the link|Đề xuất liên kết/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "/standard-links", {
      fromId: "a",
      toId: "b",
      relation: "equivalent",
    });
  });

  it("Subjects: one programme at a time; an IB programme without subjects gets its usual ones", async () => {
    const ib: SchoolOverview = {
      ...overview,
      programmes: [
        ...overview.programmes,
        { id: "p3", preset: "ib_myp", kind: "core", name: "IB MYP", grades: [] },
      ],
    };
    vi.spyOn(platformApi, "school").mockResolvedValue(ib);
    const write = vi.spyOn(platformApi, "schoolWrite").mockResolvedValue({ ok: true, added: 10 });
    renderAt("/school?tab=subjects");
    expect(await screen.findByText("Toán")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: /IB MYP/ }));
    expect(screen.queryByText("Toán")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /Add the 10 usual subjects|Thêm 10 môn/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "/programmes/p3/subjects/preset", {});
  });
});
