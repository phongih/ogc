// OGC business management (OGC-ADR-053): monthly invoices, payments recorded by hand, and the
// printable invoice with its VietQR code (drawn here from the payload the API builds).
import { useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useSession } from "../App";
import { platformApi, type BizInvoice, type BizView } from "../client";
import { Field, Pill, bizReason, inputClass } from "./shared";
import { bankName, dayLabel, monthLabel, nextPeriod, vnd } from "./format";
import { qrMatrix, qrPath } from "./qr";
import { UnmatchedTransfers } from "./BankTxns";

export const INVOICE_STATUS: Record<BizInvoice["status"], { label: string; tone: string }> = {
  issued: { label: "Unpaid", tone: "bg-amber-weak text-amber-ink" },
  paid: { label: "Paid", tone: "bg-success-weak text-success-ink" },
  void: { label: "Void", tone: "bg-surface-2 text-muted" },
};
const METHOD: Record<string, string> = { transfer: "Bank transfer", cash: "Cash", other: "Other" };

export function InvoicesTab({ v }: { v: BizView }) {
  const t = useT();
  const { locale } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const customer = params.get("customer") ?? "";
  const [period, setPeriod] = useState(v.today.slice(0, 7));
  const [status, setStatus] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const list = useQuery({
    queryKey: ["business-invoices", customer, customer ? "" : period, status],
    queryFn: () => platformApi.bizInvoices(session!, { ...(customer ? { customer } : { period }), status }),
    enabled: !!session,
  });
  const issue = useMutation({
    mutationFn: () => platformApi.issueInvoices(session!, period),
    onSuccess: (r) => {
      setMsg({ ok: true, text: r.created ? t("{n} invoices issued.", { n: r.created }) : t("No new invoices: every active customer already has one for this month.") });
      void qc.invalidateQueries({ queryKey: ["business-invoices"] });
      void qc.invalidateQueries({ queryKey: ["business"] });
    },
    onError: (e) => setMsg({ ok: false, text: bizReason(t, e) }),
  });
  const activeWithPlan = v.customers.filter((c) => c.status === "active" && c.planCode).length;
  const customerName = v.customers.find((c) => c.orgId === customer)?.name;
  const rows = list.data?.invoices ?? [];
  const total = rows.filter((i) => i.status !== "void").reduce((s, i) => s + i.amountVnd, 0);

  return (
    <div className="space-y-4">
      {v.bank?.sepay ? <UnmatchedTransfers /> : null}
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          {customer ? (
            <div className="flex items-center gap-2 text-sm">
              <span>{t("Invoices of {name}", { name: customerName ?? "…" })}</span>
              <button type="button" className="text-brand-ink underline" onClick={() => setParams({ tab: "invoices" })}>
                {t("All customers")}
              </button>
            </div>
          ) : (
            <Field label="Month">
              <input className={inputClass} type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
            </Field>
          )}
          <Field label="Status">
            <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t("All")}</option>
              {(Object.keys(INVOICE_STATUS) as BizInvoice["status"][]).map((s) => (
                <option key={s} value={s}>
                  {t(INVOICE_STATUS[s].label)}
                </option>
              ))}
            </select>
          </Field>
          {!customer ? (
            <div className="ml-auto flex flex-col items-end gap-1">
              <Button type="button" disabled={issue.isPending || activeWithPlan === 0} onClick={() => issue.mutate()}>
                {t("Issue invoices for {month}", { month: monthLabel(period, locale) })}
              </Button>
              <span className="text-xs text-muted">
                {t("{n} active customers with a plan", { n: activeWithPlan })} ·{" "}
                <button type="button" className="underline" onClick={() => setPeriod(nextPeriod(period))}>
                  {t("next month")}
                </button>
              </span>
            </div>
          ) : null}
        </div>
        {msg ? (
          <p role="status" className={`mt-3 text-sm ${msg.ok ? "text-success-ink" : "text-danger"}`}>
            {msg.text}
          </p>
        ) : null}
      </Card>

      {list.isError ? <ErrorState message={bizReason(t, list.error)} onRetry={() => void list.refetch()} /> : null}
      {list.isLoading ? <Spinner /> : null}
      {list.data ? (
        rows.length === 0 ? (
          <p className="text-sm text-muted">{t("No invoices here yet.")}</p>
        ) : (
          <Card className="overflow-x-auto !p-0">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">{t("Number")}</th>
                  <th className="px-4 py-2 font-medium">{t("Customer")}</th>
                  <th className="px-4 py-2 font-medium">{t("Month")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("Amount")}</th>
                  <th className="px-4 py-2 font-medium">{t("Due")}</th>
                  <th className="px-4 py-2 font-medium">{t("Status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id} className="border-t border-border">
                    <td className="px-4 py-2">
                      <Link to={`/business/invoices/${i.id}`} className="font-medium text-brand-ink underline">
                        {i.number}
                      </Link>
                    </td>
                    <td className="px-4 py-2">{i.customerName}</td>
                    <td className="px-4 py-2">{monthLabel(i.period, locale)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{vnd(i.amountVnd, locale)}</td>
                    <td className={`px-4 py-2 ${i.overdue ? "font-semibold text-danger" : ""}`}>{dayLabel(i.dueOn, locale)}</td>
                    <td className="px-4 py-2">
                      <Pill tone={i.overdue ? "bg-danger-weak text-danger" : INVOICE_STATUS[i.status].tone}>
                        {t(i.overdue ? "Overdue" : INVOICE_STATUS[i.status].label)}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border font-semibold">
                  <td className="px-4 py-2" colSpan={3}>
                    {t("Total (without void)")}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{vnd(total, locale)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </Card>
        )
      ) : null}
    </div>
  );
}

/** A VietQR code, drawn as SVG from the payload. */
export function VietQr({ payload, label }: { payload: string; label: string }) {
  const { path, size } = useMemo(() => qrPath(qrMatrix(payload)), [payload]);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} className="h-56 w-56 rounded-ogc bg-white" shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

export function InvoicePage() {
  const t = useT();
  const { locale } = useI18n();
  const { id = "" } = useParams();
  const { session } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["business-invoice", id], queryFn: () => platformApi.bizInvoice(session!, id), enabled: !!session && !!id, retry: false });
  const [pay, setPay] = useState<{ paidOn: string; method: "transfer" | "cash" | "other"; ref: string } | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = () => {
    setPay(null);
    setVoiding(null);
    setError(null);
    void qc.invalidateQueries({ queryKey: ["business-invoice", id] });
    void qc.invalidateQueries({ queryKey: ["business-invoices"] });
    void qc.invalidateQueries({ queryKey: ["business"] });
  };
  const payM = useMutation({ mutationFn: () => platformApi.bizPayInvoice(session!, id, pay!), onSuccess: done, onError: (e) => setError(bizReason(t, e)) });
  const voidM = useMutation({ mutationFn: () => platformApi.bizVoidInvoice(session!, id, voiding!), onSuccess: done, onError: (e) => setError(bizReason(t, e)) });

  if (q.isError) return <ErrorState message={bizReason(t, q.error)} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Spinner />;
  const i = q.data;
  const s = i.overdue ? { label: "Overdue", tone: "bg-danger-weak text-danger" } : INVOICE_STATUS[i.status];
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to="/business?tab=invoices" className="text-sm text-brand-ink underline">
          ← {t("Invoices")}
        </Link>
        <Button variant="ghost" type="button" onClick={() => window.print()}>
          {t("Print")}
        </Button>
      </div>

      <Card className="print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">{t("Invoice")}</p>
            <h1 className="text-2xl font-bold">{i.number}</h1>
            <p className="text-sm text-muted">{t("OGC service for {month}", { month: monthLabel(i.period, locale) })}</p>
          </div>
          <Pill tone={s.tone}>{t(s.label)}</Pill>
        </div>

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <dl className="space-y-1 text-sm">
            <dt className="text-xs text-muted">{t("Bill to")}</dt>
            <dd className="font-semibold">{i.customer.name}</dd>
            {i.customer.taxCode ? <dd>{t("Tax code: {code}", { code: i.customer.taxCode })}</dd> : null}
            {i.customer.contactName ? <dd>{i.customer.contactName}</dd> : null}
            {i.customer.email ? <dd>{i.customer.email}</dd> : null}
          </dl>
          <dl className="space-y-1 text-sm sm:text-right">
            <dt className="text-xs text-muted">{t("Issued")}</dt>
            <dd>{dayLabel(i.issuedOn, locale)}</dd>
            <dt className="pt-1 text-xs text-muted">{t("Due")}</dt>
            <dd className={i.overdue ? "font-semibold text-danger" : ""}>{dayLabel(i.dueOn, locale)}</dd>
          </dl>
        </div>

        <table className="mt-5 w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-2 font-medium">{t("Description")}</th>
              <th className="py-2 text-right font-medium">{t("Amount")}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-border">
              <td className="py-2">{t("OGC plan {plan}, {month}", { plan: i.planName, month: monthLabel(i.period, locale) })}</td>
              <td className="py-2 text-right tabular-nums">{vnd(i.amountVnd, locale)}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr className="border-t border-border text-base font-bold">
              <td className="py-2">{t("Total")}</td>
              <td className="py-2 text-right tabular-nums">{vnd(i.amountVnd, locale)}</td>
            </tr>
          </tfoot>
        </table>

        {i.status === "issued" ? (
          <div className="mt-6 grid items-center gap-5 rounded-ogc border border-border p-4 sm:grid-cols-[auto_1fr]">
            {i.vietqr ? (
              <VietQr payload={i.vietqr} label={t("VietQR code to pay {number}", { number: i.number })} />
            ) : (
              <p className="text-sm text-muted sm:col-span-2">
                {t("Add the bank account in Payment settings to show a VietQR code.")}{" "}
                <Link to="/business?tab=settings" className="text-brand-ink underline print:hidden">
                  {t("Payment settings")}
                </Link>
              </p>
            )}
            {i.vietqr ? (
              <dl className="space-y-1 text-sm">
                <dt className="font-semibold">{t("Pay by bank transfer")}</dt>
                <dd className="text-muted">{t("Scan with any banking app; the amount and the invoice number are filled in.")}</dd>
                <dd className="pt-2">
                  {t("Bank")}: <b>{bankName(i.bank.bin)}</b>
                </dd>
                <dd>
                  {t("Account number")}: <b className="tabular-nums">{i.bank.accountNo}</b>
                </dd>
                {i.bank.accountName ? (
                  <dd>
                    {t("Account holder")}: <b>{i.bank.accountName}</b>
                  </dd>
                ) : null}
                <dd>
                  {t("Amount")}: <b className="tabular-nums">{vnd(i.amountVnd, locale)}</b>
                </dd>
                <dd>
                  {t("Transfer note")}: <b>{i.number}</b>
                </dd>
              </dl>
            ) : null}
          </div>
        ) : null}

        {i.status === "paid" ? (
          <p className="mt-5 rounded-ogc bg-success-weak p-3 text-sm text-success-ink">
            {t("Paid on {when} ({method}){ref}", {
              when: dayLabel(i.paidOn, locale),
              method: t(METHOD[i.paidMethod ?? "other"] ?? "Other"),
              ref: i.paidRef ? ` · ${i.paidRef}` : "",
            })}
          </p>
        ) : null}
        {i.status === "void" ? (
          <p className="mt-5 rounded-ogc bg-surface-2 p-3 text-sm text-muted">{t("Voided: {reason}", { reason: i.voidReason ?? "" })}</p>
        ) : null}
      </Card>

      {i.status === "issued" ? (
        <Card className="print:hidden">
          {error ? (
            <p role="alert" className="mb-3 rounded-ogc bg-danger-weak p-3 text-sm text-danger">
              {error}
            </p>
          ) : null}
          {pay ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Paid on">
                <input className={inputClass} type="date" value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} />
              </Field>
              <Field label="Method">
                <select className={inputClass} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as "transfer" })}>
                  {Object.entries(METHOD).map(([k, l]) => (
                    <option key={k} value={k}>
                      {t(l)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Bank reference">
                <input className={inputClass} maxLength={80} value={pay.ref} onChange={(e) => setPay({ ...pay, ref: e.target.value })} />
              </Field>
              <div className="flex justify-end gap-2 sm:col-span-3">
                <Button variant="ghost" type="button" onClick={() => setPay(null)}>
                  {t("Cancel")}
                </Button>
                <Button type="button" disabled={payM.isPending || !pay.paidOn} onClick={() => payM.mutate()}>
                  {t("Record the payment")}
                </Button>
              </div>
            </div>
          ) : voiding !== null ? (
            <div className="grid gap-3">
              <Field label="Why is it void?">
                <input className={inputClass} maxLength={200} value={voiding} onChange={(e) => setVoiding(e.target.value)} />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" type="button" onClick={() => setVoiding(null)}>
                  {t("Cancel")}
                </Button>
                <Button type="button" disabled={voidM.isPending || voiding.trim().length < 3} onClick={() => voidM.mutate()}>
                  {t("Void the invoice")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" type="button" onClick={() => setVoiding("")}>
                {t("Void…")}
              </Button>
              <Button type="button" onClick={() => setPay({ paidOn: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10), method: "transfer", ref: "" })}>
                {t("Record a payment")}
              </Button>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
