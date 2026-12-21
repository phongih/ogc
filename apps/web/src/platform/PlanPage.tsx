// Plan & payment (OGC-ADR-058): a school's admin upgrades from the trial to a 12-month plan, or
// renews, and pays OGC's invoice by bank transfer with VietQR. SePay records the payment and the
// plan is active at once; this page watches for it.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Button, Card, ErrorState, PageHeader, Spinner } from "../ui";
import { VietQr } from "../ui/VietQr";
import { useI18n, useT } from "../i18n";
import { useSession } from "./App";
import { ApiError, platformApi, type MySubscription } from "./client";
import { bankName, dayLabel, vnd } from "./business/format";

const REASON: Record<string, string> = {
  over_limit: "This plan is smaller than what your school already uses.",
  payments_not_ready: "Online payment is not set up yet. Please contact OGC.",
  not_customer: "Your school is not on OGC's customer list yet. Please contact OGC.",
  not_open: "Your account is paused. Please contact OGC.",
  invoice_this_month: "Your school already has an OGC invoice this month. Please contact OGC to change plans.",
  unknown_plan: "This plan is no longer offered. Please reload the page.",
};

function Status({ s }: { s: MySubscription }) {
  const t = useT();
  const { locale } = useI18n();
  const c = s.customer!;
  const left = c.daysLeft ?? 0;
  if (c.status === "trial")
    return (
      <p className={left <= 3 ? "font-semibold text-amber-ink" : ""}>
        {left >= 0 ? t("Free trial: {n} days left (until {d}).", { n: left, d: dayLabel(c.trialEndsOn, locale) }) : t("Your free trial ended on {d}.", { d: dayLabel(c.trialEndsOn, locale) })}
      </p>
    );
  return (
    <p className={left <= 30 ? "font-semibold text-amber-ink" : ""}>
      {c.plan ? t("Plan: {p}.", { p: c.plan.name }) : null}{" "}
      {c.paidUntil ? (left >= 0 ? t("Paid until {d} ({n} days left).", { d: dayLabel(c.paidUntil, locale), n: left }) : t("Ended on {d}.", { d: dayLabel(c.paidUntil, locale) })) : null}
    </p>
  );
}

/** Line icons for the tier emblems (drawn for OGC): a seedling, a star, a crown. */
const EMBLEM = [
  "M12 20v-7M12 13c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5zM12 15c0-3.2-2.4-5.2-5.6-5.2 0 3.2 2.4 5.2 5.6 5.2z",
  "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  "M4 17.5 3 7.5l5 4 4-6.5 4 6.5 5-4-1 10zM4.5 20.5h15",
];

function Glyph({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Soft colour clouds and a few twinkles behind a card. */
function Dream({ stars = true }: { stars?: boolean }) {
  return (
    <>
      <span className="ogc-plan-cloud a -right-10 -top-12 h-40 w-40" />
      <span className="ogc-plan-cloud b -bottom-14 -left-10 h-36 w-44" />
      {stars ? (
        <svg className="pointer-events-none absolute right-5 top-16 -z-10 text-[color:var(--pb)]" width="70" height="60" viewBox="0 0 70 60" aria-hidden="true">
          {[[10, 12, 3], [48, 6, 2], [58, 34, 3.5], [26, 44, 2]].map(([x, y, r], i) => (
            <path key={i} className="ogc-plan-twinkle" style={{ animationDelay: `${i * 0.7}s`, transformOrigin: `${x}px ${y}px` }}
              d={`M${x} ${y - r * 2}Q${x} ${y} ${x + r * 2} ${y}Q${x} ${y} ${x} ${y + r * 2}Q${x} ${y} ${x - r * 2} ${y}Q${x} ${y} ${x} ${y - r * 2}z`}
              fill="currentColor" opacity="0.5" />
          ))}
        </svg>
      ) : null}
    </>
  );
}

function Meter({ label, used, max }: { label: string; used: number; max: number }) {
  const t = useT();
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div className="min-w-[9rem] flex-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-fg/80">{label}</span>
        <span className="tabular-nums text-muted">{t("{used} of {max}", { used, max })}</span>
      </div>
      <div className="ogc-plan-meter mt-1.5 h-2 overflow-hidden rounded-full">
        <span className="block h-full rounded-full" style={{ width: `${Math.max(pct, used > 0 ? 4 : 0)}%` }} />
      </div>
    </div>
  );
}

function Feature({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5 text-sm">
      <span className="ogc-plan-check inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full">
        <Glyph d="M6.5 12.5l3.5 3.5 7.5-8" size={13} />
      </span>
      {children}
    </li>
  );
}

function PayBox({ inv }: { inv: NonNullable<MySubscription["invoice"]> }) {
  const t = useT();
  const { locale } = useI18n();
  return (
    <Card className="border-2 border-brand">
      <h2 className="text-lg font-bold">{t("Pay to activate {p} for 12 months", { p: inv.planName })}</h2>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row">
        {inv.vietqr ? <VietQr payload={inv.vietqr} label={t("VietQR code to pay {number}", { number: inv.number })} className="h-52 w-52 shrink-0" /> : null}
        <dl className="space-y-1.5 text-sm">
          <div>
            <dt className="text-muted">{t("Amount")}</dt>
            <dd className="text-xl font-bold tabular-nums">{vnd(inv.amountVnd, locale)}</dd>
          </div>
          {inv.bank ? (
            <div>
              <dt className="text-muted">{t("Bank account")}</dt>
              <dd className="font-medium">
                {bankName(inv.bank.bin)} · {inv.bank.accountNo} · {inv.bank.accountName}
              </dd>
            </div>
          ) : null}
          <div>
            <dt className="text-muted">{t("Transfer note (required)")}</dt>
            <dd className="font-mono text-base font-semibold">{inv.number}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("Due")}</dt>
            <dd>{dayLabel(inv.dueOn, locale)}</dd>
          </div>
        </dl>
      </div>
      <p className="mt-3 flex items-center gap-2 text-sm text-muted">
        <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-brand" />
        {t("Scan the code with your banking app. This page updates by itself as soon as the payment arrives.")}
      </p>
    </Card>
  );
}

export function PlanPage() {
  const t = useT();
  const { locale } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["my-subscription"],
    queryFn: () => platformApi.mySubscription(session!),
    enabled: !!session,
    retry: false,
    refetchInterval: (x) => (x.state.data?.invoice?.status === "issued" ? 5_000 : false),
  });
  const [picked, setPicked] = useState<string | null>(null);
  const checkout = useMutation({
    mutationFn: (code: string) => platformApi.checkout(session!, code),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["my-subscription"] }),
  });

  if (q.isError)
    return <ErrorState message={t(q.error instanceof ApiError && q.error.status === 403 ? "Only your school's admin can open this page." : "Could not load your plan.")} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Spinner />;
  const s = q.data;
  if (!s.customer)
    return (
      <Card>
        <p className="text-sm">{t("Your school is not on OGC's customer list yet. Please contact OGC.")}</p>
      </Card>
    );
  const open = s.invoice?.status === "issued" ? s.invoice : null;
  const justPaid = s.invoice?.status === "paid" && s.invoice.paidOn && s.customer.status === "active";
  const why = checkout.error instanceof ApiError ? String((checkout.error.body as { error?: unknown } | null)?.error ?? "") : checkout.isError ? "x" : "";
  const renewing = s.customer.status === "active" && !!s.customer.paidUntil;
  const current = s.customer.plan;
  // the smallest plan that fits the school, unless it is already on a plan
  const suggested = current ? null : s.plans.filter((p) => p.fits).sort((a, b) => a.annualVnd - b.annualVnd)[0]?.code;
  return (
    <div className="space-y-5">
      <PageHeader title="Plan & payment" subtitle="Choose a 12-month plan and pay by bank transfer." />
      <section className="ogc-plan-hero relative isolate overflow-hidden rounded-ogc-lg p-5 sm:p-6">
        <Dream />
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <span className="ogc-plan-emblem inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl">
              <Glyph d={EMBLEM[Math.max(0, s.plans.findIndex((p) => p.code === current?.code)) % EMBLEM.length]} size={24} />
            </span>
            <div className="min-w-0">
              <Status s={s} />
              <p className="mt-0.5 text-sm text-muted">
                {t("Your school now: {l} learners, {c} centers.", { l: s.usage.learners, c: s.usage.centers })}
              </p>
            </div>
          </div>
          {current ? (
            <div className="flex w-full flex-wrap gap-5 sm:w-auto sm:min-w-[20rem]">
              <Meter label={t("Learners")} used={s.usage.learners} max={current.maxLearners} />
              <Meter label={t("Centers")} used={s.usage.centers} max={current.maxCenters} />
            </div>
          ) : null}
        </div>
        {justPaid ? (
          <p role="status" className="mt-4 rounded-ogc bg-success-weak px-3 py-2 text-sm text-success-ink">
            {t("Payment received on {d}. Thank you!", { d: dayLabel(s.invoice!.paidOn, locale) })}
          </p>
        ) : null}
      </section>

      {open ? <PayBox inv={open} /> : null}

      {!s.paymentsReady ? (
        <Card>
          <p className="text-sm">{t("Online payment is not set up yet. Please contact OGC.")}</p>
        </Card>
      ) : (
        <section>
          <h2 className="mb-2 text-lg font-bold">{t(renewing ? "Renew or change plan" : "Choose a plan")}</h2>
          {s.discountPct > 0 ? <p className="mb-3 text-sm text-muted">{t("Paying for 12 months saves {p}%.", { p: s.discountPct })}</p> : null}
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {s.plans.map((p, i) => {
              const mine = open?.planCode === p.code;
              const isCurrent = current?.code === p.code;
              const pick = mine || isCurrent || suggested === p.code;
              return (
                <div key={p.code} data-tier={i % 3} data-pick={pick ? "1" : undefined}
                  className="ogc-plan relative isolate flex flex-col overflow-hidden rounded-[1.5rem] p-6">
                  <Dream stars={pick} />
                  <div className="flex items-start justify-between gap-2">
                    <span className="ogc-plan-emblem inline-flex h-11 w-11 items-center justify-center rounded-2xl">
                      <Glyph d={EMBLEM[i % EMBLEM.length]} />
                    </span>
                    {isCurrent ? (
                      <span className="ogc-plan-badge rounded-full px-2.5 py-0.5 text-xs font-semibold">{t("Your plan")}</span>
                    ) : suggested === p.code ? (
                      <span className="ogc-plan-badge rounded-full px-2.5 py-0.5 text-xs font-semibold">{t("Recommended")}</span>
                    ) : null}
                  </div>
                  <h3 className="mt-4 font-brand text-xl font-semibold">{p.name}</h3>
                  {p.description ? <p className="mt-1 text-sm text-muted">{p.description}</p> : null}
                  <p className="ogc-plan-price mt-4 text-3xl font-bold tracking-tight tabular-nums">{vnd(p.annualVnd, locale)}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {t("for 12 months")}
                    {p.annualVnd < p.fullVnd ? <span className="ml-1 line-through">{vnd(p.fullVnd, locale)}</span> : null}
                    {" · "}
                    {t("{m}/month", { m: vnd(p.monthlyVnd, locale) })}
                  </p>
                  <ul className="mt-5 space-y-2.5">
                    <Feature>{t("Up to {n} learners", { n: p.maxLearners.toLocaleString(locale) })}</Feature>
                    <Feature>{t(p.maxCenters === 1 ? "1 center" : "Up to {n} centers", { n: p.maxCenters })}</Feature>
                    <Feature>{t("12 months of use")}</Feature>
                  </ul>
                  {!p.fits ? <p className="mt-4 text-xs text-danger">{t("Smaller than what your school already uses.")}</p> : null}
                  <div className="flex-1" />
                  <Button
                    className={`mt-5 w-full ${p.fits ? "ogc-plan-btn" : ""}`}
                    variant={p.fits ? "primary" : "ghost"}
                    disabled={!p.fits || checkout.isPending || mine}
                    onClick={() => {
                      setPicked(p.code);
                      checkout.mutate(p.code);
                    }}
                  >
                    {checkout.isPending && picked === p.code ? t("Preparing…") : mine ? t("Waiting for payment") : t(renewing && s.customer?.plan?.code === p.code ? "Renew for 12 months" : "Choose this plan")}
                  </Button>
                </div>
              );
            })}
          </div>
          {s.plans.length === 0 ? <p className="text-sm text-muted">{t("No plans are offered yet. Please contact OGC.")}</p> : null}
          {why ? (
            <p role="alert" className="mt-3 rounded-ogc bg-danger-weak px-3 py-2 text-sm text-danger">
              {t(REASON[why] ?? "Could not do that. Please try again.")}
            </p>
          ) : null}
        </section>
      )}
      <p className="text-xs text-muted">{t("Nothing is locked when a plan or trial ends; OGC will contact you.")}</p>
    </div>
  );
}
