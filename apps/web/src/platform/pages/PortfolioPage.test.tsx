// PF-1: the school's Portfolio feed — a post for part of a class, a student's post reviewed.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortfolioFeed, PortfolioPost } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { PortfolioPage } from "./PortfolioPage";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const pending: PortfolioPost = {
  id: "p9",
  title: "Bài luận của em",
  body: "Em học được…",
  onDate: "2026-12-20",
  status: "pending",
  shareStudents: true,
  shareFamilies: false,
  classId: null,
  className: null,
  author: "Học sinh B",
  authorRole: "learner",
  canEdit: false,
  canReview: true,
  review: null,
  media: [],
  learners: [{ id: "l2", name: "Học sinh B" }],
  learnerId: "l2",
  starred: false,
  comments: [],
  hearts: { count: 0, mine: false, names: [] },
  tags: [],
  canTag: true,
  canComment: false,
  createdAt: "2026-12-20T03:00:00Z",
  publishedAt: null,
};
const feed: PortfolioFeed = {
  classes: [{ id: "c1", name: "MYP4 Sciences", programme: "IB MYP", students: 2 }],
  pending: 1,
  drafts: 0,
  storage: true,
  posts: [pending],
  next: null,
};
const show = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider>
          <PortfolioPage />
        </I18nProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );

describe("PortfolioPage", () => {
  it("reviews a student's post and posts for two students of a class", async () => {
    vi.spyOn(platformApi, "portfolioFeed").mockResolvedValue(feed);
    const act = vi.spyOn(platformApi, "portfolioAct").mockResolvedValue({ ok: true });
    vi.spyOn(platformApi, "portfolioClass").mockResolvedValue({
      classId: "c1",
      name: "MYP4 Sciences",
      defaults: { shareStudents: true, shareFamilies: true },
      students: [
        { id: "l1", name: "Học sinh A" },
        { id: "l2", name: "Học sinh B" },
      ],
    });
    const add = vi.spyOn(platformApi, "portfolioPost").mockResolvedValue({
      ok: true,
      post: { ...pending, id: "p10" },
      uploads: [],
      chunk: 4,
    });
    show();
    expect(await screen.findByText("Bài luận của em")).toBeTruthy();
    const u = userEvent.setup();
    // the review: return needs feedback, publishing takes the sharing chosen
    expect(
      (screen.getByRole("button", { name: "Trả lại để sửa" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await u.click(screen.getAllByLabelText(/Chia sẻ với gia đình/).at(-1)!);
    await u.click(screen.getByRole("button", { name: "Công bố" }));
    expect(act).toHaveBeenCalledWith(expect.anything(), "p9", {
      action: "approve",
      shareStudents: true,
      shareFamilies: true,
    });
    // a post for part of the class
    await u.click(screen.getByRole("button", { name: "+ Bài mới" }));
    await u.click(await screen.findByRole("button", { name: "Học sinh A" }));
    await u.click(screen.getByRole("button", { name: "Học sinh B" }));
    await u.type(screen.getByLabelText("Tiêu đề bài đăng"), "Thí nghiệm nhóm");
    await u.type(
      screen.getByLabelText("Link (Google Drive, OneDrive, trang web)"),
      "https://drive.google.com/x",
    );
    await u.click(screen.getByRole("button", { name: "Thêm" }));
    await u.click(screen.getByRole("button", { name: "Đăng" }));
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          learnerIds: ["l1", "l2"],
          classId: "c1",
          status: "publish",
          shareStudents: true,
          shareFamilies: true,
          links: [{ url: "https://drive.google.com/x" }],
        }),
      ),
    );
  });
});
