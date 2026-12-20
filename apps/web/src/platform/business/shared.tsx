// OGC business management (OGC-ADR-053): pieces shared by the business pages.
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useT, type T } from "../../i18n";
import { useSession } from "../App";
import { ApiError, platformApi, type CustomerStatus } from "../client";

export const BIZ_REASON: Record<string, string> = {
  not_platform_admin: "Only a platform admin can open OGC business.",
  unknown_org: "This organization is not known to OGC.",
  already_customer: "This organization is already a customer.",
  unknown_plan: "Choose an existing plan.",
  unknown_customer: "This customer no longer exists.",
  not_payable: "This invoice is already paid or void.",
  not_voidable: "Only an unpaid invoice can be voided.",
  bank_incomplete: "Choose the bank and enter the account number together.",
  bad_request: "Some fields are not valid.",
};
export const bizReason = (t: T, e: unknown) =>
  e instanceof ApiError
    ? t(BIZ_REASON[String((e.body as { error?: unknown } | null)?.error)] ?? "Request failed ({status}).", { status: e.status })
    : t("Request failed.");

export const STATUS: Record<CustomerStatus, { label: string; tone: string }> = {
  trial: { label: "Trial", tone: "bg-brand-weak text-brand-ink" },
  active: { label: "Active", tone: "bg-success-weak text-success-ink" },
  suspended: { label: "Suspended", tone: "bg-amber-weak text-amber-ink" },
  churned: { label: "Churned", tone: "bg-surface-2 text-muted" },
};
export function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{children}</span>;
}
export const inputClass =
  "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-weak";
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const t = useT();
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="font-medium">{t(label)}</span>
      {children}
      {hint ? <span className="text-xs text-muted">{t(hint)}</span> : null}
    </label>
  );
}

export function useBusiness() {
  const { session } = useSession();
  const qc = useQueryClient();
  const view = useQuery({ queryKey: ["business", session?.orgId], queryFn: () => platformApi.business(session!), enabled: !!session, retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ["business"] });
  return { session: session!, view, refresh, qc };
}

