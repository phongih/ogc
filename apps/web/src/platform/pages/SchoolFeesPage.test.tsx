// K12-4d: school fees — an admin approves a fee item proposed by another; the accountant previews
// an instalment (with a discount) and issues the invoices.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import type { SchoolFeesView } from "@ogc/contracts";
import { SchoolFeesPage } from "./SchoolFeesPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Ben",
  role: "staff" as const,
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => vi.restoreAllMocks());

const mount = () =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SchoolFeesPage />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

const item = {
  yearId: "y",
  gradeIds: [],
  category: "tuition" as const,
  period: "Học kỳ 1",
  dueDate: "2027-01-10",
  optional: false,
  signedUp: 0,
  invoiced: 0,
};
const view = (canApprove: boolean): SchoolFeesView => ({
  years: [{ id: "y", label: "2026–2027", programme: "IB" }],
  yearId: "y",
  grades: [{ id: "g6", label: "Lớp 6", number: 6 }],
  items: [
    {
      ...item,
      id: "tu",
      name: "Học phí HK1",
      amountVnd: 20_000_000,
      status: "pending",
      proposedBy: "Sam",
      mine: false,
    },
    {
      ...item,
      id: "bus",
      category: "bus",
      name: "Xe HK1",
      amountVnd: 1_000_000,
      optional: true,
      signedUp: 3,
      status: "approved",
      proposedBy: "Sam",
      mine: false,
    },
  ],
  discounts: [],
  periods: ["Học kỳ 1"],
  canPropose: true,
  canApprove,
});

describe("SchoolFeesPage", () => {
  it("lets an org admin approve a fee item someone else proposed", async () => {
    vi.spyOn(platformApi, "schoolFees").mockResolvedValue(view(true));
    const write = vi.spyOn(platformApi, "schoolFeesWrite").mockResolvedValue({ ok: true });
    mount();
    expect(await screen.findByText("Học phí HK1")).toBeTruthy();
    expect(screen.getByText(/tự chọn, 3 đăng ký/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Duyệt" }));
    expect(write).toHaveBeenCalledWith(session, "/items/tu/approve", {});
  });

  it("previews an instalment with its discount, then issues the invoices", async () => {
    vi.spyOn(platformApi, "schoolFees").mockResolvedValue(view(false));
    const plan = {
      learnerId: "l1",
      name: "Học sinh A",
      grade: "Lớp 6",
      lines: [{ itemId: "tu", name: "Học phí HK1", amountVnd: 20_000_000, discountVnd: 2_000_000 }],
      totalVnd: 18_000_000,
    };
    const write = vi
      .spyOn(platformApi, "schoolFeesWrite")
      .mockResolvedValueOnce({ ok: true, dryRun: true, invoices: [plan], created: [], held: [] })
      .mockResolvedValueOnce({
        ok: true,
        dryRun: false,
        invoices: [plan],
        created: ["INV-2027-0001"],
        held: [],
      });
    mount();
    await screen.findByText("Học phí HK1");
    expect(screen.queryByRole("button", { name: "Duyệt" })).toBeNull();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Đợt thu" }), "Học kỳ 1");
    await userEvent.click(screen.getByRole("button", { name: "Xem trước" }));
    expect(await screen.findByText(/1 hoá đơn, tổng 18\.000\.000/)).toBeTruthy();
    expect(screen.getByText(/−2\.000\.000/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Phát hành 1 hoá đơn" }));
    expect(write).toHaveBeenLastCalledWith(session, "/generate", {
      yearId: "y",
      period: "Học kỳ 1",
      dryRun: false,
    });
    expect(await screen.findByText(/Đã phát hành 1 hoá đơn/)).toBeTruthy();
  });

  it("reads a fee schedule file, checks it with the server, then proposes the new items", async () => {
    vi.spyOn(platformApi, "schoolFees").mockResolvedValue(view(false));
    const write = vi
      .spyOn(platformApi, "schoolFeesWrite")
      .mockResolvedValueOnce({ ok: true, rows: [{ status: "exists" }, { status: "new" }] })
      .mockResolvedValueOnce({
        ok: true,
        rows: [{ status: "exists" }, { status: "new" }],
        created: 1,
      } as never);
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Nhập từ Excel" }));
    const csv = [
      "Nhóm,Nội dung thu,Số tiền,Đợt thu,Hạn nộp,Khối áp dụng,Tự chọn",
      "Học phí,Học phí HK1,20000000,Học kỳ 1,10/01/2027,,",
      "Ăn uống,Ăn trưa HK1,3000000,Học kỳ 1,10/01/2027,6,Có",
    ].join("\n");
    await userEvent.upload(
      screen.getByLabelText("File biểu phí"),
      new File([csv], "bieu-phi.csv", { type: "text/csv" }),
    );
    expect(await screen.findByText("Đã có trong biểu phí")).toBeTruthy();
    expect(write).toHaveBeenCalledWith(
      session,
      "/import",
      expect.objectContaining({ dryRun: true }),
    );
    expect(write.mock.calls[0]![2]).toMatchObject({
      items: [
        { category: "tuition", gradeIds: [] },
        { category: "meal", name: "Ăn trưa HK1", gradeIds: ["g6"], optional: true },
      ],
    });
    await userEvent.click(screen.getByRole("button", { name: "Đề xuất 1 khoản thu" }));
    expect(write).toHaveBeenLastCalledWith(
      session,
      "/import",
      expect.objectContaining({ dryRun: false }),
    );
    expect(await screen.findByText(/Đã đề xuất 1 khoản thu/)).toBeTruthy();
  });

  it("lets an org admin approve every item waiting at once", async () => {
    vi.spyOn(platformApi, "schoolFees").mockResolvedValue(view(true));
    const write = vi
      .spyOn(platformApi, "schoolFeesWrite")
      .mockResolvedValue({ ok: true, approved: 1 });
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Duyệt 1 khoản đang chờ" }));
    expect(write).toHaveBeenCalledWith(session, "/approve-pending", { yearId: "y" });
  });
});
