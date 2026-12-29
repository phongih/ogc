// K12-4c: awards — a coordinator approves a nomination; a teacher nominates from OGC's suggestion;
// a guardian sees the child's approved title, achievement and house points.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { AwardsPage } from "./AwardsPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Ben",
  role: "teacher" as "teacher" | "guardian",
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
vi.mock("../children", () => ({ useChildren: () => ({ kids: [], active: "", loaded: true }) }));
afterEach(() => vi.restoreAllMocks());

const mount = () =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <AwardsPage />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("Awards", () => {
  it("nominates from OGC's suggestion and approves another's nomination", async () => {
    session.role = "teacher";
    vi.spyOn(platformApi, "awards").mockResolvedValue({
      types: [
        {
          id: "t1",
          programmeId: "g1",
          programme: "THCS",
          name: "Excellent conduct",
          scope: "term",
          minAverage: null,
          minEach: null,
          minConduct: "tot",
          description: "",
          active: true,
        },
      ],
      canManage: false,
      awards: [
        {
          id: "a1",
          typeId: "t1",
          typeName: "Excellent conduct",
          learnerId: "l2",
          learnerName: "Minh",
          period: "Học kỳ 1 · 2026-2027",
          state: "nominated",
          note: null,
          nominatedBy: "Tara",
          mine: false,
          canDecide: true,
        },
      ],
      houses: [{ id: "h1", name: "Red", color: "#cc0000", active: true, points: 12, members: 3 }],
      programmes: [
        { id: "g1", name: "THCS", yearId: "y1", terms: [{ id: "tm1", label: "Học kỳ 1" }] },
      ],
    });
    vi.spyOn(platformApi, "awardSuggest").mockResolvedValue([
      { learnerId: "l1", name: "Linh", average: null, lowest: null, conduct: "tot" },
    ]);
    const write = vi.spyOn(platformApi, "awardsWrite").mockResolvedValue({ ok: true });
    mount();
    expect(await screen.findByText(/12 (points|điểm)/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^(Approve|Duyệt)$/ }));
    expect(write).toHaveBeenCalledWith(session, "/a1", { action: "approve" });
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /^(Award title|Danh hiệu)$/ }),
      "t1",
    );
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /^(Term|Học kỳ)$/ }), "tm1");
    await userEvent.click(await screen.findByRole("checkbox", { name: /Linh/ }));
    await userEvent.click(screen.getByRole("button", { name: /(Nominate 1|Đề cử 1)/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/nominate", {
      typeId: "t1",
      yearId: "y1",
      termId: "tm1",
      learnerIds: ["l1"],
    });
  });

  it("a guardian sees the approved title, the achievement and the house points", async () => {
    session.role = "guardian";
    vi.spyOn(platformApi, "conduct").mockResolvedValue({
      records: [],
      homerooms: [],
      children: [{ id: "l1", name: "Linh" }],
    });
    vi.spyOn(platformApi, "learnerAwards").mockResolvedValue({
      learner: { id: "l1", name: "Linh" },
      family: true,
      canWrite: false,
      awards: [
        {
          id: "a1",
          typeId: "t1",
          typeName: "Excellent conduct",
          learnerId: "l1",
          learnerName: "Linh",
          period: "Học kỳ 1 · 2026-2027",
          state: "approved",
          note: null,
          nominatedBy: "Ben",
          mine: false,
          canDecide: false,
        },
      ],
      achievements: [
        {
          id: "c1",
          learnerId: "l1",
          title: "Maths Olympiad, silver",
          level: "city",
          onDate: "2026-12-20",
          issuer: null,
          body: null,
          shared: true,
          authorName: "Ben",
          mine: false,
        },
      ],
      house: { id: "h1", name: "Red", color: "#cc0000" },
      points: {
        total: 5,
        recent: [{ points: 5, reason: "Helped tidy", at: "2026-12-23T02:00:00Z", by: "Ben" }],
      },
    });
    mount();
    expect(await screen.findByText("Excellent conduct")).toBeTruthy();
    expect(screen.getByText("Maths Olympiad, silver")).toBeTruthy();
    expect(screen.getByText(/5 (points this school year|điểm trong năm học này)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /(Give points|Cộng điểm)/ })).toBeNull();
  });
});
