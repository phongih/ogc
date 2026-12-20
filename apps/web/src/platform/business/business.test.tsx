// OGC business management (OGC-ADR-053): the QR encoder, the overview, issuing invoices and the
// invoice page with its VietQR code.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi, type BizInvoiceDetail, type BizView } from "../client";
import { BusinessPage } from "./BusinessPage";
import { InvoicePage } from "./InvoicesTab";
import { monthLabel, nextPeriod } from "./format";
import { qrMatrix } from "../../lib/qr";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Anh Ngữ London",
  principalId: "phong-admin",
  displayName: "Phong",
  role: "staff" as const,
  orgAdmin: true,
}));
vi.mock("../App", () => ({ useSession: () => ({ session, setSession: () => {} }) }));

const view: BizView = {
  today: "2026-12-20",
  settings: { bankBin: "970436", accountNo: "0123456789", accountName: "TRAN QUOC PHONG", invoicePrefix: "OGC", dueDays: 7 },
  plans: [{ code: "pro", name: "Chuyên nghiệp", priceVnd: 2490000, maxLearners: 400, maxCenters: 3, description: "", active: true, sort: 2 }],
  customers: [
    {
      orgId: "4461fc2f-a28a-5c53-8d15-ac5c7132d088",
      name: "Super Youth",
      status: "active",
      planCode: "pro",
      contactName: "Lan",
      contactPhone: "0901",
      contactEmail: "",
      taxCode: "",
      notes: "",
      startedOn: "2026-12-01",
      trialEndsOn: null,
      churnedOn: null,
      usage: { learners: 420, centers: 1 },
      overLimit: true,
      trialEnded: false,
      outstandingVnd: 2490000,
      overdue: false,
    },
  ],
  candidates: [],
  report: {
    mrrVnd: 2490000,
    byStatus: { trial: 0, active: 1, suspended: 0, churned: 0 },
    outstandingVnd: 2490000,
    overdueVnd: 0,
    months: Array.from({ length: 12 }, (_, i) => ({
      period: `20${i < 1 ? "25-12" : `26-${String(i).padStart(2, "0")}`}`,
      invoicedVnd: i === 11 ? 2490000 : 0,
      collectedVnd: 0,
      newCustomers: i === 11 ? 1 : 0,
      churned: 0,
    })),
  },
};

function renderAt(path: string, route: string, el: ReactNode) {
  return render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={route} element={el} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("QR encoder", () => {
  it("picks the smallest version, draws the three finder patterns and is deterministic", () => {
    const m = qrMatrix("hello");
    expect(m).toHaveLength(21);
    const finder = (x0: number, y0: number) =>
      [0, 1, 2, 3, 4, 5, 6].every((d) => m[y0]![x0 + d] && m[y0 + 6]![x0 + d] && m[y0 + d]![x0] && m[y0 + d]![x0 + 6]);
    expect(finder(0, 0) && finder(14, 0) && finder(0, 14)).toBe(true);
    // timing pattern on row 6 alternates
    expect([8, 9, 10, 11, 12].map((x) => m[6]![x])).toEqual([true, false, true, false, true]);
    expect(qrMatrix("hello")).toEqual(m);
    // a VietQR payload (~120 bytes) fits version 7 (45×45) at level M
    expect(qrMatrix("0".repeat(122))).toHaveLength(45);
    expect(() => qrMatrix("x".repeat(500))).toThrow();
  });
  it("months", () => {
    expect(nextPeriod("2026-12")).toBe("2027-01");
    expect(monthLabel("2026-12", "vi-VN")).toBe("12/2026");
  });
});

describe("business page", () => {
  afterEach(() => vi.restoreAllMocks());

  it("overview: revenue figures and what needs attention", async () => {
    vi.spyOn(platformApi, "business").mockResolvedValue(view);
    renderAt("/business", "/business", <BusinessPage />);
    expect(await screen.findByRole("heading", { name: "Kinh doanh OGC" })).toBeInTheDocument();
    expect(screen.getByText("Doanh thu định kỳ hằng tháng (MRR)")).toBeInTheDocument();
    expect(screen.getByText(/Super Youth đang vượt giới hạn của gói\./)).toBeInTheDocument();
  });

  it("customers tab shows usage against the plan", async () => {
    vi.spyOn(platformApi, "business").mockResolvedValue(view);
    renderAt("/business?tab=customers", "/business", <BusinessPage />);
    expect(await screen.findByText("420 / 400")).toBeInTheDocument();
    expect(screen.getByText("Vượt giới hạn gói")).toBeInTheDocument();
  });

  it("invoices tab issues the month's invoices", async () => {
    vi.spyOn(platformApi, "business").mockResolvedValue(view);
    vi.spyOn(platformApi, "bizInvoices").mockResolvedValue({ invoices: [] });
    const issue = vi.spyOn(platformApi, "issueInvoices").mockResolvedValue({ created: 1, skipped: 0, numbers: ["OGC-202612-001"] });
    renderAt("/business?tab=invoices", "/business", <BusinessPage />);
    await userEvent.click(await screen.findByRole("button", { name: /Phát hành hoá đơn tháng/ }));
    await waitFor(() => expect(issue).toHaveBeenCalledWith(session, "2026-12"));
    expect(await screen.findByText("Đã phát hành 1 hoá đơn.")).toBeInTheDocument();
  });
});

describe("SePay", () => {
  afterEach(() => vi.restoreAllMocks());

  it("settings show how to connect while it is off", async () => {
    vi.spyOn(platformApi, "business").mockResolvedValue({ ...view, bank: { sepay: false, unmatched: 0 } });
    renderAt("/business?tab=settings", "/business", <BusinessPage />);
    expect(await screen.findByText("Tự động ghi nhận thanh toán (SePay)")).toBeInTheDocument();
    expect(screen.getByText("Chưa bật")).toBeInTheDocument();
    expect(screen.getByText(/\/v1\/public\/sepay\/webhook$/)).toBeInTheDocument();
  });

  it("a transfer OGC could not match is assigned to an invoice", async () => {
    vi.spyOn(platformApi, "business").mockResolvedValue({ ...view, bank: { sepay: true, unmatched: 1 } });
    vi.spyOn(platformApi, "bizInvoices").mockResolvedValue({
      invoices: [
        {
          id: "i2", number: "OGC-202612-002", customerOrg: "c", customerName: "Super Youth", period: "2026-12", planCode: "pro", planName: "Pro",
          amountVnd: 990000, status: "issued", overdue: false, issuedOn: "2026-12-20", dueOn: "2026-12-27", paidOn: null, paidMethod: null, paidRef: null, voidReason: null,
        },
      ],
    });
    vi.spyOn(platformApi, "bankTxns").mockResolvedValue({
      txns: [
        { id: "t1", txnAt: "2026-12-20 16:40", gateway: "Vietcombank", amountVnd: 990000, content: "chuyen tien hoc phi", reference: "FT1", status: "unmatched", reason: "no_invoice", invoiceId: null, invoiceNumber: null },
      ],
    });
    const assign = vi.spyOn(platformApi, "assignBankTxn").mockResolvedValue({ ok: true });
    renderAt("/business?tab=invoices", "/business", <BusinessPage />);
    expect(await screen.findByRole("heading", { name: "Giao dịch cần kiểm tra (1)" })).toBeInTheDocument();
    expect(screen.getByText("Nội dung chuyển khoản không có số hoá đơn")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("option", { name: /OGC-202612-002/ })).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Hoá đơn cho giao dịch này" }), "i2");
    await userEvent.click(screen.getByRole("button", { name: "Ghi nhận đã thu bằng giao dịch này" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(session, "t1", "i2"));
  });
});

describe("invoice page", () => {
  afterEach(() => vi.restoreAllMocks());
  const inv: BizInvoiceDetail = {
    id: "i1",
    number: "OGC-202612-001",
    customerOrg: "c",
    customerName: "Super Youth",
    period: "2026-12",
    planCode: "pro",
    planName: "Chuyên nghiệp",
    amountVnd: 2490000,
    status: "issued",
    overdue: false,
    issuedOn: "2026-12-20",
    dueOn: "2026-12-27",
    paidOn: null,
    paidMethod: null,
    paidRef: null,
    voidReason: null,
    customer: { name: "Super Youth", contactName: "Lan", taxCode: "0312345678", email: "" },
    bank: { bin: "970436", accountNo: "0123456789", accountName: "TRAN QUOC PHONG" },
    vietqr: "00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA5303704540724900005802VN62180814OGC-202612-0016304ABCD",
  };

  it("shows the VietQR code and bank details, and records a payment", async () => {
    vi.spyOn(platformApi, "bizInvoice").mockResolvedValue(inv);
    const pay = vi.spyOn(platformApi, "bizPayInvoice").mockResolvedValue({ ok: true });
    renderAt("/business/invoices/i1", "/business/invoices/:id", <InvoicePage />);
    const qr = await screen.findByRole("img", { name: "Mã VietQR thanh toán OGC-202612-001" });
    expect(qr.querySelector("path")?.getAttribute("d")?.length).toBeGreaterThan(100);
    expect(screen.getByText("Vietcombank")).toBeInTheDocument();
    expect(screen.getByText("MST: 0312345678")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ghi nhận thanh toán" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Mã giao dịch ngân hàng" }), "FT26355");
    await userEvent.click(screen.getByRole("button", { name: "Ghi nhận đã thu" }));
    await waitFor(() => expect(pay).toHaveBeenCalledWith(session, "i1", expect.objectContaining({ method: "transfer", ref: "FT26355" })));
    expect(within(document.body).queryByRole("alert")).toBeNull();
  });
});
