// SP-5a: Student Profile › Portfolio — the timeline, a note added, a photo sent in chunks.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PortfolioView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { StudentPortfolioTab } from "./StudentPortfolioTab";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const view: PortfolioView = {
  learner: { id: "l1", name: "Học sinh A" },
  viewer: "school",
  canAdd: true,
  privacies: ["all", "family", "school"],
  defaultPrivacy: "family",
  storage: true,
  classes: [{ id: "c1", name: "MYP4 Sciences" }],
  items: [
    {
      id: "i1",
      kind: "note",
      title: "Thuyết trình khoa học",
      body: "Em trình bày rõ ràng.",
      url: null,
      onDate: "2026-12-10",
      privacy: "family",
      classId: "c1",
      className: "MYP4 Sciences",
      starred: true,
      author: "Cô Lan",
      authorRole: "teacher",
      canEdit: true,
      files: [],
      createdAt: "2026-12-10T03:00:00Z",
    },
  ],
};
const show = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <StudentPortfolioTab learnerId="l1" />
      </I18nProvider>
    </QueryClientProvider>,
  );

describe("StudentPortfolioTab", () => {
  it("shows the timeline and sends a photo in chunks", async () => {
    vi.spyOn(platformApi, "portfolio").mockResolvedValue(view);
    const add = vi.spyOn(platformApi, "portfolioAdd").mockResolvedValue({
      ok: true,
      item: { ...view.items[0]!, id: "i2", kind: "photo", files: [] },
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
    show();
    expect(await screen.findByText("Thuyết trình khoa học")).toBeTruthy();
    expect(screen.getByText("MYP4 Sciences")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "+ Thêm minh chứng học tập" }));
    await u.click(screen.getAllByRole("button", { name: /Ảnh tải lên/ }).at(-1)!);
    await u.type(screen.getByLabelText("Tiêu đề"), "Mô hình núi lửa");
    const file = new File([new Uint8Array(10)], "a.jpg", { type: "image/jpeg" });
    await u.upload(screen.getByLabelText("Tệp"), file);
    await u.click(screen.getByRole("button", { name: "Thêm vào portfolio" }));
    await waitFor(() => expect(chunk).toHaveBeenCalledTimes(3));
    expect(add).toHaveBeenCalledWith(
      expect.anything(),
      "l1",
      expect.objectContaining({
        kind: "photo",
        privacy: "family",
        files: [{ name: "a.jpg", mime: "image/jpeg", size: 10 }],
      }),
    );
    expect(chunk.mock.calls.map((c) => c[2])).toEqual([0, 4, 8]);
  });
});
