// OGC business management (OGC-ADR-053): OGC sells to centers. Overview, customers, plans,
// invoices (VietQR) and settings — platform admins only.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { Button, Card, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { useI18n, useT } from "../../i18n";
import {
  platformApi,
  type BizCustomer,
  type BizPlan,
  type BizSettings,
  type BizView,
  type CustomerInput,
  type CustomerStatus,
} from "../client";
import { BANKS, dayLabel, monthLabel, monthShort, vnd } from "./format";
import { InvoicesTab } from "./InvoicesTab";
import { Field, Pill, STATUS, bizReason, inputClass, useBusiness } from "./shared";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "customers", label: "Customers" },
  { id: "plans", label: "Plans" },
  { id: "invoices", label: "Invoices" },
  { id: "settings", label: "Payment settings" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export function BusinessPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((x) => x.id === params.get("tab"))?.id ?? "overview") as Tab;
  const { view } = useBusiness();

  if (view.isError) return <ErrorState message={bizReason(t, view.error)} onRetry={() => void view.refetch()} />;
  if (!view.data) return <Spinner />;
  const v = view.data;
  return (
    <div className="space-y-5">
      <PageHeader title="OGC business" subtitle="Centers that use OGC: plans, invoices and revenue." />
      <div role="tablist" aria-label={t("OGC business")} className="flex flex-wrap gap-2">
        {TABS.map((x) => (
          <button
            key={x.id}
            role="tab"
            type="button"
            aria-selected={tab === x.id}
            onClick={() => setParams(x.id === "overview" ? {} : { tab: x.id })}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${
              tab === x.id ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(x.label)}
          </button>
        ))}
      </div>
      {tab === "overview" ? <Overview v={v} go={(id: Tab) => setParams({ tab: id })} /> : null}
      {tab === "customers" ? <Customers v={v} /> : null}
      {tab === "plans" ? <Plans v={v} /> : null}
      {tab === "invoices" ? <InvoicesTab v={v} /> : null}
      {tab === "settings" ? <SettingsTab v={v} /> : null}
    </div>
  );
}

// ── overview ─────────────────────────────────────────────────────────────────────────────────
function Overview({ v, go }: { v: BizView; go: (t: Tab) => void }) {
  const t = useT();
  const { locale } = useI18n();
  const r = v.report;
  const max = Math.max(1, ...r.months.map((m) => Math.max(m.invoicedVnd, m.collectedVnd)));
  const alerts: { text: string; tone: string }[] = [];
  for (const c of v.customers) {
    if (c.overLimit) alerts.push({ text: t("{name} is over its plan's limits.", { name: c.name }), tone: "text-amber-ink" });
    if (c.trialEnded) alerts.push({ text: t("{name}: the trial has ended.", { name: c.name }), tone: "text-amber-ink" });
    if (c.overdue) alerts.push({ text: t("{name} has an overdue invoice.", { name: c.name }), tone: "text-danger" });
  }
  if (v.bank?.unmatched)
    alerts.unshift({ text: t("{n} bank transfers need checking (Invoices tab).", { n: v.bank.unmatched }), tone: "text-amber-ink" });
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label={t("Monthly recurring revenue")} value={vnd(r.mrrVnd, locale)} hint={t("Plans of active customers")} />
        <StatTile label={t("Customers")} value={`${r.byStatus.active} · ${r.byStatus.trial}`} hint={t("active · on trial")} />
        <StatTile label={t("Outstanding")} value={vnd(r.outstandingVnd, locale)} hint={t("Issued, not paid yet")} />
        <StatTile label={t("Overdue")} value={vnd(r.overdueVnd, locale)} hint={t("Past the due date")} />
      </div>

      <Card>
        <h2 className="mb-1 text-lg font-bold">{t("Last 12 months")}</h2>
        <p className="mb-4 flex flex-wrap gap-4 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-brand-weak ring-1 ring-brand" /> {t("Invoiced")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-brand" /> {t("Collected")}
          </span>
        </p>
        <div className="flex h-40 items-end gap-1.5" role="img" aria-label={t("Invoiced and collected per month")}>
          {r.months.map((m) => (
            <div key={m.period} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <div className="flex h-full w-full items-end justify-center gap-0.5" title={`${monthLabel(m.period, locale)} · ${vnd(m.invoicedVnd, locale)} / ${vnd(m.collectedVnd, locale)}`}>
                <div className="w-1/2 max-w-4 rounded-t bg-brand-weak ring-1 ring-brand" style={{ height: `${(m.invoicedVnd / max) * 100}%` }} />
                <div className="w-1/2 max-w-4 rounded-t bg-brand" style={{ height: `${(m.collectedVnd / max) * 100}%` }} />
              </div>
              <span className="truncate text-[11px] text-muted">{monthShort(m.period, locale)}</span>
            </div>
          ))}
        </div>
        <table className="mt-4 w-full text-sm">
          <caption className="sr-only">{t("Last 12 months")}</caption>
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1 font-medium">{t("Month")}</th>
              <th className="py-1 text-right font-medium">{t("Invoiced")}</th>
              <th className="py-1 text-right font-medium">{t("Collected")}</th>
              <th className="py-1 text-right font-medium">{t("New")}</th>
              <th className="py-1 text-right font-medium">{t("Churned")}</th>
            </tr>
          </thead>
          <tbody>
            {r.months
              .filter((m) => m.invoicedVnd || m.collectedVnd || m.newCustomers || m.churned)
              .reverse()
              .map((m) => (
                <tr key={m.period} className="border-t border-border">
                  <td className="py-1.5">{monthLabel(m.period, locale)}</td>
                  <td className="py-1.5 text-right tabular-nums">{vnd(m.invoicedVnd, locale)}</td>
                  <td className="py-1.5 text-right tabular-nums">{vnd(m.collectedVnd, locale)}</td>
                  <td className="py-1.5 text-right tabular-nums">{m.newCustomers}</td>
                  <td className="py-1.5 text-right tabular-nums">{m.churned}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </Card>

      <Card>
        <h2 className="mb-2 text-lg font-bold">{t("Needs attention")}</h2>
        {alerts.length ? (
          <ul className="space-y-1 text-sm">
            {alerts.map((a, i) => (
              <li key={i} className={a.tone}>
                • {a.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("Nothing needs attention.")}</p>
        )}
        {v.plans.length === 0 || v.customers.length === 0 || !v.settings.accountNo ? (
          <div className="mt-4 rounded-ogc bg-surface-2 p-3 text-sm">
            <p className="font-medium">{t("Getting started")}</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-muted">
              <li className={v.plans.length ? "line-through" : ""}>
                <button type="button" className="underline" onClick={() => go("plans")}>{t("Create your plans")}</button>
              </li>
              <li className={v.customers.length ? "line-through" : ""}>
                <button type="button" className="underline" onClick={() => go("customers")}>{t("Add your customers")}</button>
              </li>
              <li className={v.settings.accountNo ? "line-through" : ""}>
                <button type="button" className="underline" onClick={() => go("settings")}>{t("Enter the bank account for VietQR")}</button>
              </li>
            </ol>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

// ── customers ────────────────────────────────────────────────────────────────────────────────
const blankCustomer = (name = ""): CustomerInput => ({
  name,
  status: "trial",
  planCode: null,
  contactName: "",
  contactPhone: "",
  contactEmail: "",
  taxCode: "",
  notes: "",
  trialEndsOn: null,
});

function CustomerForm({
  value,
  onChange,
  plans,
}: {
  value: CustomerInput;
  onChange: (v: CustomerInput) => void;
  plans: BizPlan[];
}) {
  const t = useT();
  const set = (p: Partial<CustomerInput>) => onChange({ ...value, ...p });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Name">
        <input className={inputClass} value={value.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Status">
        <select className={inputClass} value={value.status} onChange={(e) => set({ status: e.target.value as CustomerStatus })}>
          {(Object.keys(STATUS) as CustomerStatus[]).map((s) => (
            <option key={s} value={s}>
              {t(STATUS[s].label)}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Plan">
        <select className={inputClass} value={value.planCode ?? ""} onChange={(e) => set({ planCode: e.target.value || null })}>
          <option value="">{t("— none —")}</option>
          {plans.map((p) => (
            <option key={p.code} value={p.code} disabled={!p.active && p.code !== value.planCode}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Trial ends on">
        <input className={inputClass} type="date" value={value.trialEndsOn ?? ""} onChange={(e) => set({ trialEndsOn: e.target.value || null })} />
      </Field>
      <Field label="Contact person">
        <input className={inputClass} value={value.contactName} maxLength={120} onChange={(e) => set({ contactName: e.target.value })} />
      </Field>
      <Field label="Phone">
        <input className={inputClass} type="tel" value={value.contactPhone} maxLength={20} onChange={(e) => set({ contactPhone: e.target.value })} />
      </Field>
      <Field label="E-mail for invoices">
        <input className={inputClass} type="email" value={value.contactEmail} maxLength={254} onChange={(e) => set({ contactEmail: e.target.value })} />
      </Field>
      <Field label="Tax code">
        <input className={inputClass} inputMode="numeric" value={value.taxCode} maxLength={14} onChange={(e) => set({ taxCode: e.target.value })} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Notes">
          <textarea className={inputClass} rows={2} value={value.notes} maxLength={1000} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
    </div>
  );
}

function Customers({ v }: { v: BizView }) {
  const t = useT();
  const { locale } = useI18n();
  const { session, refresh } = useBusiness();
  const [adding, setAdding] = useState<null | (CustomerInput & { orgId: string; startedOn: string })>(null);
  const [editing, setEditing] = useState<null | { orgId: string; value: CustomerInput }>(null);
  const [error, setError] = useState<string | null>(null);
  const planOf = new Map(v.plans.map((p) => [p.code, p]));
  const add = useMutation({
    mutationFn: () => platformApi.addCustomer(session, adding!),
    onSuccess: () => {
      setAdding(null);
      setError(null);
      void refresh();
    },
    onError: (e) => setError(bizReason(t, e)),
  });
  const save = useMutation({
    mutationFn: () => platformApi.saveCustomer(session, editing!.orgId, editing!.value),
    onSuccess: () => {
      setEditing(null);
      setError(null);
      void refresh();
    },
    onError: (e) => setError(bizReason(t, e)),
  });
  const startAdd = () => {
    const c = v.candidates[0];
    if (c) setAdding({ ...blankCustomer(c.name ?? ""), orgId: c.orgId, startedOn: v.today });
  };
  const toInput = (c: BizCustomer): CustomerInput => ({
    name: c.name,
    status: c.status,
    planCode: c.planCode,
    contactName: c.contactName,
    contactPhone: c.contactPhone,
    contactEmail: c.contactEmail,
    taxCode: c.taxCode,
    notes: c.notes,
    trialEndsOn: c.trialEndsOn,
  });

  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="rounded-ogc bg-danger-weak p-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{t("{n} customers", { n: v.customers.length })}</p>
        <Button type="button" disabled={v.candidates.length === 0 || !!adding} onClick={startAdd}>
          + {t("Add a customer")}
        </Button>
      </div>
      {v.candidates.length === 0 && !adding ? (
        <p className="text-xs text-muted">{t("Every known organization is already a customer. New ones come from Setup → Open a new organization.")}</p>
      ) : null}

      {adding ? (
        <Card>
          <h2 className="mb-3 text-lg font-bold">{t("Add a customer")}</h2>
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            <Field label="Organization">
              <select
                className={inputClass}
                value={adding.orgId}
                onChange={(e) => {
                  const c = v.candidates.find((x) => x.orgId === e.target.value);
                  setAdding({ ...adding, orgId: e.target.value, name: c?.name ?? adding.name });
                }}
              >
                {v.candidates.map((c) => (
                  <option key={c.orgId} value={c.orgId}>
                    {(c.name ?? c.orgId.slice(0, 8)) + (c.self ? ` (${t("this organization")})` : "")}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Customer since">
              <input className={inputClass} type="date" value={adding.startedOn} onChange={(e) => setAdding({ ...adding, startedOn: e.target.value })} />
            </Field>
          </div>
          <CustomerForm value={adding} onChange={(x) => setAdding({ ...adding, ...x })} plans={v.plans} />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setAdding(null)}>
              {t("Cancel")}
            </Button>
            <Button type="button" disabled={add.isPending || adding.name.trim().length < 2} onClick={() => add.mutate()}>
              {t("Add")}
            </Button>
          </div>
        </Card>
      ) : null}

      <ul className="grid gap-3 lg:grid-cols-2">
        {v.customers.map((c) => {
          const plan = c.planCode ? planOf.get(c.planCode) : undefined;
          const open = editing?.orgId === c.orgId;
          return (
            <li key={c.orgId}>
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{c.name}</p>
                    <p className="text-xs text-muted">
                      {plan ? `${plan.name} · ${vnd(plan.priceVnd, locale)}/${t("month")}` : t("No plan")} · {t("since {when}", { when: dayLabel(c.startedOn, locale) })}
                    </p>
                  </div>
                  <Pill tone={STATUS[c.status].tone}>{t(STATUS[c.status].label)}</Pill>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-xs text-muted">{t("Learners")}</dt>
                    <dd className={c.usage && plan && c.usage.learners > plan.maxLearners ? "font-semibold text-danger" : ""}>
                      {c.usage ? `${c.usage.learners}${plan ? ` / ${plan.maxLearners}` : ""}` : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">{t("Centers")}</dt>
                    <dd className={c.usage && plan && c.usage.centers > plan.maxCenters ? "font-semibold text-danger" : ""}>
                      {c.usage ? `${c.usage.centers}${plan ? ` / ${plan.maxCenters}` : ""}` : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">{t("Outstanding")}</dt>
                    <dd className={c.overdue ? "font-semibold text-danger" : ""}>{vnd(c.outstandingVnd, locale)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">{t("Contact")}</dt>
                    <dd className="truncate">{[c.contactName, c.contactPhone].filter(Boolean).join(" · ") || "—"}</dd>
                  </div>
                </dl>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {c.overLimit ? <Pill tone="bg-amber-weak text-amber-ink">{t("Over the plan's limits")}</Pill> : null}
                  {c.trialEnded ? <Pill tone="bg-amber-weak text-amber-ink">{t("Trial ended")}</Pill> : null}
                  {c.paidUntil ? <Pill tone="bg-success-weak text-success-ink">{t("12 months paid until {d}", { d: dayLabel(c.paidUntil, locale) })}</Pill> : null}
                  {c.overdue ? <Pill tone="bg-danger-weak text-danger">{t("Overdue")}</Pill> : null}
                </div>
                {open ? (
                  <div className="mt-4 border-t border-border pt-4">
                    <CustomerForm value={editing.value} onChange={(x) => setEditing({ orgId: c.orgId, value: x })} plans={v.plans} />
                    <div className="mt-4 flex justify-end gap-2">
                      <Button variant="ghost" type="button" onClick={() => setEditing(null)}>
                        {t("Cancel")}
                      </Button>
                      <Button type="button" disabled={save.isPending || editing.value.name.trim().length < 2} onClick={() => save.mutate()}>
                        {t("Save")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="ghost" type="button" className="!px-4 !py-1.5" onClick={() => setEditing({ orgId: c.orgId, value: toInput(c) })}>
                      {t("Edit")}
                    </Button>
                    <Link
                      to={`/business?tab=invoices&customer=${c.orgId}`}
                      className="rounded-full border border-border px-4 py-1.5 text-sm font-semibold hover:bg-surface-2"
                    >
                      {t("Invoices")}
                    </Link>
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── plans ────────────────────────────────────────────────────────────────────────────────────
type PlanDraft = Omit<BizPlan, "code"> & { code: string; isNew: boolean };
const PRESET_PLANS: PlanDraft[] = [
  { code: "co-ban", name: "Cơ bản", priceVnd: 990000, maxLearners: 100, maxCenters: 1, description: "", active: true, sort: 1, isNew: true },
  { code: "chuyen-nghiep", name: "Chuyên nghiệp", priceVnd: 2490000, maxLearners: 400, maxCenters: 3, description: "", active: true, sort: 2, isNew: true },
  { code: "chuoi", name: "Chuỗi", priceVnd: 5990000, maxLearners: 2000, maxCenters: 20, description: "", active: true, sort: 3, isNew: true },
];

const planBody = (p: PlanDraft): Omit<BizPlan, "code"> => ({
  name: p.name.trim(),
  priceVnd: p.priceVnd,
  maxLearners: p.maxLearners,
  maxCenters: p.maxCenters,
  description: p.description.trim(),
  active: p.active,
  sort: p.sort,
});

function PlanEditor({ value, onChange }: { value: PlanDraft; onChange: (v: PlanDraft) => void }) {
  const set = (p: Partial<PlanDraft>) => onChange({ ...value, ...p });
  const t = useT();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Name">
        <input className={inputClass} value={value.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Code" hint="Lower-case letters, digits and dashes; cannot change later.">
        <input
          className={inputClass}
          value={value.code}
          disabled={!value.isNew}
          maxLength={32}
          onChange={(e) => set({ code: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })}
        />
      </Field>
      <Field label="Price per month (VND)">
        <input className={inputClass} type="number" min={0} step={10000} value={value.priceVnd} onChange={(e) => set({ priceVnd: Math.max(0, Math.round(Number(e.target.value))) })} />
      </Field>
      <Field label="Order on the list">
        <input className={inputClass} type="number" min={0} max={1000} value={value.sort} onChange={(e) => set({ sort: Math.max(0, Math.round(Number(e.target.value))) })} />
      </Field>
      <Field label="Learners at most">
        <input className={inputClass} type="number" min={1} value={value.maxLearners} onChange={(e) => set({ maxLearners: Math.max(1, Math.round(Number(e.target.value))) })} />
      </Field>
      <Field label="Centers at most">
        <input className={inputClass} type="number" min={1} value={value.maxCenters} onChange={(e) => set({ maxCenters: Math.max(1, Math.round(Number(e.target.value))) })} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Description">
          <input className={inputClass} value={value.description} maxLength={300} onChange={(e) => set({ description: e.target.value })} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={value.active} onChange={(e) => set({ active: e.target.checked })} />
        {t("Offered to new customers")}
      </label>
    </div>
  );
}

function Plans({ v }: { v: BizView }) {
  const t = useT();
  const { locale } = useI18n();
  const { session, refresh } = useBusiness();
  const [edit, setEdit] = useState<PlanDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (p: PlanDraft) => platformApi.savePlan(session, p.code, planBody(p)),
    onSuccess: () => {
      setEdit(null);
      setError(null);
      void refresh();
    },
    onError: (e) => setError(bizReason(t, e)),
  });
  const savePresets = useMutation({
    mutationFn: async () => {
      for (const p of PRESET_PLANS) await platformApi.savePlan(session, p.code, planBody(p));
    },
    onSettled: () => void refresh(),
  });
  const valid = (p: PlanDraft) =>
    /^[a-z0-9][a-z0-9-]{0,31}$/.test(p.code) && p.name.trim().length > 0 && (!p.isNew || !v.plans.some((x) => x.code === p.code));

  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="rounded-ogc bg-danger-weak p-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{t("Each plan has a monthly price and limits. Changing a price applies to the next invoices.")}</p>
        <div className="flex gap-2">
          {v.plans.length === 0 ? (
            <Button variant="ghost" type="button" disabled={savePresets.isPending} onClick={() => savePresets.mutate()}>
              {t("Use three suggested plans")}
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={!!edit}
            onClick={() => setEdit({ code: "", name: "", priceVnd: 0, maxLearners: 100, maxCenters: 1, description: "", active: true, sort: v.plans.length + 1, isNew: true })}
          >
            + {t("Add a plan")}
          </Button>
        </div>
      </div>
      {edit?.isNew ? (
        <Card>
          <PlanEditor value={edit} onChange={setEdit} />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setEdit(null)}>
              {t("Cancel")}
            </Button>
            <Button type="button" disabled={save.isPending || !valid(edit)} onClick={() => save.mutate(edit)}>
              {t("Save")}
            </Button>
          </div>
        </Card>
      ) : null}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {v.plans.map((p) => {
          const users = v.customers.filter((c) => c.planCode === p.code && (c.status === "active" || c.status === "trial")).length;
          const open = edit && !edit.isNew && edit.code === p.code;
          return (
            <li key={p.code}>
              <Card className={p.active ? "" : "opacity-70"}>
                {open ? (
                  <>
                    <PlanEditor value={edit} onChange={setEdit} />
                    <div className="mt-4 flex justify-end gap-2">
                      <Button variant="ghost" type="button" onClick={() => setEdit(null)}>
                        {t("Cancel")}
                      </Button>
                      <Button type="button" disabled={save.isPending || !valid(edit)} onClick={() => save.mutate(edit)}>
                        {t("Save")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-lg font-bold">{p.name}</p>
                      {!p.active ? <Pill tone="bg-surface-2 text-muted">{t("Not offered")}</Pill> : null}
                    </div>
                    <p className="mt-1 text-2xl font-bold tabular-nums">
                      {vnd(p.priceVnd, locale)}
                      <span className="text-sm font-normal text-muted">/{t("month")}</span>
                    </p>
                    <p className="mt-2 text-sm">{t("Up to {n} learners · {c} centers", { n: p.maxLearners, c: p.maxCenters })}</p>
                    {p.description ? <p className="mt-1 text-sm text-muted">{p.description}</p> : null}
                    <p className="mt-2 text-xs text-muted">{t("{n} customers on this plan", { n: users })}</p>
                    <Button variant="ghost" type="button" className="mt-3 !px-4 !py-1.5" onClick={() => setEdit({ ...p, isNew: false })}>
                      {t("Edit")}
                    </Button>
                  </>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── settings ─────────────────────────────────────────────────────────────────────────────────
function SettingsTab({ v }: { v: BizView }) {
  const t = useT();
  const { session, refresh } = useBusiness();
  const [s, setS] = useState<BizSettings>(v.settings);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useMutation({
    mutationFn: () => platformApi.saveBizSettings(session, s),
    onSuccess: () => {
      setMsg({ ok: true, text: t("Saved.") });
      void refresh();
    },
    onError: (e) => setMsg({ ok: false, text: bizReason(t, e) }),
  });
  const known = BANKS.some((b) => b.bin === s.bankBin);
  return (
    <div className="max-w-2xl space-y-4">
    <SepayCard on={!!v.bank?.sepay} />
    <Card>
      <h2 className="text-lg font-bold">{t("Where customers pay")}</h2>
      <p className="mb-4 text-sm text-muted">{t("Invoices show a VietQR code for this account; any banking app can scan it with the amount and invoice number filled in.")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Bank">
          <select className={inputClass} value={known || !s.bankBin ? s.bankBin : "other"} onChange={(e) => setS({ ...s, bankBin: e.target.value === "other" ? "" : e.target.value })}>
            <option value="">{t("— choose —")}</option>
            {BANKS.map((b) => (
              <option key={b.bin} value={b.bin}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bank code (BIN)" hint="Filled in from the bank; another bank: its 6-digit NAPAS code.">
          <input className={inputClass} inputMode="numeric" maxLength={6} value={s.bankBin} onChange={(e) => setS({ ...s, bankBin: e.target.value.replace(/\D/g, "") })} />
        </Field>
        <Field label="Account number">
          <input className={inputClass} inputMode="numeric" maxLength={19} value={s.accountNo} onChange={(e) => setS({ ...s, accountNo: e.target.value.replace(/[^0-9A-Za-z]/g, "") })} />
        </Field>
        <Field label="Account holder">
          <input className={inputClass} maxLength={50} value={s.accountName} onChange={(e) => setS({ ...s, accountName: e.target.value })} />
        </Field>
        <Field label="Invoice number prefix" hint="2–8 capital letters or digits, e.g. OGC → OGC-202612-001.">
          <input className={inputClass} maxLength={8} value={s.invoicePrefix} onChange={(e) => setS({ ...s, invoicePrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
        </Field>
        <Field label="Days to pay">
          <input className={inputClass} type="number" min={0} max={60} value={s.dueDays} onChange={(e) => setS({ ...s, dueDays: Math.min(60, Math.max(0, Math.round(Number(e.target.value)))) })} />
        </Field>
        <Field label="Discount for 12 months (%)" hint="Schools upgrade themselves: 12 × the monthly price, less this discount (0–50).">
          <input
            className={inputClass}
            type="number"
            min={0}
            max={50}
            value={s.annualDiscountPct ?? 0}
            onChange={(e) => setS({ ...s, annualDiscountPct: Math.min(50, Math.max(0, Math.round(Number(e.target.value) || 0))) })}
          />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {msg ? (
          <span role="status" className={`text-sm ${msg.ok ? "text-success-ink" : "text-danger"}`}>
            {msg.text}
          </span>
        ) : null}
        <Button type="button" disabled={save.isPending || s.invoicePrefix.length < 2} onClick={() => save.mutate()}>
          {t("Save")}
        </Button>
      </div>
    </Card>
    </div>
  );
}

/** Automatic payment matching (ADR-054): is SePay connected, and how to connect it. */
function SepayCard({ on }: { on: boolean }) {
  const t = useT();
  const url = `${window.location.origin}/v1/public/sepay/webhook`;
  const [copied, setCopied] = useState(false);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-lg font-bold">{t("Automatic payment matching (SePay)")}</h2>
        <Pill tone={on ? "bg-success-weak text-success-ink" : "bg-surface-2 text-muted"}>{t(on ? "On" : "Off")}</Pill>
      </div>
      <p className="mt-1 text-sm text-muted">
        {t("When a transfer with an invoice number arrives in the account, the invoice is marked paid by itself. Other transfers wait in the Invoices tab.")}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-ogc bg-surface-2 px-3 py-2 text-xs">{url}</code>
        <Button
          variant="ghost"
          type="button"
          className="!px-4 !py-1.5"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => setCopied(true), () => undefined);
          }}
        >
          {t(copied ? "Copied" : "Copy")}
        </Button>
      </div>
      {!on ? (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>{t("In my.sepay.vn, link the bank account above.")}</li>
          <li>{t("Webhooks → add: event “Money in”, this URL, authentication HMAC-SHA256; copy its secret key.")}</li>
          <li>{t("On the server, put the secret key in the API settings (OGC_SEPAY_SECRET) and restart the API.")}</li>
        </ol>
      ) : null}
    </Card>
  );
}
