// OGC-ADR-055: a parent pays an invoice by bank transfer from the Tuition page.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Invoice, MyBilling } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { TuitionApiContext, type TuitionApi } from "./billingApi";
import { TuitionView } from "./TuitionView";

const inv = (over: Partial<Invoice>): Invoice => ({
  id: "I-1",
  no: "INV-2026-0001",
  centerId: "c1",
  centerName: "Anh Ngữ London — Q1",
  learnerName: "Linh N.",
  billTo: { kind: "learner", learnerId: "kid-1" },
  payerName: "Mai",
  lines: [{ feeLineId: "FL-1", description: "B1 — HK1", amountVnd: 1500000 }],
  subtotalVnd: 1500000,
  creditAppliedVnd: 0,
  totalVnd: 1500000,
  paidVnd: 0,
  balanceVnd: 1500000,
  status: "issued",
  issuedAt: "2026-12-20T00:00:00Z",
  dueDate: "2026-12-31",
  daysOverdue: 0,
  payments: [],
  voidReason: null,
  vietqr: "00020101021238540010A00000072701240006970422011009876543210208QRIBFTTA53037045407150000058 02VN62170813INV-2026-00016304ABCD".replace(" ", ""),
  ...over,
});

function renderWith(data: MyBilling) {
  const api: TuitionApi = { key: ["t"], subtitle: "", note: "", showWallet: false, getMine: async () => data };
  return render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <TuitionApiContext.Provider value={api}>
          <TuitionView />
        </TuitionApiContext.Provider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe("tuition by bank transfer", () => {
  it("shows the QR code for what is owed when the center has an account", async () => {
    renderWith({ payTo: { bankBin: "970422", accountNo: "0987654321", accountName: "ANH NGU LONDON" }, invoices: [inv({})], outstandingVnd: 1500000, walletVnd: 0 });
    await userEvent.click(await screen.findByRole("button", { name: "Thanh toán bằng chuyển khoản" }));
    expect(screen.getByRole("img", { name: "Mã VietQR thanh toán INV-2026-0001" })).toBeInTheDocument();
    expect(screen.getByText("0987654321")).toBeInTheDocument();
  });
  it("no button without an account or once paid", async () => {
    renderWith({ payTo: null, invoices: [inv({ vietqr: null })], outstandingVnd: 1500000, walletVnd: 0 });
    expect(await screen.findByText("INV-2026-0001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thanh toán bằng chuyển khoản" })).toBeNull();
  });
});
