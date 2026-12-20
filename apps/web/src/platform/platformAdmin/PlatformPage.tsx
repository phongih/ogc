// The OGC Platform organization (OGC-ADR-056): super admins see every school they know of, as
// counts read in each school's own scope (never a learner's or parent's data), and open one to
// help it. Read-only.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Card, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useSession } from "../App";
import { platformApi, type PlatformOrg, type PlatformSystem } from "../client";
import { STATUS, Pill } from "../business/shared";
import { dayLabel } from "../business/format";

const when = (iso: string | null, locale: string) =>
  iso ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(iso)) : "—";

function OrgDetail({ id }: { id: string }) {
  const t = useT();
  const { locale } = useI18n();
  const { session } = useSession();
  const q = useQuery({ queryKey: ["platform-org", id], queryFn: () => platformApi.platformOrg(session!, id), enabled: !!session });
  if (!q.data) return q.isError ? <p className="text-sm text-danger">{t("Could not load this organization.")}</p> : <Spinner />;
  const d = q.data;
  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">{t("Centers")}</h3>
      {d.centers.length === 0 ? <p className="text-sm text-muted">{t("No centers yet.")}</p> : null}
      <ul className="grid gap-2 sm:grid-cols-2">
        {d.centers.map((c) => (
          <li key={c.id} className="rounded-ogc border border-border p-3 text-sm">
            <p className="font-semibold">{c.name}</p>
            <p className="text-muted">{c.address || t("No address yet")}</p>
            <p className="mt-1 text-xs text-muted">
              {t("{n} classes · {r} rooms", { n: c.classes, r: c.rooms })}
              {c.openedAt ? ` · ${t("opened {when}", { when: dayLabel(c.openedAt.slice(0, 10), locale) })}` : ""}
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">{t("Read-only: OGC staff see counts and centers, never learners, parents or payments.")}</p>
    </div>
  );
}

function OrgCard({ o }: { o: PlatformOrg }) {
  const t = useT();
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const v = o.overview;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold">{o.name ?? t("Organization {id}", { id: o.orgId.slice(0, 8) })}</p>
          <p className="text-xs text-muted">{t("Last activity: {when}", { when: when(v?.lastActivity ?? null, locale) })}</p>
        </div>
        {o.customer ? <Pill tone={STATUS[o.customer.status].tone}>{t(STATUS[o.customer.status].label)}</Pill> : <Pill tone="bg-surface-2 text-muted">{t("Not a customer yet")}</Pill>}
      </div>
      {v ? (
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-sm sm:grid-cols-6">
          {(
            [
              ["Centers", v.centers],
              ["Classes", v.classes],
              ["Courses", v.courses],
              ["Teachers", v.teachers],
              ["Learners", v.learners],
              ["Staff", v.staff],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="rounded-ogc bg-surface-2 p-2">
              <dt className="text-xs text-muted">{t(label)}</dt>
              <dd className="text-lg font-bold tabular-nums">{n}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-3 text-sm text-danger">{t("Could not read this organization.")}</p>
      )}
      {v ? (
        <p className="mt-2 text-xs text-muted">
          {t(v.bankAccount ? (v.sepay ? "Tuition by transfer: recorded automatically" : "Tuition by transfer: recorded by hand") : "Tuition by transfer: no account yet")}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="rounded-full border border-border px-4 py-1.5 text-sm font-semibold hover:bg-surface-2" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? "Hide details" : "Support view")}
        </button>
        <Link to="/business?tab=customers" className="rounded-full border border-border px-4 py-1.5 text-sm font-semibold hover:bg-surface-2">
          {t("Customer record")}
        </Link>
      </div>
      {open ? <OrgDetail id={o.orgId} /> : null}
    </Card>
  );
}

export function PlatformPage() {
  const t = useT();
  const { session } = useSession();
  const q = useQuery({ queryKey: ["platform-orgs"], queryFn: () => platformApi.platformOrgs(session!), enabled: !!session });
  if (q.isError) return <ErrorState message={t("Only a super admin can open this page.")} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Spinner />;
  const orgs = q.data.orgs;
  const sum = (k: "learners" | "centers") => orgs.reduce((s, o) => s + (o.overview?.[k] ?? 0), 0);
  return (
    <div className="space-y-5">
      <PageHeader title="Schools & organizations" subtitle="Every school on OGC, for support — counts only." />
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label={t("Organizations")} value={orgs.length} />
        <StatTile label={t("Centers")} value={sum("centers")} />
        <StatTile label={t("Learners")} value={sum("learners")} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {orgs.map((o) => (
          <OrgCard key={o.orgId} o={o} />
        ))}
      </div>
      {orgs.length === 0 ? <p className="text-sm text-muted">{t("No schools yet. Open one in Open an organization.")}</p> : null}
    </div>
  );
}

/** The system's state, at the top of the monitoring page (super admins only; hidden otherwise). */
export function SystemPanel() {
  const t = useT();
  const { locale } = useI18n();
  const { session } = useSession();
  const q = useQuery({ queryKey: ["platform-system"], queryFn: () => platformApi.platformSystem(session!), enabled: !!session, retry: false, refetchInterval: 30_000 });
  const s: PlatformSystem | undefined = q.data;
  if (!s) return null;
  const up = s.apiUptimeS > 86400 ? t("{n} days", { n: Math.floor(s.apiUptimeS / 86400) }) : t("{n} hours", { n: Math.floor(s.apiUptimeS / 3600) });
  const row = (label: string, value: string, ok = true) => (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-1.5 text-sm last:border-0">
      <dt className="text-muted">{t(label)}</dt>
      <dd className={ok ? "font-medium" : "font-semibold text-danger"}>{value}</dd>
    </div>
  );
  return (
    <Card className="mb-4">
      <h2 className="mb-2 text-lg font-bold">{t("System")}</h2>
      <dl>
        {row("Environment", s.environment)}
        {row("Identity (IIOS)", `${s.backend} · ${s.directory}`, s.directory !== "unknown")}
        {row("Organizations the kernel serves", String(s.kernelOrgs.length))}
        {row("Database answered in", `${s.databaseMs} ms`, s.databaseMs < 500)}
        {row("API running for", up)}
        {row("Secrets key for SePay keys", t(s.secretsKey ? "set" : "not set"), s.secretsKey)}
        {row("SePay for OGC invoices", t(s.sepay.ogcInvoices ? "on" : "off"))}
        {row("Last transfer SePay reported", when(s.sepay.lastTransferAt, locale))}
        {row("OGC transfers to check", String(s.sepay.toCheck), s.sepay.toCheck === 0)}
      </dl>
    </Card>
  );
}
