// SP-5a / PF-1: Student Profile › Portfolio — the feed, a post with a photo sent in chunks,
// a comment and a heart on the student's thread, a student's post sent for review.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortfolioPost, PortfolioView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { StudentPortfolioTab } from "./StudentPortfolioTab";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const post: PortfolioPost = {
  id: "p1",
  title: "Thuyết trình khoa học",
  body: "Em trình bày rõ ràng.",
  onDate: "2026-12-10",
  status: "published",
  shareStudents: false,
  shareFamilies: true,
  classId: "c1",
  className: "MYP4 Sciences",
  author: "Thầy Bình",
  authorRole: "teacher",
  canEdit: true,
  canReview: false,
  review: null,
  media: [
    {
      id: "m1",
      kind: "link",
      name: "Slide",
      mime: null,
      size: null,
      state: "ready",
      received: 0,
      url: "https://onedrive.live.com/x",
    },
  ],
  learners: [{ id: "l1", name: "Học sinh A" }],
  learnerId: "l1",
  starred: false,
  comments: [],
  hearts: { count: 0, mine: false, names: [] },
  tags: [],
  canTag: true,
  canComment: true,
  createdAt: "2026-12-10T03:00:00Z",
  publishedAt: "2026-12-10T03:00:00Z",
};
const view = (over: Partial<PortfolioView> = {}): PortfolioView => ({
  learner: { id: "l1", name: "Học sinh A" },
  viewer: "school",
  canAdd: true,
  defaults: { shareStudents: false, shareFamilies: true },
  storage: true,
  classes: [{ id: "c1", name: "MYP4 Sciences" }],
  posts: [post],
  ...over,
});
const show = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider>
          <StudentPortfolioTab learnerId="l1" />
        </I18nProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );

describe("StudentPortfolioTab", () => {
  it("shows the feed, posts a photo in chunks, comments and hearts on the thread", async () => {
    vi.spyOn(platformApi, "portfolio").mockResolvedValue(view());
    const add = vi.spyOn(platformApi, "portfolioPost").mockResolvedValue({
      ok: true,
      post: { ...post, id: "p2" },
      uploads: [{ id: "f1", name: "a.jpg", size: 10 }],
      chunk: 4,
    });
    const chunk = vi
      .spyOn(platformApi, "portfolioChunk")
      .mockImplementation(async (_s, _id, off, b) => ({
        ok: true,
        received: off + b.size,
        done: off + b.size >= 10,
      }));
    const comment = vi
      .spyOn(platformApi, "portfolioComment")
      .mockResolvedValue({ ok: true, id: "k1" });
    const heart = vi.spyOn(platformApi, "portfolioHeart").mockResolvedValue({ ok: true });
    show();
    expect(await screen.findByText("Thuyết trình khoa học")).toBeTruthy();
    expect(screen.getByText("Slide")).toBeTruthy();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("Viết bình luận…"), "Rất tốt");
    await u.click(screen.getByRole("button", { name: "Gửi" }));
    expect(comment).toHaveBeenCalledWith(expect.anything(), "p1", {
      learnerId: "l1",
      body: "Rất tốt",
    });
    await u.click(screen.getByRole("button", { name: /♡/ }));
    expect(heart).toHaveBeenCalledWith(expect.anything(), "p1", { learnerId: "l1", on: true });

    await u.click(screen.getByRole("button", { name: "+ Bài mới" }));
    await u.type(screen.getByLabelText("Tiêu đề bài đăng"), "Mô hình núi lửa");
    const file = new File([new Uint8Array(10)], "a.jpg", { type: "image/jpeg" });
    await u.upload(screen.getByLabelText("Ảnh"), file);
    await u.click(screen.getByRole("button", { name: "Đăng" }));
    await waitFor(() => expect(chunk).toHaveBeenCalledTimes(3));
    expect(add).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        learnerIds: ["l1"],
        title: "Mô hình núi lửa",
        status: "publish",
        shareStudents: false,
        shareFamilies: true,
        files: [{ name: "a.jpg", mime: "image/jpeg", size: 10 }],
      }),
    );
    expect(chunk.mock.calls.map((c) => c[2])).toEqual([0, 4, 8]);
  });

  it("tags the post with an ATL skill and its level", async () => {
    vi.spyOn(platformApi, "portfolio").mockResolvedValue(view());
    vi.spyOn(platformApi, "portfolioTargets").mockResolvedValue({
      learnerIds: ["l1"],
      canLevel: true,
      criteria: [
        {
          id: "k1",
          code: "A",
          name: "Knowing and understanding",
          subject: "Sciences",
          scale: "myp_0_8",
        },
      ],
      atl: [{ code: "communication", name: "Communication", category: "Communication" }],
      profile: ["Thinkers"],
      outcomes: [],
      units: [],
      standards: [],
      current: [],
    });
    const set = vi.spyOn(platformApi, "portfolioSetTags").mockResolvedValue({ ok: true });
    show();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Gắn thẻ & chấm" }));
    await u.click(await screen.findByRole("button", { name: "Giao tiếp" }));
    await u.selectOptions(screen.getByLabelText("Mức cho Giao tiếp"), "practitioner");
    await u.click(screen.getByRole("checkbox", { name: /Knowing and understanding/ }));
    await u.selectOptions(screen.getByLabelText("Mức cho A"), "6");
    await u.click(screen.getByRole("button", { name: "Lưu thẻ" }));
    expect(set).toHaveBeenCalledWith(expect.anything(), "p1", {
      learnerIds: ["l1"],
      tags: [
        { target: "atl", targetId: "communication", level: "practitioner" },
        { target: "criterion", targetId: "k1", level: "6" },
      ],
    });
  });

  it("a student sends their post to the teacher; the family reads without starring", async () => {
    vi.spyOn(platformApi, "portfolio").mockResolvedValue(
      view({ viewer: "learner", posts: [{ ...post, canEdit: false }] }),
    );
    const add = vi.spyOn(platformApi, "portfolioPost").mockResolvedValue({
      ok: true,
      post: { ...post, id: "p3", status: "pending" },
      uploads: [],
      chunk: 4,
    });
    show();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "+ Thêm vào portfolio của em" }));
    expect(screen.getByText("Giáo viên đọc bài của em trước khi gia đình thấy.")).toBeTruthy();
    await u.type(screen.getByLabelText("Tiêu đề bài đăng"), "Bài luận");
    await u.click(screen.getByRole("button", { name: "Gửi cho giáo viên" }));
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ learnerIds: ["l1"], status: "submit" }),
      ),
    );
    cleanup();
    vi.spyOn(platformApi, "portfolio").mockResolvedValue(
      view({ viewer: "guardian", canAdd: false, posts: [{ ...post, canEdit: false }] }),
    );
    show();
    expect(await screen.findByText("Thuyết trình khoa học")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Gắn sao|Star/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Bài mới" })).toBeNull();
  });
});
