// WS-3: the Events tab — event cards with places taken, the registrations list, change a status.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SiteRegistrations, SiteView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { WebsitePage } from "./Website";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const site = {
  slug: "nova-learning",
  settings: { homeId: "p1", live: true, english: true, nav: [], footer: {} },
  pages: [
    {
      id: "e1",
      kind: "event",
      slug: "ngay-hoi",
      title: { vi: "Ngày hội mở cửa", en: "Open day" },
      status: "published",
      version: 1,
      updatedBy: "Sam",
      updatedAt: "2026-12-31T01:00:00Z",
      home: false,
      categoryId: null,
      postDate: null,
      pinned: false,
      event: { startsAt: "2099-01-10T02:00:00Z", capacity: 20, registered: 3, waitlist: 1 },
    },
  ],
  categories: [],
  catalog: [],
  centers: [],
  brand: { primary: null, accent: null, hasLogo: false, name: "Nova" },
  canEdit: true,
} as unknown as SiteView;

const regs: SiteRegistrations = {
  event: {
    id: "e1",
    title: { vi: "Ngày hội mở cửa", en: "" },
    startsAt: "2099-01-10T02:00:00Z",
    capacity: 20,
  },
  eraseOn: "2100-01-10",
  registrations: [
    {
      id: "r1",
      parentName: "Phụ huynh A",
      phone: "0900000001",
      email: null,
      learnerName: "Học sinh A",
      grade: "Lớp 6",
      guests: 1,
      note: null,
      status: "registered",
      leadId: "ADM-1",
      createdAt: "2026-12-30T01:00:00Z",
    },
    {
      id: "r2",
      parentName: "Phụ huynh B",
      phone: "0900000002",
      email: null,
      learnerName: "Học sinh B",
      grade: null,
      guests: 0,
      note: "Hỏi về xe đưa đón",
      status: "waitlist",
      leadId: null,
      createdAt: "2026-12-30T02:00:00Z",
    },
  ],
};

describe("Website · Events", () => {
  it("lists the event, opens its registrations and marks one as came", async () => {
    vi.spyOn(platformApi, "site").mockResolvedValue(site);
    vi.spyOn(platformApi, "siteRegistrations").mockResolvedValue(regs);
    const set = vi.spyOn(platformApi, "siteRegistrationSet").mockResolvedValue({ ok: true });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <MemoryRouter initialEntries={["/website?tab=events"]}>
            <WebsitePage />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
    const u = userEvent.setup();
    expect(await screen.findByText("Ngày hội mở cửa")).toBeTruthy();
    expect(screen.getByText(/3 đăng ký \/ 20 · 1 chờ/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Danh sách đăng ký" }));
    expect(await screen.findByText("Đã giữ 2 chỗ / 20 · tự xoá ngày 2100-01-10")).toBeTruthy();
    expect(screen.getByText("Hỏi về xe đưa đón")).toBeTruthy();
    await u.selectOptions(screen.getAllByRole("combobox", { name: "Trạng thái" })[0]!, "attended");
    expect(set).toHaveBeenCalledWith(expect.anything(), "r1", "attended");
    await u.click(screen.getByRole("button", { name: /Danh sách chờ/ }));
    expect(screen.queryByText("Học sinh A")).toBeNull();
    expect(screen.getByText("Học sinh B")).toBeTruthy();
  });
});

describe("Website · Menu (WS-6)", () => {
  const T = (vi: string, en = "") => ({ vi, en });
  const settings = {
    name: T("Nova"),
    tagline: T(""),
    primary: null,
    dark: null,
    contact: { address: T(""), phone: "", email: "", zalo: "" },
    social: { facebook: "", youtube: "", zalo: "", instagram: "", tiktok: "" },
    seo: { description: T(""), image: null },
    homeId: null,
    menu: [],
    menuCta: null,
    ctaBar: [],
    footer: T(""),
    english: true,
    live: true,
  };
  const view = (canPublish: boolean) =>
    ({ ...site, settings, pages: [], canPublish, canEdit: true }) as unknown as SiteView;
  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <MemoryRouter initialEntries={["/website?tab=menu"]}>
            <WebsitePage />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
  it("a publisher makes a mega menu with columns, a featured card and the action bar", async () => {
    vi.spyOn(platformApi, "site").mockResolvedValue(view(true));
    const save = vi.spyOn(platformApi, "siteSave").mockResolvedValue({ ok: true });
    mount();
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: /Thêm mục menu/ }));
    await u.type(screen.getAllByRole("textbox", { name: /^Tên/ })[0]!, "Học thuật");
    await u.click(screen.getByRole("button", { name: "Mega menu" }));
    expect(screen.getAllByRole("textbox", { name: /Tiêu đề cột/ })).toHaveLength(2);
    await u.type(screen.getAllByRole("textbox", { name: /Tiêu đề cột/ })[0]!, "Chương trình");
    await u.selectOptions(screen.getByRole("combobox", { name: "Thẻ nổi bật bên phải" }), "news");
    await u.click(screen.getByRole("button", { name: /Thêm nút$/ }));
    await u.click(screen.getByRole("button", { name: "Lưu" }));
    const sent = save.mock.calls[0]![1];
    expect(sent.menu[0]).toMatchObject({
      label: { vi: "Học thuật" },
      style: "mega",
      feature: { kind: "news" },
    });
    expect(sent.menu[0]!.columns).toHaveLength(2);
    expect(sent.menu[0]!.columns[0]!.title.vi).toBe("Chương trình");
    expect(sent.ctaBar).toEqual([
      { label: { vi: "Tư vấn", en: "Enquire" }, href: "", icon: "chat" },
    ]);
  });
  it("a writer only reads the menu", async () => {
    vi.spyOn(platformApi, "site").mockResolvedValue(view(false));
    mount();
    expect(
      await screen.findByText("Chỉ người có quyền Duyệt & công bố website mới đổi được phần này."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Lưu" })).toBeNull();
    expect(screen.getByRole("button", { name: /Thêm mục menu/ }).matches(":disabled")).toBe(true);
  });
});

describe("Website · Templates and style (WS-7)", () => {
  const T = (vi: string, en = "") => ({ vi, en });
  const settings = {
    name: T("Nova"),
    tagline: T(""),
    primary: null,
    dark: null,
    contact: { address: T(""), phone: "", email: "", zalo: "" },
    social: { facebook: "", youtube: "", zalo: "", instagram: "", tiktok: "" },
    seo: { description: T(""), image: null },
    homeId: null,
    menu: [],
    menuCta: null,
    ctaBar: [],
    theme: { preset: null, font: "system", radius: "soft", header: "light" },
    footer: T(""),
    english: true,
    live: true,
  };
  const view = (canPublish: boolean) =>
    ({ ...site, settings, pages: [], canPublish, canEdit: true }) as unknown as SiteView;
  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <MemoryRouter initialEntries={["/website?tab=templates"]}>
            <WebsitePage />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
  it("a publisher adds a template with its menu and style, then switches the style", async () => {
    vi.spyOn(platformApi, "site").mockResolvedValue(view(true));
    const apply = vi
      .spyOn(platformApi, "siteTemplateApply")
      .mockResolvedValue({ ok: true, pages: [{ id: "a", slug: "trang-chu" }], homeId: "a" });
    const save = vi.spyOn(platformApi, "siteSave").mockResolvedValue({ ok: true });
    mount();
    const u = userEvent.setup();
    await u.click((await screen.findAllByRole("button", { name: "Dùng mẫu này" }))[0]!);
    expect(screen.getByRole("checkbox", { name: /Thay luôn menu/ })).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Tạo 6 trang nháp" }));
    expect(apply).toHaveBeenCalledWith(expect.anything(), "k12-bilingual", {
      menu: true,
      style: true,
    });
    expect(await screen.findByText(/Đã tạo 1 trang nháp/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: /Học thuật/ }));
    await u.click(screen.getByRole("button", { name: "Lưu phong cách" }));
    expect(save.mock.calls[0]![1]).toMatchObject({
      primary: "#1f4e8c",
      dark: "#0d2240",
      theme: { preset: "academic", font: "serif", radius: "square", header: "dark" },
      menu: [],
    });
  });
  it("a writer adds pages only and reads the style", async () => {
    vi.spyOn(platformApi, "site").mockResolvedValue(view(false));
    const apply = vi
      .spyOn(platformApi, "siteTemplateApply")
      .mockResolvedValue({ ok: true, pages: [], homeId: null });
    mount();
    const u = userEvent.setup();
    await u.click((await screen.findAllByRole("button", { name: "Dùng mẫu này" }))[4]!);
    expect(screen.queryByRole("checkbox", { name: /Thay luôn menu/ })).toBeNull();
    await u.click(screen.getByRole("button", { name: "Tạo 5 trang nháp" }));
    expect(apply).toHaveBeenCalledWith(expect.anything(), "preschool", {
      menu: false,
      style: false,
    });
    expect(screen.queryByRole("button", { name: "Lưu phong cách" })).toBeNull();
    expect(screen.getByRole("button", { name: /Học thuật/ }).matches(":disabled")).toBe(true);
  });
});

describe("Website · Import from WordPress (WS-9, WS-9b)", () => {
  const job = (status: "running" | "done", imported: number) => ({
    source: "https://wp.example",
    lang: "vi" as const,
    status,
    total: 7,
    imported,
    images: 2,
    skipped: 1,
    imageMode: "covers" as const,
    warnings: [{ what: "https://wp.example/up/missing.png", reason: "http_404" }],
    startedBy: "Sam",
    startedAt: "2026-12-31T07:00:00Z",
  });
  it("checks the site, imports step by step, shows the 301 table", async () => {
    vi.spyOn(platformApi, "site").mockResolvedValue({ ...site, pages: [] } as unknown as SiteView);
    vi.spyOn(platformApi, "siteWp").mockResolvedValue({ job: null, redirects: [], slug: "nova" });
    vi.spyOn(platformApi, "siteWpCheck").mockResolvedValue({
      ok: true,
      name: "SNA cũ",
      source: "https://wp.example",
      posts: 9,
      drive: true,
      categories: [
        { id: 3, name: "Tin tức (vi)", count: 4 },
        { id: 4, name: "News", count: 3 },
        { id: 5, name: "소식", count: 2 },
        { id: 9, name: "Uncategorized", count: 1 },
      ],
    });
    const start = vi
      .spyOn(platformApi, "siteWpStart")
      .mockResolvedValue({ ok: true, job: job("running", 0), redirects: [], slug: "nova" });
    const step = vi
      .spyOn(platformApi, "siteWpStep")
      .mockResolvedValueOnce({ ok: true, job: job("running", 5), redirects: [], slug: "nova" })
      .mockResolvedValueOnce({
        ok: true,
        job: job("done", 7),
        slug: "nova",
        redirects: [
          {
            from: "/2024/05/le-khai-giang",
            kind: "post",
            title: "Lễ khai giảng",
            to: "/s/nova/tin-tuc/le-khai-giang",
          },
          { from: "/2024/05/bai-1", kind: "post", title: "Bài 1", to: null },
        ],
      });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <MemoryRouter initialEntries={["/website?tab=wordpress"]}>
            <WebsitePage />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
    const u = userEvent.setup();
    await u.type(
      await screen.findByRole("textbox", { name: /Địa chỉ website WordPress/ }),
      "wp.example",
    );
    await u.click(screen.getByRole("button", { name: "Kiểm tra" }));
    expect(await screen.findByText(/SNA cũ · 9 bài · 4 chuyên mục/)).toBeTruthy();
    // Korean and "Uncategorized" are left out by default; the language mark is taken off the name
    expect((screen.getByRole("checkbox", { name: "소식" }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(
      (screen.getByRole("checkbox", { name: "Uncategorized" }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(
      (
        screen.getByRole("combobox", {
          name: "Chuyên mục OGC cho Tin tức (vi)",
        }) as HTMLInputElement
      ).value,
    ).toBe("Tin tức");
    // "News" goes to the same OGC category
    const news = screen.getByRole("combobox", { name: "Chuyên mục OGC cho News" });
    await u.clear(news);
    await u.type(news, "Tin tức");
    expect(screen.getByText("→ 1 chuyên mục OGC · khoảng 7 bài")).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Ảnh của bài" }) as HTMLSelectElement).value).toBe(
      "covers",
    );
    await u.click(
      screen.getByRole("button", { name: "Nhập bài của 2 chuyên mục ở trạng thái nháp" }),
    );
    expect(start).toHaveBeenCalledWith(expect.anything(), {
      url: "https://wp.example",
      lang: "vi",
      images: "covers",
      categories: [
        { id: 3, target: "Tin tức" },
        { id: 4, target: "Tin tức" },
      ],
    });
    expect(await screen.findByText("Đã nhập xong")).toBeTruthy();
    expect(step).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/7\/7 bài · 2 ảnh · 1 bài ngôn ngữ khác đã bỏ qua/)).toBeTruthy();
    expect(screen.getByText("1 mục cần xem lại")).toBeTruthy();
    expect(screen.getByText("1/2 địa chỉ đã sẵn sàng")).toBeTruthy();
    expect(screen.getByText("đang chờ: bài còn là nháp")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Apache (.htaccess)" })).toBeTruthy();
    // undo, after asking
    const undo = vi.spyOn(platformApi, "siteWpUndo").mockResolvedValue({
      ok: true,
      posts: 6,
      categories: 0,
      job: null,
      redirects: [],
      slug: "nova",
    });
    await u.click(screen.getByRole("button", { name: "Xoá các bài nháp đã nhập" }));
    expect(undo).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "Xoá bài nháp" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Đã xoá 6 bài nháp và 0 chuyên mục trống.")).toBeTruthy();
  });
});
