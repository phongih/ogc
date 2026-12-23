/*
 * Tuition — a guardian's (or adult learner's) own invoices, read-only (owner decisions 22/11).
 * Referral credit shows where it was applied. Payment happens at the center (demo: nothing is
 * charged or paid, no online payment). A learner under 18 sees a note: their guardian pays.
 * Shared by the demo and the Platform through `TuitionApiContext`.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Invoice, MyBilling } from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { VietQr } from "../../ui/VietQr";
import { vnd } from "../growth/format";
import { INVOICE_STATUS, InvoiceLines } from "./BillingView";
import { useTuitionApi } from "./billingApi";
import { useT } from "../../i18n";

/** Pay one invoice by bank transfer (ADR-055): the QR code for what is still owed. */
function PayByTransfer({ inv, payTo }: { inv: Invoice; payTo: NonNullable<MyBilling["payTo"]> }) {
  const t = useT();
  return (
    <div className="grid items-center gap-4 rounded-ogc border border-border p-3 sm:grid-cols-[auto_1fr]">
      <VietQr
        payload={inv.vietqr!}
        label={t("VietQR code to pay {number}", { number: inv.no })}
        className="h-48 w-48"
      />
      <dl className="space-y-1 text-sm">
        <dd className="text-muted">
          {t("Scan with any banking app; the amount and the invoice number are filled in.")}
        </dd>
        <dd>
          {t("Account number")}: <b className="tabular-nums">{payTo.accountNo}</b>
          {payTo.accountName ? <> · {payTo.accountName}</> : null}
        </dd>
        <dd>
          {t("Amount")}: <b className="tabular-nums">{vnd(inv.balanceVnd)}</b>
        </dd>
        <dd>
          {t("Transfer note")}: <b>{inv.no}</b>
        </dd>
        <dd className="pt-1 text-xs text-muted" role="status">
          {t("This page shows the payment as soon as the center receives it.")}
        </dd>
      </dl>
    </div>
  );
}

/** GU-2: `learnerId` narrows a parent's invoices to the child chosen in the header. */
export function TuitionView({ learnerId }: { learnerId?: string } = {}) {
  const t = useT();
  const api = useTuitionApi();
  const [paying, setPaying] = useState<string | null>(null);
  const q = useQuery({
    queryKey: [...api.key, "billing-mine"],
    queryFn: () => api.getMine(),
    // while a QR code is open, look for the payment every few seconds
    refetchInterval: paying ? 5000 : false,
  });
  if (q.isLoading) return <Spinner label="Loading tuition" />;
  if (q.isError)
    return <ErrorState message="Could not load tuition." onRetry={() => q.refetch()} />;
  if (!q.data)
    return (
      <EmptyState
        title="Tuition is handled by your guardian"
        hint="Invoices go to the guardian of a learner under 18."
      />
    );
  const d = {
    ...q.data,
    invoices: q.data.invoices.filter(
      (i) => !learnerId || i.billTo.kind !== "learner" || i.billTo.learnerId === learnerId,
    ),
  };
  return (
    <section className="space-y-4">
      <PageHeader title="Tuition" subtitle={api.subtitle} />
      {api.note ? <p className="text-xs text-muted">{t(api.note)}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <StatTile
          label={t("To pay")}
          value={<span data-testid="to-pay">{vnd(d.outstandingVnd)}</span>}
        />
        {api.showWallet ? (
          <StatTile
            label={t("Referral credit waiting")}
            value={vnd(d.walletVnd)}
            hint={t("applied automatically to your next invoice")}
          />
        ) : null}
      </div>
      {d.invoices.length === 0 ? (
        <EmptyState title="No invoices yet" />
      ) : (
        <ul className="space-y-2" aria-label={t("My invoices")}>
          {d.invoices.map((i) => (
            <li key={i.id}>
              <Card className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p>
                    <span className="font-medium">{i.no}</span> · {i.learnerName}{" "}
                    <span className="text-sm text-muted">· {i.centerName}</span>
                  </p>
                  <span className="flex items-center gap-3">
                    {i.daysOverdue > 0 ? (
                      <span className="text-xs text-danger">
                        {t("{n} days overdue", { n: i.daysOverdue })}
                      </span>
                    ) : null}
                    <span className="rounded-full border border-border px-2 py-0.5 text-xs">
                      {t(INVOICE_STATUS[i.status])}
                    </span>
                  </span>
                </div>
                <InvoiceLines inv={i} />
                {i.vietqr && d.payTo && i.balanceVnd > 0 ? (
                  paying === i.id ? (
                    <PayByTransfer inv={i} payTo={d.payTo} />
                  ) : (
                    <Button
                      variant="ghost"
                      type="button"
                      className="!px-4 !py-1.5"
                      onClick={() => setPaying(i.id)}
                    >
                      {t("Pay by bank transfer")}
                    </Button>
                  )
                ) : null}
                {paying === i.id && i.balanceVnd === 0 ? (
                  <p
                    role="status"
                    className="rounded-ogc bg-success-weak p-2 text-sm text-success-ink"
                  >
                    {t("Payment received — thank you.")}
                  </p>
                ) : null}
                {i.payments.length ? (
                  <p className="text-xs text-muted">
                    {t("Receipts:")}{" "}
                    {i.payments.map((p) => `${p.receiptNo} (${vnd(p.amountVnd)})`).join(", ")}
                  </p>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
