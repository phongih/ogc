// Tuition paid by bank transfer (OGC-ADR-055), on the staff billing page: the organization's
// account (org admin), SePay connection, and transfers that wait for staff.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "../ui";
import { useT } from "../i18n";
import { useSignedIn } from "./App";
import { ApiError, platformApi, type PaymentAccount, type TuitionTxn } from "./client";
import { BANKS } from "./business/format";

const input =
  "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-weak";
const vnd = (n: number) => `${n.toLocaleString("vi-VN")} ₫`;
const REASON: Record<string, string> = {
  no_invoice: "No invoice number in the transfer note",
  ambiguous: "More than one invoice number",
  overpaid: "More than the invoice: the rest is left",
  invoice_closed: "The invoice was already paid",
};
const ERR: Record<string, string> = {
  bank_incomplete: "Choose the bank and enter the account number together.",
  secrets_key_missing: "The server cannot store keys yet (OGC_SECRETS_KEY is not set).",
  secret_too_short: "The key looks too short — copy it again from SePay.",
  more_than_transfer: "That is more than is left of the transfer.",
  invoice_closed: "That invoice is already paid or void.",
  not_open: "This transfer was already handled.",
};
const errOf = (t: (s: string, v?: Record<string, string | number>) => string, e: unknown) =>
  e instanceof ApiError ? t(ERR[String((e.body as { error?: unknown } | null)?.error)] ?? "Request failed ({status}).", { status: e.status }) : t("Request failed.");

function AccountForm({ a }: { a: PaymentAccount }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [v, setV] = useState({ bankBin: a.bankBin, accountNo: a.accountNo, accountName: a.accountName });
  const [secret, setSecret] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useMutation({
    mutationFn: (sepaySecret?: string) => platformApi.savePaymentAccount(s, { ...v, ...(sepaySecret !== undefined ? { sepaySecret } : {}) }),
    onSuccess: () => {
      setSecret("");
      setMsg({ ok: true, text: t("Saved.") });
      void qc.invalidateQueries({ queryKey: ["payment-account"] });
      void qc.invalidateQueries();
    },
    onError: (e) => setMsg({ ok: false, text: errOf(t, e) }),
  });
  const url = a.webhookPath ? `${window.location.origin}${a.webhookPath}` : null;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("Bank")}</span>
          <select className={input} value={v.bankBin} onChange={(e) => setV({ ...v, bankBin: e.target.value })}>
            <option value="">{t("— choose —")}</option>
            {BANKS.map((b) => (
              <option key={b.bin} value={b.bin}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("Account number")}</span>
          <input className={input} inputMode="numeric" maxLength={19} value={v.accountNo} onChange={(e) => setV({ ...v, accountNo: e.target.value.replace(/[^0-9A-Za-z]/g, "") })} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("Account holder")}</span>
          <input className={input} maxLength={50} value={v.accountName} onChange={(e) => setV({ ...v, accountName: e.target.value })} />
        </label>
      </div>
      <div className="flex justify-end">
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate(undefined)}>
          {t("Save the account")}
        </Button>
      </div>

      <div className="border-t border-border pt-4">
        <p className="font-semibold">{t("Automatic recording with SePay")}</p>
        <p className="text-sm text-muted">
          {a.sepayOn
            ? t("Connected: transfers with an invoice number become receipts by themselves.")
            : t("Not connected: invoices show the QR code, staff record payments by hand.")}
        </p>
        {url ? (
          <>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
              <li>{t("In my.sepay.vn, link this bank account.")}</li>
              <li>
                {t("Webhooks → add: event “Money in”, authentication HMAC-SHA256, this URL:")}{" "}
                <code className="break-all rounded bg-surface-2 px-1 text-xs">{url}</code>
              </li>
              <li>{t("Paste the webhook's secret key here.")}</li>
            </ol>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-sm">
                <span className="font-medium">{t("SePay secret key")}</span>
                <input className={input} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
              </label>
              <Button type="button" disabled={save.isPending || secret.trim().length < 16 || !a.secretsReady} onClick={() => save.mutate(secret.trim())}>
                {t(a.sepayOn ? "Replace the key" : "Connect SePay")}
              </Button>
              {a.sepayOn ? (
                <Button variant="ghost" type="button" disabled={save.isPending} onClick={() => save.mutate("")}>
                  {t("Disconnect")}
                </Button>
              ) : null}
            </div>
            {!a.secretsReady ? <p className="mt-1 text-xs text-danger">{t("The server cannot store keys yet (OGC_SECRETS_KEY is not set).")}</p> : null}
          </>
        ) : (
          <p className="mt-1 text-xs text-muted">{t("Save the account first to get the webhook address.")}</p>
        )}
      </div>
      {msg ? (
        <p role="status" className={`text-sm ${msg.ok ? "text-success-ink" : "text-danger"}`}>
          {msg.text}
        </p>
      ) : null}
    </div>
  );
}

function TxnRow({ x, invoices }: { x: TuitionTxn; invoices: { id: string; label: string; balance: number }[] }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [pick, setPick] = useState("");
  const [error, setError] = useState<string | null>(null);
  const chosen = invoices.find((i) => i.id === pick);
  const amount = chosen ? Math.min(chosen.balance, x.leftVnd) : 0;
  const done = () => void qc.invalidateQueries();
  const assign = useMutation({ mutationFn: () => platformApi.assignTuitionTxn(s, x.id, pick, amount), onSuccess: done, onError: (e) => setError(errOf(t, e)) });
  const ignore = useMutation({ mutationFn: () => platformApi.ignoreTuitionTxn(s, x.id), onSuccess: done, onError: (e) => setError(errOf(t, e)) });
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold tabular-nums">
          {vnd(x.leftVnd)}
          {x.leftVnd !== x.amountVnd ? <span className="ml-1 text-xs font-normal text-muted">{t("of {total}", { total: vnd(x.amountVnd) })}</span> : null}
        </p>
        <p className="text-xs text-muted">
          {x.txnAt} · {x.gateway}
          {x.reference ? ` · ${x.reference}` : ""}
        </p>
      </div>
      <p className="break-words text-sm">“{x.content || "—"}”</p>
      {x.reason ? (
        <p className="text-xs text-amber-ink">
          {t(REASON[x.reason] ?? x.reason)}
          {x.invoiceNo ? ` (${x.invoiceNo}${x.receiptNo ? ` · ${x.receiptNo}` : ""})` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t("Invoice for this transfer")} className={`${input} w-auto min-w-[16rem]`} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">{t("— choose an invoice —")}</option>
          {invoices.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </select>
        <Button type="button" className="!px-4 !py-1.5" disabled={!pick || amount <= 0 || assign.isPending} onClick={() => assign.mutate()}>
          {chosen ? t("Record {amount}", { amount: vnd(amount) }) : t("Record")}
        </Button>
        <Button variant="ghost" type="button" className="!px-4 !py-1.5" disabled={ignore.isPending} onClick={() => ignore.mutate()}>
          {t("Not tuition / refunded")}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function TuitionAutopay() {
  const t = useT();
  const s = useSignedIn();
  const account = useQuery({ queryKey: ["payment-account", s.orgId], queryFn: () => platformApi.paymentAccount(s), retry: false });
  const txns = useQuery({
    queryKey: ["tuition-txns", s.orgId],
    queryFn: () => platformApi.tuitionTxns(s, "unmatched"),
    enabled: !!account.data?.sepayOn,
    retry: false,
    refetchInterval: 30_000,
  });
  const invoices = useQuery({ queryKey: ["billing-invoices-open", s.orgId], queryFn: () => platformApi.invoices(s), enabled: (txns.data?.txns.length ?? 0) > 0 });
  const [open, setOpen] = useState(false);
  const a = account.data;
  if (!a) return null;
  const waiting = txns.data?.txns ?? [];
  const open_ = (invoices.data ?? [])
    .filter((i) => i.status !== "void" && i.balanceVnd > 0)
    .map((i) => ({ id: i.id, balance: i.balanceVnd, label: `${i.no} · ${i.learnerName} · ${vnd(i.balanceVnd)}` }));
  return (
    <div className="mb-4 space-y-3">
      {waiting.length ? (
        <Card className="border-amber">
          <h2 className="text-lg font-bold">{t("Transfers to check ({n})", { n: waiting.length })}</h2>
          <p className="text-sm text-muted">{t("SePay reported these transfers, but OGC could not record them by itself.")}</p>
          <ul className="divide-y divide-border">
            {waiting.map((x) => (
              <TxnRow key={x.id} x={x} invoices={open_} />
            ))}
          </ul>
        </Card>
      ) : null}
      {a.canEdit ? (
        <Card>
          <button type="button" className="flex w-full items-center justify-between gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span>
              <span className="font-semibold">{t("Bank transfers")}</span>
              <span className="ml-2 text-sm text-muted">
                {a.accountNo
                  ? `${BANKS.find((b) => b.bin === a.bankBin)?.name ?? a.bankBin} · ${a.accountNo} · ${t(a.sepayOn ? "recorded automatically" : "recorded by hand")}`
                  : t("No account yet — invoices show no QR code")}
              </span>
            </span>
            <span aria-hidden="true" className="text-muted">
              {open ? "▴" : "▾"}
            </span>
          </button>
          {open ? (
            <div className="mt-4">
              <AccountForm a={a} />
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
