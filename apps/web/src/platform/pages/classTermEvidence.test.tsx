// PF-2: under the term grades, a student's portfolio evidence of the term, picked for the report card.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ClassTermEvidence } from "./classTermEvidence";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("ClassTermEvidence", () => {
  it("picks a post for the report card; a post not shared with families is flagged", async () => {
    vi.spyOn(platformApi, "classPortfolioEvidence").mockResolvedValue({
      term: { id: "t1", label: "HK1", from: "2026-09-01", to: "2027-01-15" },
      terms: [],
      canEdit: true,
      learners: [
        {
          learnerId: "l1",
          name: "Học sinh A",
          chosen: [],
          posts: [
            {
              id: "p1",
              title: "Thí nghiệm",
              onDate: "2026-12-10",
              shareFamilies: true,
              photoId: null,
              tags: [
                {
                  target: "criterion",
                  targetId: "k1",
                  label: "A · Knowing",
                  level: "6",
                  levelLabel: "6",
                },
              ],
            },
            {
              id: "p2",
              title: "Nháp riêng",
              onDate: "2026-12-11",
              shareFamilies: false,
              photoId: null,
              tags: [],
            },
          ],
        },
      ],
    });
    const set = vi.spyOn(platformApi, "setClassPortfolioEvidence").mockResolvedValue({ ok: true });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider>
          <ClassTermEvidence classId="c1" termId="t1" />
        </I18nProvider>
      </QueryClientProvider>,
    );
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: /Học sinh A/ }));
    expect(screen.getByText("A · Knowing")).toBeTruthy();
    expect(screen.getByText("chưa chia sẻ với gia đình: không in")).toBeTruthy();
    await u.click(screen.getByLabelText("Đưa lên phiếu báo cáo: Thí nghiệm"));
    expect(set).toHaveBeenCalledWith(expect.anything(), {
      classId: "c1",
      termId: "t1",
      learnerId: "l1",
      postIds: ["p1"],
    });
  });
});
