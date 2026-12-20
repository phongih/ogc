// Automatic payment matching with SePay (OGC-ADR-054): transfers SePay reported that matched no
// unpaid invoice wait here; the platform admin assigns each to an invoice, or ignores it.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useSession } from "../App";
import { platformApi, type BankTxn } from "../client";
import { bizReason, inputClass } from "./shared";
import { vnd } from "./format";

const REASON: Record<string, string> = {
  no_invoice: "No invoice number in the transfer note",
  amount_short: "Less than the invoice amount",
  ambiguous: "More than one invoice number",
  not_payable: "The invoice was already paid",
};

function Row({ x, invoices }: { x: BankTxn; invoices: { id: string; label: string }[] }) {
  const t = useT();
  const { locale } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [pick, setPick] = useState("");
  const [error, setError] = useState<string | null>(null);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["bank-txns"] });
    void qc.invalidateQueries({ queryKey: ["business"] });
    void qc.invalidateQueries({ queryKey: ["business-invoices"] });
  };
  const assign = useMutation({ mutationFn: () => platformApi.assignBankTxn(session!, x.id, pick), onSuccess: done, onError: (e) => setError(bizReason(t, e)) });
  const ignore = useMutation({ mutationFn: () => platformApi.ignoreBankTxn(session!, x.id), onSuccess: done, onError: (e) => setError(bizReason(t, e)) });
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold tabular-nums">{vnd(x.amountVnd, locale)}</p>
        <p className="text-xs text-muted">
          {x.txnAt} · {x.gateway}
          {x.reference ? ` · ${x.reference}` : ""}
        </p>
      </div>
      <p className="break-words text-sm">“{x.content || "—"}”</p>
      {x.reason ? <p className="text-xs text-amber-ink">{t(REASON[x.reason] ?? x.reason)}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t("Invoice for this transfer")} className={`${inputClass} w-auto min-w-[14rem]`} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">{t("— choose an invoice —")}</option>
          {invoices.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </select>
        <Button type="button" className="!px-4 !py-1.5" disabled={!pick || assign.isPending} onClick={() => assign.mutate()}>
          {t("Mark paid by this transfer")}
        </Button>
        <Button variant="ghost" type="button" className="!px-4 !py-1.5" disabled={ignore.isPending} onClick={() => ignore.mutate()}>
          {t("Not an OGC payment")}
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

export function UnmatchedTransfers() {
  const t = useT();
  const { locale } = useI18n();
  const { session } = useSession();
  const txns = useQuery({ queryKey: ["bank-txns", "unmatched"], queryFn: () => platformApi.bankTxns(session!, "unmatched"), enabled: !!session });
  const open = useQuery({ queryKey: ["business-invoices", "open"], queryFn: () => platformApi.bizInvoices(session!, { status: "issued" }), enabled: !!session });
  const list = txns.data?.txns ?? [];
  if (list.length === 0) return null;
  const invoices = (open.data?.invoices ?? []).map((i) => ({ id: i.id, label: `${i.number} · ${i.customerName} · ${vnd(i.amountVnd, locale)}` }));
  return (
    <Card className="border-amber">
      <h2 className="text-lg font-bold">{t("Transfers to check ({n})", { n: list.length })}</h2>
      <p className="text-sm text-muted">{t("SePay reported these transfers, but OGC could not tell which invoice they pay.")}</p>
      <ul className="divide-y divide-border">
        {list.map((x) => (
          <Row key={x.id} x={x} invoices={invoices} />
        ))}
      </ul>
    </Card>
  );
}
