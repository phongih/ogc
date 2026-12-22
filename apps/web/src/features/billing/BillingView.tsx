/*
 * Billing & payments for center staff (owner decisions 22/11; pattern from EduOS Billing).
 * Fee plans (staff propose, an Org Admin approves — never their own), invoices (generated once per
 * learner per fee line), recorded payments, receivables. SYNTHETIC: nothing is charged or paid.
 * The adapter decides every action; this page only reflects it.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BillingResult, FeeLine, FeeLineDraft, Invoice, PaymentMethod } from "@ogc/contracts";
import type { BillingOptions } from "./billingApi";
import { formatCenterDate } from "../../lib/centerTime";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { vnd } from "../growth/format";
import { useBillingApi } from "./billingApi";
import { useI18n, useT } from "../../i18n";

const TABS = ["Fee plans", "Invoices", "Payments", "Receivables"] as const;
type Tab = (typeof TABS)[number];

export const INVOICE_STATUS: Record<Invoice["status"], string> = {
  issued: "Issued",
  partially_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
};
const LINE_STATUS: Record<FeeLine["status"], string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  retired: "Retired",
};
const REFUSAL: Record<string, string> = {
  not_staff: "Only center staff can do this.",
  not_org_admin: "Only an Org Admin can decide fee lines.",
  own_proposal: "You proposed this line",
  not_found: "Not found.",
  invalid: "Not valid",
  invalid_step: "Not at this step",
  no_fee_line: "No approved fee line",
  access_policy: "Your access policy does not allow this.",
};
const METHOD: Record<PaymentMethod, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  card: "Card",
};

function useBillingAction() {
  const api = useBillingApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (run: () => Promise<BillingResult<object>>) => run(),
    onSuccess: () => api.onChanged(qc),
  });
}

function Refused({ r }: { r: BillingResult<object> | undefined }) {
  const t = useT();
  if (!r || r.ok) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {t(REFUSAL[r.reason] ?? r.reason)}
      {r.detail ? `: ${r.detail}` : ""}
    </p>
  );
}

// UI-7 (owner 23/12): pill tabs, money tiles on top, as the dashboard
const tabClass = (on: boolean) =>
  `whitespace-nowrap rounded-full border px-4 py-1.5 text-sm transition ${
    on ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface text-muted hover:bg-surface-2"
  }`;
const field = "rounded-ogc border border-border bg-surface px-3 py-2";

/** UI-7: what is owed and collected, always on top; a tile opens Receivables. */
function MoneyTiles({ open }: { open: () => void }) {
  const t = useT();
  const api = useBillingApi();
  const q = useQuery({
    queryKey: [...api.key, "billing-receivables"],
    queryFn: () => api.getReceivables(),
  });
  const r = q.data;
  if (!r) return null;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <button type="button" className="h-full text-left [&>*]:h-full" onClick={open}>
        <StatTile
          tone="orange"
          icon="money"
          label={t("Outstanding")}
          value={<span data-testid="outstanding">{vnd(r.outstandingVnd)}</span>}
        />
      </button>
      <button type="button" className="h-full text-left [&>*]:h-full" onClick={open}>
        <StatTile
          tone={r.overdue.length ? "red" : "green"}
          icon="clock"
          label={t("Overdue")}
          value={<span data-testid="overdue">{vnd(r.overdueVnd)}</span>}
          hint={t("{n} invoices", { n: r.overdue.length })}
        />
      </button>
      <button type="button" className="h-full text-left [&>*]:h-full" onClick={open}>
        <StatTile tone="green" icon="check" label={t("Collected")} value={vnd(r.collectedVnd)} />
      </button>
      <button type="button" className="h-full text-left [&>*]:h-full" onClick={open}>
        <StatTile tone="purple" icon="star" label={t("Referral credit applied")} value={vnd(r.creditAppliedVnd)} />
      </button>
    </div>
  );
}

export function BillingView({ settings }: { settings?: ReactNode } = {}) {
  const tr = useT();
  const api = useBillingApi();
  const [tab, setTab] = useState<Tab>("Fee plans");
  const years = useQuery({
    queryKey: [...api.key, "billing-years"],
    queryFn: () => api.years(),
  });
  if (years.isLoading) return <Spinner label="Loading billing" />;
  if (years.isError)
    return <ErrorState message="Could not load billing." onRetry={() => years.refetch()} />;
  if (!years.data) return <EmptyState title="Billing is for center staff" />;
  return (
    <section className="space-y-5">
      <PageHeader title="Billing & payments" subtitle={api.subtitle} />
      {api.note ? <p className="text-xs text-muted">{tr(api.note)}</p> : null}
      {api.Banner ? <api.Banner /> : null}
      <MoneyTiles open={() => setTab("Receivables")} />
      {settings}
      <div role="tablist" aria-label="Billing" className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={tabClass(tab === t)}
            onClick={() => setTab(t)}
          >
            {tr(t)}
          </button>
        ))}
      </div>
      {tab === "Fee plans" ? <FeePlans years={years.data} /> : null}
      {tab === "Invoices" ? <Invoices /> : null}
      {tab === "Payments" ? <Payments /> : null}
      {tab === "Receivables" ? <ReceivablesView /> : null}
      {api.back ? (
        <Link to={api.back.to} className="inline-block text-sm text-brand">
          {api.back.label}
        </Link>
      ) : null}
    </section>
  );
}

// ── Fee plans ───────────────────────────────────────────────────────────────────────────────

function FeePlans({ years }: { years: string[] }) {
  const t = useT();
  const api = useBillingApi();
  const [year, setYear] = useState(years.includes("2026-2027") ? "2026-2027" : years[0]);
  const q = useQuery({
    queryKey: [...api.key, "billing-lines", year],
    queryFn: () => api.listFeeLines(year),
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="School year">
        {years.map((y) => (
          <Button
            key={y}
            variant={y === year ? "primary" : "ghost"}
            aria-pressed={y === year}
            onClick={() => setYear(y)}
          >
            {y}
          </Button>
        ))}
      </div>
      {!q.data ? (
        <Spinner label="Loading fee lines" />
      ) : q.data.length === 0 ? (
        <EmptyState
          title={t("No fee lines for {year}", { year })}
          hint="Propose one below; an Org Admin approves it."
        />
      ) : (
        <ul className="space-y-2" aria-label="Fee lines">
          {q.data.map((l) => (
            <FeeLineCard key={l.id} line={l} />
          ))}
        </ul>
      )}
      <ProposeForm year={year} />
    </div>
  );
}

function FeeLineCard({ line: l }: { line: FeeLine }) {
  const { t, locale } = useI18n();
  const api = useBillingApi();
  const orgAdmin = api.useIsOrgAdmin();
  const act = useBillingAction();
  const [note, setNote] = useState("");
  const label = `${l.courseCode} ${l.kind} ${l.period}`;
  return (
    <li>
      <Card
        className={`space-y-2 border-l-4 ${
          l.status === "approved"
            ? "border-l-success"
            : l.status === "pending"
              ? "border-l-amber"
              : "border-l-border"
        }`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2" data-fee-line={label}>
          <p>
            <span className="font-medium">
              {l.courseCode} · {t(l.kind === "tuition" ? "Tuition" : "Materials")} · {l.period}
            </span>{" "}
            <span className="text-sm text-muted">
              · {l.centerName} · {formatCenterDate(`${l.from}T00:00:00+07:00`, locale)} →{" "}
              {formatCenterDate(`${l.to}T00:00:00+07:00`, locale)} ·{" "}
              {t("due {date}", { date: formatCenterDate(`${l.dueDate}T00:00:00+07:00`, locale) })}
            </span>
          </p>
          <span className="flex items-center gap-3">
            <span className="font-semibold">{vnd(l.amountVnd)}</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                l.status === "approved"
                  ? "bg-success-weak text-success-ink"
                  : l.status === "pending"
                    ? "bg-amber-weak text-amber-ink"
                    : "bg-surface-2 text-muted"
              }`}
            >
              {t(LINE_STATUS[l.status])}
            </span>
          </span>
        </div>
        <p className="text-xs text-muted">
          {t("Proposed by {who}", { who: l.proposedBy })}
          {l.decidedBy ? ` · ${t(`${LINE_STATUS[l.status]} by {who}`, { who: l.decidedBy })}` : ""}
          {l.note ? ` · “${l.note}”` : ""}
        </p>
        {orgAdmin && l.status === "pending" ? (
          l.mine ? (
            <p className="text-sm text-muted" role="note">
              {t("You proposed this line — another Org Admin must approve it.")}
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Button onClick={() => act.mutate(() => api.approveFeeLine(l.id))}>
                {t("Approve · {label}", { label })}
              </Button>
              <input
                aria-label={`Reason for ${label}`}
                placeholder={t("Reason")}
                className={field}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button
                variant="ghost"
                onClick={() => act.mutate(() => api.rejectFeeLine(l.id, note))}
              >
                {t("Reject · {label}", { label })}
              </Button>
            </div>
          )
        ) : null}
        {orgAdmin && l.status === "approved" ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <input
              aria-label={`Reason for ${label}`}
              placeholder={t("Reason to retire")}
              className={field}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button variant="ghost" onClick={() => act.mutate(() => api.retireFeeLine(l.id, note))}>
              {t("Retire · {label}", { label })}
            </Button>
          </div>
        ) : null}
        <Refused r={act.data} />
      </Card>
    </li>
  );
}

function ProposeForm({ year }: { year: string }) {
  const api = useBillingApi();
  const opts = useQuery({
    queryKey: [...api.key, "billing-options"],
    queryFn: () => api.options(),
  });
  if (!opts.data) return <Spinner label="Loading options" />;
  return <ProposeFormBody key={year} year={year} options={opts.data} />;
}

function ProposeFormBody({ year, options }: { year: string; options: BillingOptions }) {
  const t = useT();
  const api = useBillingApi();
  const act = useBillingAction();
  const can = api.useCanManage();
  const start = Number(year.slice(0, 4));
  const [d, setD] = useState<FeeLineDraft>({
    year,
    courseCode: options.courseCodes[0] ?? "ENG-A2",
    centerId: options.allCenters ? null : (options.centers[0]?.id ?? null),
    kind: "tuition",
    period: "Term 1",
    from: `${start}-09-01`,
    to: `${start}-11-30`,
    dueDate: `${start}-09-15`,
    amountVnd: 0,
  });
  const set = (p: Partial<FeeLineDraft>) => setD((x) => ({ ...x, ...p }));
  const input = "mt-1 block w-full rounded-ogc border border-border bg-surface px-3 py-2";
  const orgCenters = options.centers;
  const codes = options.courseCodes;
  return (
    <Card className="space-y-3">
      <h2 className="font-medium">{t("Propose a fee line · {year}", { year })}</h2>
      <p className="text-xs text-muted">
        {t("It waits for an Org Admin. Only approved lines are invoiced; an approved line is never edited — retire it and propose a new one.")}
      </p>
      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <label>
          {t("Course")}
          <select
            aria-label="Fee course"
            className={input}
            value={d.courseCode}
            onChange={(e) => set({ courseCode: e.target.value })}
          >
            {(codes.length ? codes : [d.courseCode]).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          {t("Center")}
          <select
            aria-label="Fee center"
            className={input}
            value={d.centerId ?? ""}
            onChange={(e) => set({ centerId: e.target.value || null })}
          >
            {options.allCenters ? <option value="">{t("All centers")}</option> : null}
            {orgCenters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Fee")}
          <select
            aria-label="Fee kind"
            className={input}
            value={d.kind}
            onChange={(e) => set({ kind: e.target.value as FeeLineDraft["kind"] })}
          >
            <option value="tuition">{t("Tuition")}</option>
            <option value="materials">{t("Materials")}</option>
          </select>
        </label>
        <label>
          {t("Period")}
          <input
            aria-label="Fee period"
            className={input}
            value={d.period}
            onChange={(e) => set({ period: e.target.value })}
          />
        </label>
        <label>
          {t("From")}
          <input
            aria-label="Fee from"
            type="date"
            className={input}
            value={d.from}
            onChange={(e) => set({ from: e.target.value })}
          />
        </label>
        <label>
          {t("To")}
          <input
            aria-label="Fee to"
            type="date"
            className={input}
            value={d.to}
            onChange={(e) => set({ to: e.target.value })}
          />
        </label>
        <label>
          {t("Due")}
          <input
            aria-label="Fee due"
            type="date"
            className={input}
            value={d.dueDate}
            onChange={(e) => set({ dueDate: e.target.value })}
          />
        </label>
        <label>
          {t("Amount (VND)")}
          <input
            aria-label="Fee amount"
            type="number"
            className={input}
            value={d.amountVnd || ""}
            onChange={(e) => set({ amountVnd: Number(e.target.value) })}
          />
        </label>
      </div>
      <Button disabled={!can} onClick={() => act.mutate(() => api.proposeFeeLine({ ...d, year }))}>
        {t("Propose fee line")}
      </Button>
      {act.data?.ok ? (
        <p role="status" className="text-sm">
          {t("Proposed — waiting for an Org Admin.")}
        </p>
      ) : null}
      <Refused r={act.data} />
    </Card>
  );
}

// ── Invoices ────────────────────────────────────────────────────────────────────────────────

function Invoices() {
  const t = useT();
  const api = useBillingApi();
  const q = useQuery({
    queryKey: [...api.key, "billing-invoices"],
    queryFn: () => api.listInvoices(),
  });
  const [filter, setFilter] = useState<"open" | "all">("open");
  if (!q.data) return <Spinner label="Loading invoices" />;
  const list = filter === "open" ? q.data.filter((i) => i.balanceVnd > 0) : q.data;
  return (
    <div className="space-y-4">
      <Generate />
      <div className="flex gap-2" role="group" aria-label="Invoice filter">
        <Button
          variant={filter === "open" ? "primary" : "ghost"}
          aria-pressed={filter === "open"}
          onClick={() => setFilter("open")}
        >
          {t("Open ({n})", { n: q.data.filter((i) => i.balanceVnd > 0).length })}
        </Button>
        <Button
          variant={filter === "all" ? "primary" : "ghost"}
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
        >
          {t("All ({n})", { n: q.data.length })}
        </Button>
      </div>
      {list.length === 0 ? (
        <EmptyState title="Nothing open" hint="Every invoice in your centers is paid or void." />
      ) : (
        <ul className="space-y-2" aria-label="Invoices">
          {list.map((i) => (
            <InvoiceCard key={i.id} inv={i} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Generate() {
  const t = useT();
  const api = useBillingApi();
  const can = api.useCanManage();
  const periods = useQuery({
    queryKey: [...api.key, "billing-periods"],
    queryFn: () => api.periods(),
  });
  const [pick, setPick] = useState("");
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: ({ year, period }: { year: string; period: string }) =>
      api.generateInvoices(year, period),
    onSuccess: () => api.onChanged(qc),
  });
  const list = periods.data ?? [];
  const cur = list.find((p) => p.current) ?? list[list.length - 1];
  const chosen = pick || (cur ? `${cur.year}|${cur.period}` : "");
  const r = act.data;
  return (
    <Card className="flex flex-wrap items-end gap-3 text-sm">
      <label>
        <span className="block text-xs text-muted">{t("Period (approved tuition lines)")}</span>
        <select
          aria-label="Invoice period"
          className={field}
          value={chosen}
          onChange={(e) => setPick(e.target.value)}
        >
          {list.map((p) => (
            <option key={`${p.year}|${p.period}`} value={`${p.year}|${p.period}`}>
              {p.period} {p.year}
              {p.current ? ` (${t("current")})` : ""}
            </option>
          ))}
        </select>
      </label>
      <Button
        disabled={!can || !chosen}
        onClick={() => {
          const [year, period] = chosen.split("|");
          act.mutate({ year, period });
        }}
      >
        {t("Generate invoices")}
      </Button>
      {r?.ok ? (
        <p role="status">
          {t("{created} created · {existing} already invoiced", { created: r.created, existing: r.existing })}
          {r.skippedNoLine.length ? ` · ${t("no approved line: {list}", { list: r.skippedNoLine.join(", ") })}` : ""}
        </p>
      ) : null}
      <Refused r={r} />
    </Card>
  );
}

function InvoiceCard({ inv: i }: { inv: Invoice }) {
  const t = useT();
  const api = useBillingApi();
  const act = useBillingAction();
  const can = api.useCanManage();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [why, setWhy] = useState("");
  const open = i.status === "issued" || i.status === "partially_paid";
  return (
    <li>
      <Card className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2" data-invoice={i.no}>
          <p>
            <span className="font-medium">{i.no}</span> · {i.learnerName}{" "}
            <span className="text-sm text-muted">
              · {i.centerName}
              {i.payerName ? ` · ${t("payer {name}", { name: i.payerName })}` : ` · ${t("pays at the desk")}`}
              {i.billTo.kind === "lead" ? ` · ${t("referral, first invoice")}` : ""}
            </span>
          </p>
          <span className="flex items-center gap-3">
            {i.daysOverdue > 0 ? (
              <span className="text-xs text-danger">{t("{n} days overdue", { n: i.daysOverdue })}</span>
            ) : null}
            <span className="rounded-full border border-border px-2 py-0.5 text-xs">
              {t(INVOICE_STATUS[i.status])}
            </span>
          </span>
        </div>
        <InvoiceLines inv={i} />
        {i.voidReason ? <p className="text-sm text-muted">{t("Void: {why}", { why: i.voidReason })}</p> : null}
        {can && open ? (
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <input
              aria-label={`Amount for ${i.no}`}
              type="number"
              placeholder={String(i.balanceVnd)}
              className={`w-36 ${field}`}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <select
              aria-label={`Method for ${i.no}`}
              className={field}
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
            >
              {Object.entries(METHOD).map(([k, v]) => (
                <option key={k} value={k}>
                  {t(v)}
                </option>
              ))}
            </select>
            <Button
              onClick={() =>
                act.mutate(() => api.recordPayment(i.id, Number(amount || i.balanceVnd), method))
              }
            >
              {t("Record payment · {no}", { no: i.no })}
            </Button>
            {i.paidVnd === 0 ? (
              <>
                <input
                  aria-label={`Void reason for ${i.no}`}
                  placeholder={t("Reason to void")}
                  className={field}
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                />
                <Button
                  variant="ghost"
                  onClick={() => act.mutate(() => api.voidInvoice(i.id, why))}
                >
                  {t("Void · {no}", { no: i.no })}
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
        {act.data?.ok && "receiptNo" in act.data ? (
          <p role="status" className="text-sm">
            {t("Receipt {no}", { no: String(act.data.receiptNo) })}
          </p>
        ) : null}
        <Refused r={act.data} />
      </Card>
    </li>
  );
}

export function InvoiceLines({ inv: i }: { inv: Invoice }) {
  const { t, locale } = useI18n();
  return (
    <table className="w-full text-sm">
      <tbody>
        {i.lines.map((l) => (
          <tr key={l.feeLineId}>
            <td className="py-0.5">{l.description}</td>
            <td className="py-0.5 text-right">{vnd(l.amountVnd)}</td>
          </tr>
        ))}
        {i.creditAppliedVnd > 0 ? (
          <tr>
            <td className="py-0.5">{t("Referral credit applied")}</td>
            <td className="py-0.5 text-right">−{vnd(i.creditAppliedVnd)}</td>
          </tr>
        ) : null}
        <tr className="border-t border-border font-medium">
          <td className="py-0.5">
            {t("Total · due {date}", { date: formatCenterDate(`${i.dueDate}T00:00:00+07:00`, locale) })}
          </td>
          <td className="py-0.5 text-right">{vnd(i.totalVnd)}</td>
        </tr>
        <tr className="text-muted">
          <td className="py-0.5">{t("Paid · balance")}</td>
          <td className="py-0.5 text-right" data-testid={`balance-${i.no}`}>
            {vnd(i.paidVnd)} · {vnd(i.balanceVnd)}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

// ── Payments + receivables ─────────────────────────────────────────────────────────────────

function Payments() {
  const { t, locale } = useI18n();
  const api = useBillingApi();
  const q = useQuery({
    queryKey: [...api.key, "billing-payments"],
    queryFn: () => api.listPayments(),
  });
  if (!q.data) return <Spinner label="Loading payments" />;
  if (q.data.length === 0) return <EmptyState title="No payments recorded" />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm" aria-label="Payments">
        <thead className="text-left text-xs uppercase text-muted">
          <tr>
            <th className="py-1">{t("Receipt")}</th>
            <th>{t("Invoice")}</th>
            <th>{t("Learner")}</th>
            <th>{t("Date")}</th>
            <th>{t("Method")}</th>
            <th className="text-right">{t("Amount")}</th>
            <th>{t("Recorded by")}</th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((p) => (
            <tr key={p.id} className="border-t border-border">
              <td className="py-1">{p.receiptNo}</td>
              <td>{p.invoiceNo}</td>
              <td>{p.learnerName}</td>
              <td>{formatCenterDate(p.at, locale)}</td>
              <td>{t(METHOD[p.method])}</td>
              <td className="text-right">{vnd(p.amountVnd)}</td>
              <td>{p.recordedBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function ReceivablesView() {
  const t = useT();
  const api = useBillingApi();
  const q = useQuery({
    queryKey: [...api.key, "billing-receivables"],
    queryFn: () => api.getReceivables(),
  });
  const r = q.data;
  if (!r) return <Spinner label="Loading receivables" />;
  return (
    <div className="space-y-4">
      <Card className="overflow-x-auto">
        <h2 className="mb-2 font-medium">{t("Aging by center")}</h2>
        {r.byCenter.length === 0 ? (
          <p className="text-sm text-muted">{t("Nothing owed.")}</p>
        ) : (
          <table className="w-full min-w-[520px] text-sm" aria-label="Aging by center">
            <thead className="text-left text-xs uppercase text-muted">
              <tr>
                <th className="py-1">{t("Center")}</th>
                <th className="text-right">{t("Not due")}</th>
                <th className="text-right">{t("1–30 days")}</th>
                <th className="text-right">{t("31–60 days")}</th>
                <th className="text-right">{t("Over 60 days")}</th>
              </tr>
            </thead>
            <tbody>
              {r.byCenter.map((c) => (
                <tr key={c.centerId} className="border-t border-border">
                  <td className="py-1">{c.centerName}</td>
                  <td className="text-right">{vnd(c.notDueVnd)}</td>
                  <td className="text-right">{vnd(c.d1to30Vnd)}</td>
                  <td className="text-right">{vnd(c.d31to60Vnd)}</td>
                  <td className="text-right">{vnd(c.over60Vnd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card>
        <h2 className="mb-2 font-medium">{t("Overdue invoices")}</h2>
        {r.overdue.length === 0 ? (
          <p className="text-sm text-muted">{t("None.")}</p>
        ) : (
          <ul className="space-y-1 text-sm" aria-label="Overdue invoices">
            {r.overdue.map((i) => (
              <li key={i.id} className="flex justify-between gap-2">
                <span>
                  {i.no} · {i.learnerName} · {i.centerName}
                </span>
                <span>
                  {vnd(i.balanceVnd)} · <span className="text-danger">{t("{n} days", { n: i.daysOverdue })}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">{t("Learning and attendance continue as normal.")}</p>
      </Card>
    </div>
  );
}
