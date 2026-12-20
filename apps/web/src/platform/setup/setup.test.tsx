// Setup wizards (OGC-ADR-051): the shared checks, the center wizard end to end (draft saved, then
// opened), the organization wizard's public link, and the setup page per role.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi, type Draft, type SetupView } from "../client";
import { CenterWizardPage } from "./CenterWizard";
import { OrgWizardPage, slugLocalProblem, slugify } from "./OrgWizard";
import { SetupPage } from "./SetupPage";
import { centerInfoProblem, roomsProblem } from "./wizard";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Anh Ngữ London",
  principalId: "owner",
  displayName: "Phong",
  role: "staff" as const,
  orgAdmin: true,
}));
vi.mock("../App", () => ({ useSession: () => ({ session, setSession: () => {} }) }));

const view = (platformAdmin = false): SetupView => ({
  platformAdmin,
  drafts: [
    { id: "d0", kind: "center", step: 1, state: "draft", name: "Cơ sở Gò Vấp", updatedAt: "2026-12-20T07:00:00Z", result: null },
  ],
  centers: [{ id: "c1", name: "Anh Ngữ London — Q1", address: "1 Lê Lợi", phone: "", hours: "", openedAt: null, rooms: [] }],
  people: [
    { id: "owner", name: "Phong", role: "admin" },
    { id: "t1", name: "Johnny Tran", role: "teacher" },
  ],
  courses: [{ id: "b1", code: "B1", name: "English B1" }],
});
const draft = (kind: "center" | "org"): Draft => ({
  id: "d1",
  kind,
  step: 0,
  state: "draft",
  name: "",
  updatedAt: "2026-12-20T07:00:00Z",
  result: null,
  data: {},
  createdBy: "owner",
  submittedAt: null,
});

function renderAt(path: string, el: ReactNode, route: string) {
  return render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={route} element={el} />
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("wizard checks", () => {
  it("a public link from a Vietnamese name; reserved words and bad formats are refused", () => {
    expect(slugify("Anh Ngữ London — Đà Nẵng")).toBe("anh-ngu-london-da-nang");
    expect(slugify("  ABC  ")).toBe("abc");
    expect(slugLocalProblem("anh-ngu")).toBeNull();
    expect(slugLocalProblem("ab")).not.toBeNull();
    expect(slugLocalProblem("setup")).not.toBeNull();
  });
  it("rooms and center info", () => {
    expect(roomsProblem([{ name: "A", capacity: 10 }])).toBeNull();
    expect(roomsProblem([{ name: "", capacity: 10 }])).not.toBeNull();
    expect(roomsProblem([{ name: "A", capacity: 0 }])).not.toBeNull();
    expect(roomsProblem([{ name: "A", capacity: 5 }, { name: "a ", capacity: 5 }])).not.toBeNull();
    expect(centerInfoProblem({ name: "Q2" })).toBeNull();
    expect(centerInfoProblem({ name: "Q2" }, ["q2"])).not.toBeNull();
    expect(centerInfoProblem({ name: "Q2", phone: "abc" })).not.toBeNull();
  });
});

describe("center wizard", () => {
  afterEach(() => vi.restoreAllMocks());

  it("walks the steps, saves the draft and opens the center", async () => {
    vi.spyOn(platformApi, "setup").mockResolvedValue(view());
    vi.spyOn(platformApi, "draft").mockResolvedValue(draft("center"));
    const save = vi.spyOn(platformApi, "saveDraft").mockResolvedValue(undefined);
    const open = vi.spyOn(platformApi, "openCenter").mockResolvedValue({ ok: true, center: "ctr-1", classesQueued: 1, classesPlanned: 1 });
    renderAt("/setup/center/d1", <CenterWizardPage />, "/setup/center/:id");

    expect(await screen.findByRole("heading", { name: "Thông tin cơ sở" })).toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Tiếp" });
    expect(next).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: /Tên cơ sở/ }), "anh ngữ london — q1");
    expect(screen.getByText("Đã có cơ sở mang tên này.")).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("textbox", { name: /Tên cơ sở/ }));
    await userEvent.type(screen.getByRole("textbox", { name: /Tên cơ sở/ }), "Anh Ngữ London — Thủ Đức");
    await userEvent.click(screen.getByRole("button", { name: "Tiếp" }));

    expect(screen.getByRole("heading", { name: "Phòng học" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "+ Thêm phòng" }));
    await userEvent.click(screen.getByRole("button", { name: "Tiếp" }));

    expect(screen.getByRole("heading", { name: "Nhân sự" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Phong" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Vai trò của Phong tại cơ sở này" }), "manager");
    await userEvent.click(screen.getByRole("checkbox", { name: "Johnny Tran" }));
    await userEvent.click(screen.getByRole("button", { name: "Tiếp" }));

    expect(screen.getByRole("heading", { name: "Khoá học & lớp đầu tiên" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: /B1/ }));
    await userEvent.click(screen.getByRole("button", { name: "+ Thêm lớp" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Giáo viên" }), "t1");
    await userEvent.click(screen.getByRole("button", { name: "Tiếp" }));

    expect(screen.getByRole("heading", { name: "Xem lại & mở" })).toBeInTheDocument();
    expect(screen.getByText("Anh Ngữ London — Thủ Đức")).toBeInTheDocument();
    expect(screen.getByText("Phong · Quản lý cơ sở, Johnny Tran · Giáo viên")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mở cơ sở" }));

    await waitFor(() => expect(open).toHaveBeenCalledWith(session, "d1"));
    expect(save).toHaveBeenLastCalledWith(session, "d1", 4, {
      info: { name: "Anh Ngữ London — Thủ Đức" },
      rooms: [{ name: "Phòng 1", capacity: 12 }],
      staff: [{ id: "owner", duty: "manager" }, { id: "t1", duty: "teacher" }],
      courses: ["b1"],
      classes: [{ name: "B1 — Lớp 1", course: "b1", teacher: "t1" }],
    });
  });

  it("a submitted center shows that it is being opened", async () => {
    vi.spyOn(platformApi, "setup").mockResolvedValue(view());
    vi.spyOn(platformApi, "draft").mockResolvedValue({ ...draft("center"), state: "submitted", name: "Q2", result: { center: "ctr-1", classesQueued: 0, classesPlanned: 0 } });
    renderAt("/setup/center/d1", <CenterWizardPage />, "/setup/center/:id");
    expect(await screen.findByRole("heading", { name: "Đang mở Q2…" })).toBeInTheDocument();
  });
});

describe("organization wizard", () => {
  afterEach(() => vi.restoreAllMocks());

  it("the public link follows the name and is checked on the server", async () => {
    vi.spyOn(platformApi, "draft").mockResolvedValue(draft("org"));
    vi.spyOn(platformApi, "saveDraft").mockResolvedValue(undefined);
    const check = vi.spyOn(platformApi, "checkSlug").mockImplementation(async (_s, value) => ({ value, ok: value !== "anh-ngu-london" }));
    renderAt("/setup/org/d1", <OrgWizardPage />, "/setup/org/:id");
    await userEvent.type(await screen.findByRole("textbox", { name: /Tên tổ chức/ }), "Anh Ngữ London");
    expect(screen.getByRole("textbox", { name: /Đường dẫn công khai/ })).toHaveValue("anh-ngu-london");
    expect(await screen.findByText("Đã có người dùng")).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("textbox", { name: /Đường dẫn công khai/ }));
    await userEvent.type(screen.getByRole("textbox", { name: /Đường dẫn công khai/ }), "london-saigon");
    expect(await screen.findByText("Có thể dùng")).toBeInTheDocument();
    expect(check).toHaveBeenLastCalledWith(session, "london-saigon", "d1");
    // edited by hand: the link no longer follows the name
    await userEvent.type(screen.getByRole("textbox", { name: /Tên tổ chức/ }), " Sài Gòn");
    expect(screen.getByRole("textbox", { name: /Đường dẫn công khai/ })).toHaveValue("london-saigon");
  });
});

describe("setup page", () => {
  afterEach(() => vi.restoreAllMocks());

  it("an org admin sees centers and drafts; organizations only for a platform admin", async () => {
    vi.spyOn(platformApi, "setup").mockResolvedValue(view(false));
    const { unmount } = renderAt("/setup", <SetupPage />, "/setup");
    expect(await screen.findByText("Anh Ngữ London — Q1")).toBeInTheDocument();
    expect(screen.getByText("Cơ sở Gò Vấp")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Mở cơ sở mới" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ Mở tổ chức mới" })).toBeNull();
    unmount();
    vi.spyOn(platformApi, "setup").mockResolvedValue(view(true));
    renderAt("/setup", <SetupPage />, "/setup");
    expect(await screen.findByRole("button", { name: "+ Mở tổ chức mới" })).toBeInTheDocument();
  });

  it("starting a wizard creates a draft and opens it", async () => {
    vi.spyOn(platformApi, "setup").mockResolvedValue(view(false));
    const create = vi.spyOn(platformApi, "createDraft").mockResolvedValue({ id: "d9", kind: "center" });
    renderAt("/setup", <SetupPage />, "/setup");
    await userEvent.click(await screen.findByRole("button", { name: "+ Mở cơ sở mới" }));
    expect(create).toHaveBeenCalledWith(session, "center");
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  });
});
