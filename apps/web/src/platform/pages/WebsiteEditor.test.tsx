// WS-1: the website page editor — add a block, write in VI and EN, save the draft, publish.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SitePage, SiteView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { WebsiteEditor } from "./WebsiteEditor";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const page: SitePage = {
  id: "p1",
  kind: "page",
  categoryId: null,
  postDate: null,
  cover: null,
  excerpt: { vi: "", en: "" },
  pinned: false,
  slug: "trang-chu",
  title: { vi: "Trang chủ", en: "Home" },
  description: { vi: "", en: "" },
  shareImage: null,
  doc: { v: 1, blocks: [] },
  rev: 3,
  status: "draft",
  version: null,
  updatedBy: "Sam",
  updatedAt: "2026-12-31T01:00:00Z",
  versions: [],
};
const site = {
  slug: "nova-learning",
  settings: { homeId: "p1", live: false, english: true },
  pages: [
    {
      id: "p1",
      slug: "trang-chu",
      title: page.title,
      status: "draft",
      version: null,
      updatedBy: "Sam",
      updatedAt: "",
      home: true,
    },
  ],
  brand: { primary: null, accent: null, hasLogo: false, name: "Nova" },
  canEdit: true,
} as unknown as SiteView;

describe("WebsiteEditor", () => {
  it("adds a heading, writes it in both languages, saves, then publishes", async () => {
    vi.spyOn(platformApi, "sitePage").mockResolvedValue(page);
    vi.spyOn(platformApi, "site").mockResolvedValue(site);
    const save = vi.spyOn(platformApi, "sitePageSave").mockResolvedValue({ ok: true, rev: 4 });
    const step = vi.spyOn(platformApi, "sitePageStep").mockResolvedValue({ ok: true, version: 1 });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <MemoryRouter initialEntries={["/website/pages/p1"]}>
            <Routes>
              <Route path="/website/pages/:id" element={<WebsiteEditor />} />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: /Thêm khối/ }));
    await u.click(screen.getByRole("button", { name: /^H Tiêu đề/ }));
    await u.type(screen.getAllByRole("textbox", { name: /Tiêu đề/ })[0]!, "Chào mừng");
    await u.click(screen.getByRole("button", { name: "en" }));
    await u.type(screen.getAllByRole("textbox", { name: /Tiêu đề/ })[0]!, "Welcome");
    await u.click(screen.getByRole("button", { name: "Lưu" }));
    expect(save).toHaveBeenCalledWith(
      expect.anything(),
      "p1",
      expect.objectContaining({
        rev: 3,
        doc: {
          v: 1,
          blocks: [
            expect.objectContaining({ kind: "heading", text: { vi: "Chào mừng", en: "Welcome" } }),
          ],
        },
      }),
    );
    await u.click(screen.getByRole("button", { name: "Công bố" }));
    expect(step).toHaveBeenCalledWith(expect.anything(), "p1", "publish", {});
  });
});
