// WS-4: the school's own domain on the Settings tab of the website.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SiteDomain, SiteDomainsView, SiteView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { DomainsCard } from "./websiteDomain";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const dom = (host: string, over: Partial<SiteDomain> = {}): SiteDomain => ({
  host,
  txt: { name: `_ogc.${host}`, value: `ogc-site-verification=tok-${host}` },
  verifiedAt: null,
  primary: false,
  createdAt: "2026-12-31T09:00:00Z",
  ...over,
});
const view = (domains: SiteDomain[]): SiteDomainsView => ({
  domains,
  target: { host: "app.ogc.eduos.vn", ips: ["34.87.8.23"] },
  slug: "nova-learning",
});
const show = (canPublish: boolean) => {
  localStorage.setItem("ogc.lang", "vi");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <DomainsCard v={{ canPublish, canEdit: true } as unknown as SiteView} />
      </I18nProvider>
    </QueryClientProvider>,
  );
};

describe("Website · own domain (WS-4)", () => {
  it("adds a domain, shows the DNS records, checks, makes it primary", async () => {
    vi.spyOn(platformApi, "siteDomains").mockResolvedValue(view([]));
    const add = vi
      .spyOn(platformApi, "siteDomainAdd")
      .mockResolvedValueOnce({ ok: false, reason: "bad_host" })
      .mockResolvedValueOnce({ ok: true, ...view([dom("sna.edu.vn")]) });
    const check = vi.spyOn(platformApi, "siteDomainCheck").mockResolvedValueOnce({
      ok: true,
      check: {
        host: "sna.edu.vn",
        txt: { ok: true, found: [] },
        dns: { ok: false, found: ["203.0.113.7"] },
      },
      ...view([dom("sna.edu.vn", { verifiedAt: "2026-12-31T09:00:00Z" })]),
    });
    const primary = vi
      .spyOn(platformApi, "siteDomainPrimary")
      .mockResolvedValueOnce({
        ok: false,
        reason: "https",
        check: {
          host: "sna.edu.vn",
          txt: { ok: true, found: [] },
          dns: { ok: true, found: ["34.87.8.23"] },
          https: { ok: false, reason: "tls" },
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        ...view([dom("sna.edu.vn", { verifiedAt: "2026-12-31T09:00:00Z", primary: true })]),
      });
    show(true);
    const u = userEvent.setup();
    expect(await screen.findByText("Chưa có tên miền riêng.")).toBeTruthy();
    expect(screen.getByText(/app\.ogc\.eduos\.vn\/s\/nova-learning/)).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "Tên miền" });
    await u.type(input, "sna");
    await u.click(screen.getByRole("button", { name: "Thêm tên miền" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Đây không phải tên miền OGC dùng được (ví dụ sna.edu.vn).",
    );
    await u.clear(input);
    await u.type(input, "sna.edu.vn");
    await u.click(screen.getByRole("button", { name: "Thêm tên miền" }));
    expect(add).toHaveBeenLastCalledWith(expect.anything(), "sna.edu.vn");
    // the records to add: TXT (proof) and A (to the server)
    expect(await screen.findByText("_ogc.sna.edu.vn")).toBeTruthy();
    expect(screen.getByText("ogc-site-verification=tok-sna.edu.vn")).toBeTruthy();
    expect(screen.getByText("34.87.8.23")).toBeTruthy();
    expect(screen.getByText("Chưa xác minh")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Đặt làm tên miền chính" })).toBeNull();
    // check: proved, not pointing yet
    await u.click(screen.getByRole("button", { name: "Kiểm tra DNS" }));
    expect(check).toHaveBeenCalledWith(expect.anything(), "sna.edu.vn");
    const res = await screen.findByRole("list", { name: "Kết quả kiểm tra" });
    expect(within(res).getByText("Đã thấy bản ghi TXT")).toBeTruthy();
    expect(within(res).getByText("Tên miền chưa trỏ về OGC")).toBeTruthy();
    expect(within(res).getByText("hiện tại: 203.0.113.7")).toBeTruthy();
    expect(screen.getByText("Đã xác minh")).toBeTruthy();
    // the HTTPS command for the server
    expect(screen.getByText("sudo ogc-add-domain sna.edu.vn")).toBeTruthy();
    // primary: refused until https works, then set
    await u.click(screen.getByRole("button", { name: "Đặt làm tên miền chính" }));
    expect(
      await screen.findByText("Tên miền chưa chạy https: máy chủ cần cấp chứng chỉ trước."),
    ).toBeTruthy();
    expect(screen.getByText("chưa có chứng chỉ HTTPS hợp lệ")).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Đặt làm tên miền chính" }));
    expect(primary).toHaveBeenLastCalledWith(expect.anything(), "sna.edu.vn", true);
    expect(await screen.findByText("Tên miền chính")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Thôi dùng làm tên miền chính" })).toBeTruthy();
  });

  it("removes after asking; read-only without the publish right", async () => {
    vi.spyOn(platformApi, "siteDomains").mockResolvedValue(view([dom("www.sna.edu.vn")]));
    const del = vi
      .spyOn(platformApi, "siteDomainDelete")
      .mockResolvedValue({ ok: true, ...view([]) });
    show(true);
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Gỡ" }));
    expect(del).not.toHaveBeenCalled();
    expect(screen.getByText("Gỡ www.sna.edu.vn?")).toBeTruthy();
    await u.click(screen.getAllByRole("button", { name: "Gỡ" })[1]!);
    expect(del).toHaveBeenCalledWith(expect.anything(), "www.sna.edu.vn");
    expect(await screen.findByText("Chưa có tên miền riêng.")).toBeTruthy();
    cleanup();
    show(false);
    expect(await screen.findByRole("link", { name: "www.sna.edu.vn" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Kiểm tra DNS" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Tên miền" })).toBeNull();
    expect(
      screen.getByText("Chỉ người có quyền Duyệt & công bố website mới thay đổi được phần này."),
    ).toBeTruthy();
  });
});
