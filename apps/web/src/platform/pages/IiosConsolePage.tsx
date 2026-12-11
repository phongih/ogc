/*
 * IIOS Console (OGC-ADR-045, IIOS-A1 — v0). The operator's single read-only view of the IIOS
 * boundary this deployment is bound to: whether the app is answering through the mock (staging)
 * or the real kernel, whether the dev persona login is open, and the caller's own IIOS-resolved
 * context. It is the home the operator watches during the mock→kernel cutover.
 *
 * It decides nothing (IIOS decides every request) and shows no learner data. Admin-only: a
 * non-admin caller gets 403 upstream, which the client turns into an empty state here.
 *
 * Later slices hang off this page: real sign-in (replacing the synthetic persona picker), and
 * access-policy / principal administration against the real kernel. Synthetic / staging only.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { platformApi } from "../client";
import { useSignedIn } from "../App";

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 border-b border-border last:border-0">
      <span className="text-sm text-muted">{label}</span>
      <span className="text-sm font-medium text-right break-all">{value}</span>
    </div>
  );
}

export function IiosConsolePage() {
  const s = useSignedIn();
  const q = useQuery({ queryKey: ["iios-status", s.principalId], queryFn: () => platformApi.iiosStatus(s) });

  if (q.isLoading) return <Spinner label="Reading IIOS status" />;
  if (q.isError) return <ErrorState message="Could not read IIOS status." onRetry={() => q.refetch()} />;
  const st = q.data;
  if (!st)
    return (
      <section className="space-y-6">
        <PageHeader title="IIOS Console" subtitle="Operator view · read-only" />
        <EmptyState
          title="For organization admins"
          hint="IIOS status is visible to principals that IIOS marks as administering this organization."
        />
      </section>
    );

  const kernel = st.backend === "kernel";
  const badge = kernel
    ? "bg-success-weak text-success-ink"
    : "bg-amber-weak text-amber-ink";

  return (
    <section className="space-y-7">
      <PageHeader title="IIOS Console" subtitle="Operator view · read-only — IIOS decides every request" />

      {/* The one thing an operator checks: which IIOS is answering. */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm text-muted">Bound IIOS</div>
            <div className="flex items-center gap-3">
              <span className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-semibold ${badge}`}>
                {kernel ? "Real kernel" : "Mock · staging"}
              </span>
              <span className="text-sm text-muted">grant resolve: {st.resolve}</span>
            </div>
          </div>
          <div className="text-right text-sm">
            <div className="text-muted">Dev persona login</div>
            <div className="font-medium">{st.devLogin ? "open (staging)" : "closed"}</div>
          </div>
        </div>
        {!kernel ? (
          <p className="mt-4 text-sm text-muted">
            This deployment answers through the mock IIOS on synthetic data. Running on the real kernel
            with real learners stays behind its consent and review gates — unchanged here.
          </p>
        ) : null}
      </Card>

      {/* The caller's own resolved context — what IIOS granted this session. */}
      <Card>
        <div className="mb-2 font-brand text-lg font-semibold">Your resolved context</div>
        <Field label="Organization" value={`${s.orgName}`} />
        <Field label="Org id" value={st.orgId} />
        <Field label="Principal" value={`${s.displayName} · ${st.principalId}`} />
        <Field label="Role" value={st.role} />
        <Field label="Administers org access" value={st.orgAdmin ? "yes" : "no"} />
        <Field label="Active center (narrowing)" value={st.activeCenter ?? "—"} />
      </Card>

      {/* The one place to act today: access policies, which IIOS stores and decides. */}
      <Card>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="font-brand text-lg font-semibold">Access policies</div>
            <p className="text-sm text-muted">Who may do what in this org. IIOS stores and decides; this is the editing surface.</p>
          </div>
          <Link to="/access" className="rounded-ogc bg-brand px-4 py-2 text-sm font-semibold text-brand-fg">
            Open Access
          </Link>
        </div>
      </Card>
    </section>
  );
}
