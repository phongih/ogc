// WS-1: the website page editor — add a block, write in VI and EN, save the draft, publish.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
  event: null,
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
  review: null,
  reviews: [],
  publishBlock: "no_permission",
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
  canPublish: false,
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
    await u.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    expect(step).toHaveBeenCalledWith(expect.anything(), "p1", "submit", { rev: 3 });
  });

  it("an event page: set the places, add a form block with a catalog course, save", async () => {
    vi.spyOn(platformApi, "sitePage").mockResolvedValue({
      ...page,
      kind: "event",
      slug: "ngay-hoi",
      event: {
        startsAt: "2099-01-10T02:00:00.000Z",
        endsAt: "2099-01-10T04:00:00.000Z",
        venue: { vi: "", en: "" },
        capacity: null,
        open: true,
        closesAt: null,
        leadCourse: null,
        askGrade: true,
      },
    });
    vi.spyOn(platformApi, "site").mockResolvedValue({
      ...site,
      catalog: [{ code: "IELTS", name: "IELTS 6.5" }],
      centers: [],
    } as unknown as SiteView);
    const save = vi.spyOn(platformApi, "sitePageSave").mockResolvedValue({ ok: true, rev: 4 });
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
    expect(
      ((await screen.findByLabelText("Bắt đầu (giờ Việt Nam)")) as HTMLInputElement).value,
    ).toBe("2099-01-10T09:00");
    await u.type(screen.getByLabelText("Số chỗ (để trống: không giới hạn)"), "30");
    await u.selectOptions(
      screen.getByLabelText("Đồng thời đưa vào Pipeline tuyển sinh theo khoá"),
      "IELTS",
    );
    await u.click(screen.getByRole("button", { name: /Thêm khối/ }));
    await u.click(screen.getByRole("button", { name: /Form đăng ký tư vấn/ }));
    await u.click(screen.getByRole("button", { name: /Thêm nhu cầu/ }));
    await u.click(screen.getByRole("button", { name: "Lưu" }));
    expect(save).toHaveBeenCalledWith(
      expect.anything(),
      "p1",
      expect.objectContaining({
        event: expect.objectContaining({ capacity: 30, leadCourse: "IELTS" }),
        doc: {
          v: 1,
          blocks: [
            expect.objectContaining({
              kind: "form",
              interests: [{ label: { vi: "", en: "" }, course: "IELTS" }],
            }),
          ],
        },
      }),
    );
  });

  it("WS-10: numbers with icons, running logos, more slides in the banner", async () => {
    vi.spyOn(platformApi, "sitePage").mockResolvedValue(page);
    vi.spyOn(platformApi, "site").mockResolvedValue(site);
    const save = vi.spyOn(platformApi, "sitePageSave").mockResolvedValue({ ok: true, rev: 4 });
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
    const add = async (name: RegExp) => {
      const adds = await screen.findAllByRole("button", { name: /Thêm khối/ });
      await u.click(adds[adds.length - 1]!);
      await u.click(screen.getByRole("button", { name }));
    };
    await add(/Ảnh lớn đầu trang/);
    await u.click(screen.getByRole("button", { name: /Thêm ảnh trượt/ }));
    await add(/^# Con số/);
    await u.selectOptions(screen.getByRole("combobox", { name: "Biểu tượng" }), "globe");
    await add(/Logo/);
    await u.click(screen.getByRole("checkbox", { name: /Chạy ngang thành dải/ }));
    await u.click(screen.getByRole("button", { name: "Lưu" }));
    const doc = (
      save.mock.calls[0]![2] as unknown as { doc: { blocks: Record<string, unknown>[] } }
    ).doc;
    expect(doc.blocks.map((b) => b.kind)).toEqual(["hero", "stats", "logos"]);
    expect(doc.blocks[0]!.slides).toEqual([
      { image: null, title: { vi: "", en: "" }, subtitle: { vi: "", en: "" } },
    ]);
    expect(doc.blocks[1]!.items).toEqual([{ value: "", label: { vi: "", en: "" }, icon: "globe" }]);
    expect(doc.blocks[2]!.scroll).toBe(true);
  });

  it("WS-11: photos as a coverflow, videos as a slider", async () => {
    vi.spyOn(platformApi, "sitePage").mockResolvedValue(page);
    vi.spyOn(platformApi, "site").mockResolvedValue(site);
    const save = vi.spyOn(platformApi, "sitePageSave").mockResolvedValue({ ok: true, rev: 4 });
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
    const add = async (name: RegExp) => {
      const adds = await screen.findAllByRole("button", { name: /Thêm khối/ });
      await u.click(adds[adds.length - 1]!);
      await u.click(screen.getByRole("button", { name }));
    };
    await add(/Thư viện ảnh/);
    await u.selectOptions(screen.getByRole("combobox", { name: "Kiểu hiển thị" }), "coverflow");
    await add(/Video/);
    const pick = screen.getAllByRole("combobox", { name: "Kiểu hiển thị" });
    expect(screen.queryByRole("button", { name: /Thêm video/ })).toBeNull();
    await u.selectOptions(pick[pick.length - 1]!, "slider");
    await u.click(screen.getByRole("button", { name: /Thêm video/ }));
    const links = screen.getAllByRole("textbox", { name: "Link YouTube" });
    await u.type(links[links.length - 1]!, "https://youtu.be/aqz-KE-bpKQ");
    await u.click(screen.getByRole("button", { name: "Lưu" }));
    const doc = (
      save.mock.calls[0]![2] as unknown as { doc: { blocks: Record<string, unknown>[] } }
    ).doc;
    expect(doc.blocks.map((b) => [b.kind, b.layout])).toEqual([
      ["gallery", "coverflow"],
      ["video", "slider"],
    ]);
    expect(doc.blocks[1]!.more).toEqual([
      { url: "https://youtu.be/aqz-KE-bpKQ", caption: { vi: "", en: "" } },
    ]);
  });

  it("the preview shows the draft's HTML in the frame (srcdoc), links open a new tab", async () => {
    vi.spyOn(platformApi, "sitePage").mockResolvedValue(page);
    vi.spyOn(platformApi, "site").mockResolvedValue(site);
    vi.spyOn(platformApi, "sitePageSave").mockResolvedValue({ ok: true, rev: 4 });
    vi.spyOn(platformApi, "sitePageStep").mockResolvedValue({ ok: true, url: "/s/_preview/tok" });
    const html = "<!doctype html><html><head><title>x</title></head><body>Bản nháp</body></html>";
    const get = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(html, { status: 200 }));
    Object.defineProperty(window, "innerWidth", { value: 1400, configurable: true });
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
    await u.click(await screen.findByRole("button", { name: "Xem trước" }));
    const frame = (await screen.findByTitle("Xem trước bản nháp")) as HTMLIFrameElement;
    await waitFor(() =>
      expect(frame.getAttribute("srcdoc")).toContain('<head><base target="_blank">'),
    );
    expect(frame.getAttribute("srcdoc")).toContain("Bản nháp");
    expect(frame.getAttribute("src")).toBeNull();
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(get).toHaveBeenCalledWith("/s/_preview/tok", { credentials: "omit" });
    expect(screen.getByRole("link", { name: "Tab mới" }).getAttribute("href")).toBe(
      "/s/_preview/tok",
    );
  });

  it("a publisher reads a draft in review, asks for changes or publishes it", async () => {
    vi.spyOn(platformApi, "sitePage").mockResolvedValue({
      ...page,
      review: { state: "review", by: "Thảo", at: "2026-12-31T03:00:00Z", note: "Xem giúp" },
      reviews: [
        {
          action: "submitted",
          by: "Thảo",
          at: "2026-12-31T03:00:00Z",
          version: null,
          note: "Xem giúp",
        },
      ],
      publishBlock: null,
    });
    vi.spyOn(platformApi, "site").mockResolvedValue({ ...site, canPublish: true } as SiteView);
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
    expect(await screen.findByText(/Đang chờ duyệt: Thảo gửi/)).toBeTruthy();
    // locked: no saving, no sending again
    expect(screen.queryByRole("button", { name: "Lưu" })).toBeNull();
    expect(screen.getByRole("button", { name: /Thêm khối/ }).matches(":disabled")).toBe(true);
    await u.click(screen.getByRole("button", { name: "Yêu cầu sửa" }));
    expect(
      (screen.getByRole("button", { name: "Gửi lại cho người soạn" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await u.type(screen.getByRole("textbox", { name: /Cần sửa gì/ }), "Thêm bản tiếng Anh");
    await u.click(screen.getByRole("button", { name: "Gửi lại cho người soạn" }));
    expect(step).toHaveBeenCalledWith(expect.anything(), "p1", "request-changes", {
      note: "Thêm bản tiếng Anh",
    });
    await u.click(screen.getByRole("button", { name: "Duyệt & công bố" }));
    expect(step).toHaveBeenCalledWith(expect.anything(), "p1", "approve", { rev: 3 });
  });
});
