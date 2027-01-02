// UI-1: the grouped menu per role, Vietnamese by default with an English switch, and a dictionary
// whose placeholders match its keys.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, translate } from "../i18n";
import { VI } from "../i18n/vi";
import { navFor, Shell } from "./Shell";

vi.mock("./App", () => ({
  homeFor: () => "/",
  useSession: () => ({
    session: {
      grant: "g",
      expiresAt: "2099-01-01T00:00:00Z",
      orgId: "o",
      orgName: "Anh Ngữ London",
      principalId: "phong-admin",
      displayName: "Trần Quốc Phong",
      role: "staff",
      orgAdmin: true,
    },
    setSession: () => {},
  }),
}));

const labels = (s: Parameters<typeof navFor>[0]) =>
  navFor(s).flatMap((g) => g.items.map((i) => i.to));

describe("navFor", () => {
  it("staff see operations; only an org admin sees Administration", () => {
    expect(labels({ role: "staff", orgAdmin: false })).toContain("/schedule");
    expect(labels({ role: "staff", orgAdmin: false })).not.toContain("/members");
    expect(labels({ role: "staff", orgAdmin: true, iiosConsole: true })).toEqual(
      expect.arrayContaining(["/members", "/classes", "/iios", "/access"]),
    );
    // UI-6 (owner 23/12): Access moves to super admins with the IIOS console
    expect(labels({ role: "staff", orgAdmin: true })).toEqual(
      expect.arrayContaining(["/members", "/classes"]),
    );
    expect(labels({ role: "staff", orgAdmin: true })).not.toContain("/access");
    expect(labels({ role: "staff", orgAdmin: true })).not.toContain("/iios");
    expect(labels({ role: "staff", orgAdmin: true })).not.toContain("/business");
  });
  it("K12-1: a school with the K-12 package has the School pages (staff and teachers)", () => {
    expect(labels({ role: "staff", orgAdmin: false })).not.toContain("/school");
    expect(labels({ role: "staff", orgAdmin: false, k12: true })).toContain("/school");
    expect(labels({ role: "teacher", k12: true })).toContain("/school");
    expect(labels({ role: "learner", k12: true })).not.toContain("/school");
    expect(labels({ role: "guardian", k12: true })).not.toContain("/school");
  });
  it("AR-2: a narrowed staff member sees only the pages their roles allow", () => {
    const basic = labels({ role: "staff", orgAdmin: false, allowed: [] });
    expect(basic).not.toContain("/students");
    expect(basic).not.toContain("/billing");
    const finance = labels({
      role: "staff",
      orgAdmin: false,
      allowed: ["billing:manage", "students:view"],
    });
    expect(finance).toEqual(expect.arrayContaining(["/billing", "/students", "/dashboard"]));
    expect(finance).not.toContain("/admissions");
    // not narrowed: everything as before
    expect(labels({ role: "staff", orgAdmin: false })).toContain("/admissions");
  });

  it("a teacher sees teaching only", () => {
    expect(labels({ role: "teacher" })).toEqual([
      "/teaching",
      "/teach",
      "/attendance",
      "/courses",
      "/students",
      "/letters",
      "/chat",
      "/public-profile",
    ]);
  });
  it("a parent sees consent; a learner does not", () => {
    expect(labels({ role: "guardian" })).toContain("/consent");
    expect(labels({ role: "learner" })).not.toContain("/consent");
    expect(labels({ role: "learner" })).toContain("/my-courses");
  });
  it("ADR-056: the OGC Platform organization has the platform pages only", () => {
    expect(
      labels({
        role: "staff",
        orgAdmin: true,
        platformAdmin: true,
        platformOrg: true,
        iiosConsole: true,
      }),
    ).toEqual(["/platform", "/business", "/setup", "/iios"]);
  });
  it("every page is reachable for its role (nothing dropped from the old header)", () => {
    const all = new Set([
      ...labels({ role: "staff", orgAdmin: true, iiosConsole: true }),
      ...labels({ role: "teacher" }),
      ...labels({ role: "learner" }),
      ...labels({ role: "guardian" }),
    ]);
    for (const to of [
      "/schedule",
      "/makeups",
      "/workforce",
      "/admissions",
      "/billing",
      "/partners",
      "/courses",
      "/students",
      "/engine",
      "/growth",
      "/brand",
      "/home",
      "/my-makeups",
      "/tuition",
      "/my-courses",
      "/my-rewards",
      "/referrals",
      "/teaching",
      "/public-profile",
      "/letters",
      "/consent",
      "/members",
      "/classes",
      "/setup",
      "/iios",
      "/access",
    ])
      expect(all.has(to), to).toBe(true);
  });
});

describe("Shell language", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());
  const renderShell = () =>
    render(
      <I18nProvider>
        <MemoryRouter>
          <Shell>
            <p>page</p>
          </Shell>
        </MemoryRouter>
      </I18nProvider>,
    );

  it("is Vietnamese by default, switches to English, and remembers it", async () => {
    renderShell();
    const menu = screen.getAllByRole("navigation", { name: "Menu chính" })[0]!;
    expect(within(menu).getByRole("link", { name: "Thành viên" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("vi");
    await userEvent.click(screen.getAllByRole("button", { name: "EN" })[0]!);
    expect(
      within(screen.getAllByRole("navigation", { name: "Main menu" })[0]!).getByRole("link", {
        name: "Members",
      }),
    ).toBeInTheDocument();
    expect(localStorage.getItem("ogc.lang")).toBe("en");
  });

  it("the side menu is an icon rail by default; expanding shows group names and is remembered", async () => {
    renderShell();
    const rail = screen.getAllByRole("navigation", { name: "Menu chính" })[0]!;
    expect(within(rail).getByRole("link", { name: "Thành viên" })).toHaveAttribute(
      "title",
      "Thành viên",
    );
    expect(within(rail).queryByText("Quản trị")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Mở rộng menu" }));
    expect(localStorage.getItem("ogc.sidebar")).toBe("expanded");
    expect(
      within(screen.getAllByRole("navigation", { name: "Menu chính" })[0]!).getByText("Quản trị"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thu gọn menu" }));
    expect(localStorage.getItem("ogc.sidebar")).toBe("collapsed");
  });

  it("sign-out sits in the account menu behind the avatar, not next to the name", async () => {
    renderShell();
    expect(screen.queryByRole("button", { name: "Đăng xuất" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Menu tài khoản · Trần Quốc Phong" }));
    const menu = screen.getByRole("menu", { name: "Tài khoản" });
    expect(within(menu).getByRole("menuitem", { name: "Đăng xuất" })).toBeInTheDocument();
    expect(within(menu).getByRole("group", { name: "Ngôn ngữ" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens and closes the phone menu", async () => {
    renderShell();
    await userEvent.click(screen.getByRole("button", { name: "Mở menu" }));
    const dialog = screen.getByRole("dialog", { name: "Menu chính" });
    expect(within(dialog).getByText("Trần Quốc Phong")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("App launcher", () => {
  beforeEach(() => localStorage.clear());
  const renderShell = () =>
    render(
      <I18nProvider>
        <MemoryRouter>
          <Shell>
            <p>page</p>
          </Shell>
        </MemoryRouter>
      </I18nProvider>,
    );

  it("opens a panel of apps with favourites first, edits and remembers them, closes with Escape", async () => {
    renderShell();
    await userEvent.click(screen.getByRole("button", { name: "Ứng dụng" }));
    const panel = screen.getByRole("dialog", { name: "Ứng dụng" });
    const fav = within(panel).getByRole("list", { name: "Ứng dụng yêu thích" });
    expect(within(fav).getAllByRole("link")).toHaveLength(6);
    expect(within(fav).getByRole("link", { name: "Lịch học" })).toHaveAttribute(
      "href",
      "/schedule",
    );
    // every app of the member is in the panel, by group
    expect(within(panel).getByRole("link", { name: "Thành viên" })).toHaveAttribute(
      "href",
      "/members",
    );
    await userEvent.click(within(panel).getByRole("button", { name: "Sửa ứng dụng yêu thích" }));
    await userEvent.click(
      within(panel).getByRole("button", { name: "Thêm Thành viên vào yêu thích" }),
    );
    expect(JSON.parse(localStorage.getItem("ogc.launcher.favourites.staff.admin")!)).toContain(
      "/members",
    );
    await userEvent.click(
      within(panel).getAllByRole("button", { name: "Bỏ Lịch học khỏi yêu thích" })[0]!,
    );
    expect(JSON.parse(localStorage.getItem("ogc.launcher.favourites.staff.admin")!)).not.toContain(
      "/schedule",
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Ứng dụng" })).toBeNull();
  });
});

describe("dictionary", () => {
  it("keeps every {placeholder} of the key", () => {
    for (const [en, vi] of Object.entries(VI)) {
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
      expect(ph(vi), en).toBe(ph(en));
      expect(vi.trim().length, en).toBeGreaterThan(0);
    }
  });
  it("falls back to English and fills placeholders", () => {
    expect(translate("vi", "Not in the dictionary {x}", { x: 1 })).toBe("Not in the dictionary 1");
    expect(translate("vi", "I agree for {name}", { name: "An" })).toBe("Tôi đồng ý cho An");
    expect(translate("en", "Members")).toBe("Members");
  });
});
