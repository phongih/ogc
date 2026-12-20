// Plan & payment (OGC-ADR-058): a school's admin upgrades from the trial to a 12-month plan, or
// renews, and pays OGC's invoice by bank transfer with VietQR. SePay records the payment and the
// plan is active at once; this page watches for it.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  return (
    <div className="space-y-5">
      <PageHeader title="Plan & payment" subtitle="Choose a 12-month plan and pay by bank transfer." />
      <Card>
        <Status s={s} />
        <p className="mt-1 text-sm text-muted">
          {t("Your school now: {l} learners, {c} centers.", { l: s.usage.learners, c: s.usage.centers })}
        </p>
        {justPaid ? (
          <p role="status" className="mt-3 rounded-ogc bg-success-weak px-3 py-2 text-sm text-success-ink">
            {t("Payment received on {d}. Thank you!", { d: dayLabel(s.invoice!.paidOn, locale) })}
          </p>
        ) : null}
      </Card>

      {open ? <PayBox inv={open} /> : null}

      {!s.paymentsReady ? (
        <Card>
          <p className="text-sm">{t("Online payment is not set up yet. Please contact OGC.")}</p>
        </Card>
      ) : (
        <section>
          <h2 className="mb-2 text-lg font-bold">{t(renewing ? "Renew or change plan" : "Choose a plan")}</h2>
          {s.discountPct > 0 ? <p className="mb-3 text-sm text-muted">{t("Paying for 12 months saves {p}%.", { p: s.discountPct })}</p> : null}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {s.plans.map((p) => {
              const mine = open?.planCode === p.code;
              return (
                <Card key={p.code} className={mine ? "ring-2 ring-brand" : ""}>
                  <h3 className="text-lg font-semibold">{p.name}</h3>
                  {p.description ? <p className="mt-1 text-sm text-muted">{p.description}</p> : null}
                  <p className="mt-2 text-sm">{t("Up to {l} learners, {c} centers", { l: p.maxLearners, c: p.maxCenters })}</p>
                  <p className="mt-3 text-2xl font-bold tabular-nums">{vnd(p.annualVnd, locale)}</p>
                  <p className="text-xs text-muted">
                    {t("for 12 months")}
                    {p.annualVnd < p.fullVnd ? <span className="ml-1 line-through">{vnd(p.fullVnd, locale)}</span> : null}
                    {" · "}
                    {t("{m}/month", { m: vnd(p.monthlyVnd, locale) })}
                  </p>
                  {!p.fits ? <p className="mt-2 text-xs text-danger">{t("Smaller than what your school already uses.")}</p> : null}
                  <Button
                    className="mt-3 w-full"
                    disabled={!p.fits || checkout.isPending || mine}
                    onClick={() => {
                      setPicked(p.code);
                      checkout.mutate(p.code);
                    }}
                  >
                    {checkout.isPending && picked === p.code ? t("Preparing…") : mine ? t("Waiting for payment") : t(renewing && s.customer?.plan?.code === p.code ? "Renew for 12 months" : "Choose this plan")}
                  </Button>
                </Card>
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
