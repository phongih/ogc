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
