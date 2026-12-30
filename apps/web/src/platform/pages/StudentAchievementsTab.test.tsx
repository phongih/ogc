// SP-4b: Student Profile › Achievements — titles, achievements, house points; the school adds.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LearnerAwardsView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { StudentAchievementsTab } from "./StudentAchievementsTab";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const view = (family: boolean): LearnerAwardsView => ({
  learner: { id: "l1", name: "Học sinh A" },
  family,
  canWrite: !family,
  awards: [
    {
      id: "a1",
      typeId: "t1",
      typeName: "Principal's List",
      learnerId: "l1",
      learnerName: "Học sinh A",
      period: "Semester 1",
      state: "approved",
      note: null,
      nominatedBy: "Cô Lan",
      mine: false,
      canDecide: false,
    },
  ],
  achievements: [
    {
      id: "x1",
      learnerId: "l1",
      title: "Giải nhì Toán thành phố",
      level: "city",
      onDate: "2026-11-20",
      issuer: "Sở GD&ĐT",
      body: null,
      shared: true,
      authorName: "Cô Lan",
      mine: true,
    },
  ],
  house: { id: "h1", name: "Phoenix", color: "#e5484d" },
  points: {
    total: 12,
    recent: [{ points: 5, reason: "Giúp bạn", at: "2026-12-10T03:00:00Z", by: "Thầy Nam" }],
  },
});
const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <MemoryRouter>
          <StudentAchievementsTab learnerId="l1" />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );

describe("StudentAchievementsTab", () => {
  it("the school sees and adds", async () => {
    vi.spyOn(platformApi, "learnerAwards").mockResolvedValue(view(false));
    const w = vi.spyOn(platformApi, "awardsWrite").mockResolvedValue({ ok: true } as never);
    show();
    expect(await screen.findByText("Principal's List")).toBeTruthy();
    expect(screen.getByText("Giải nhì Toán thành phố")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("Giúp bạn")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "+ Thêm thành tích" }));
    await u.type(screen.getAllByLabelText(/Thành tích/)[0]!, "Huy chương bơi");
    await u.click(screen.getByRole("button", { name: /Thêm thành tích$/ }));
    expect(w).toHaveBeenCalledWith(
      expect.anything(),
      "/learners/l1/achievements",
      expect.objectContaining({ title: "Huy chương bơi", shared: true }),
    );
  });
  it("the family only reads", async () => {
    vi.spyOn(platformApi, "learnerAwards").mockResolvedValue(view(true));
    show();
    expect(await screen.findByText("Principal's List")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "+ Thêm thành tích" })).toBeNull();
    expect(screen.queryByText("Đề cử ở trang Khen thưởng")).toBeNull();
  });
});
