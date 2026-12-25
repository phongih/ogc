// The OGC Platform organization (OGC-ADR-056): super admins see every school they know of, as
// counts read in each school's own scope (never a learner's or parent's data), and open one to
// help it. Read-only.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useSession } from "../App";
import { ApiError, platformApi, type PlatformOrg, type PlatformSystem, type SignupRequest, type SignupState } from "../client";
import { STATUS, Pill } from "../business/shared";
import { dayLabel } from "../business/format";
import { EDU_PACKAGES, PACKAGE_INFO, type EduPackage } from "@ogc/contracts";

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
      <PackagesEditor orgId={id} current={d.packages ?? ["language_school"]} own={d.maxLearners ?? null} />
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

/** PK-0: the school's education packages (OGC's commercial record; the school's words follow). */
function PackagesEditor({ orgId, current, own }: { orgId: string; current: EduPackage[]; own: number | null }) {
  const t = useT();
  const { session } = useSession();
  const qc = useQueryClient();
  const [pick, setPick] = useState<EduPackage[]>(current);
  // K12-MB-3a: the school's own learner limit ("" = its package's)
  const [cap, setCap] = useState(own ? String(own) : "");
  const capN = cap.trim() ? Math.round(Number(cap)) : null;
  const capOk = capN === null || (Number.isFinite(capN) && capN >= 1 && capN <= 5000);
  const save = useMutation({
    mutationFn: () => platformApi.setOrgPackages(session!, orgId, pick, capN),
    onSuccess: (r) => {
      if (r.ok) void qc.invalidateQueries({ queryKey: ["platform-org", orgId] });
    },
  });
  const changed = pick.slice().sort().join() !== current.slice().sort().join() || capN !== own;
  return (
    <section aria-label={t("Education packages")} className="space-y-2">
      <h3 className="text-sm font-semibold">{t("Education packages")}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {EDU_PACKAGES.map((p) => {
          const on = pick.includes(p);
          return (
            <button
              key={p}
              type="button"
              aria-pressed={on}
              onClick={() => setPick(on ? pick.filter((x) => x !== p) : [...pick, p])}
              className={`rounded-ogc border p-3 text-left text-sm ${on ? "border-brand bg-brand-weak" : "border-border bg-surface"}`}
            >
              <span className="block font-semibold">
                {on ? "✓ " : ""}
                {t(PACKAGE_INFO[p].name)}
              </span>
              <span className="block text-xs text-muted">{t(PACKAGE_INFO[p].blurb)}</span>
            </button>
          );
        })}
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span>{t("Learner limit of this school")}</span>
        <input
          type="number"
          min={1}
          max={5000}
          value={cap}
          onChange={(e) => setCap(e.target.value)}
          placeholder={t("package's")}
          className="w-28 rounded-ogc border border-border bg-surface px-2 py-1"
        />
        <span className="text-xs text-muted">{t("Empty: the package's (15; K-12 400).")}</span>
      </label>
      <div className="flex items-center gap-3">
        <Button disabled={!changed || !pick.length || !capOk || save.isPending} onClick={() => save.mutate()}>
          {t("Save packages")}
        </Button>
        {save.data?.ok ? <span className="text-sm text-success-ink">✔ {t("Saved")}</span> : null}
        {save.data && !save.data.ok ? <span className="text-sm text-danger">{t(save.data.reason)}</span> : null}
      </div>
    </section>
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

const SIGNUP_STATE: Record<SignupState, { label: string; tone: string }> = {
  pending: { label: "Waiting for approval", tone: "bg-amber-weak text-amber-ink" },
  approved: { label: "Opening…", tone: "bg-brand-weak text-brand-ink" },
  provisioned: { label: "Opened — trial running", tone: "bg-success-weak text-success-ink" },
  rejected: { label: "Rejected", tone: "bg-surface-2 text-muted" },
  failed: { label: "Could not open", tone: "bg-danger-weak text-danger" },
};

function SignupRow({ s }: { s: SignupRequest }) {
  const t = useT();
  const { locale } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["platform-signups"] });
    void qc.invalidateQueries({ queryKey: ["platform-orgs"] });
  };
  const approve = useMutation({ mutationFn: () => platformApi.approveSignup(session!, s.id), onSuccess: done });
  const reject = useMutation({ mutationFn: () => platformApi.rejectSignup(session!, s.id, reason), onSuccess: done });
  const failure = approve.error ?? reject.error;
  const why = failure instanceof ApiError ? String((failure.body as { error?: unknown } | null)?.error ?? "") : failure ? "unavailable" : "";
  const st = SIGNUP_STATE[s.state];
  const open = s.state === "pending" || s.state === "failed";
  return (
    <li className="rounded-ogc border border-border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{s.orgName}</p>
          <p className="text-muted">
            {s.centerName}
            {s.centerAddress ? ` · ${s.centerAddress}` : ""}
          </p>
        </div>
        <Pill tone={st.tone}>{t(st.label)}</Pill>
      </div>
      <p className="mt-1">
        {s.contactName} · {s.email} · {s.phone}
        {s.learnersHint !== null ? ` · ${t("about {n} learners", { n: s.learnersHint })}` : ""}
      </p>
      {s.note ? <p className="mt-1 italic text-muted">“{s.note}”</p> : null}
      <p className="mt-1 text-xs text-muted">{t("Asked {when}", { when: when(s.createdAt, locale) })}</p>
      {s.state === "failed" && s.error ? <p className="mt-1 text-xs text-danger">{t("Reason: {r}", { r: s.error })}</p> : null}
      {s.state === "rejected" && s.rejectReason ? <p className="mt-1 text-xs text-muted">{t("Reason: {r}", { r: s.rejectReason })}</p> : null}
      {open ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button disabled={approve.isPending || reject.isPending} onClick={() => approve.mutate()}>
            {approve.isPending ? t("Opening…") : t(s.state === "failed" ? "Try again" : "Approve & open the school")}
          </Button>
          {rejecting ? (
            <>
              <input
                className="min-w-0 flex-1 rounded-ogc border border-border bg-surface px-3 py-1.5"
                aria-label={t("Reason (optional)")}
                placeholder={t("Reason (optional)")}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <Button variant="ghost" disabled={reject.isPending} onClick={() => reject.mutate()}>
                {t("Reject")}
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setRejecting(true)}>
              {t("Reject…")}
            </Button>
          )}
        </div>
      ) : null}
      {why ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {t(why === "not_platform" ? "IIOS does not recognise this organization as OGC Platform." : why === "not_pending" ? "Someone already decided this request." : "Could not do that. Please try again.")}
        </p>
      ) : null}
    </li>
  );
}

/** Trial sign-up requests (OGC-ADR-057): approve with one click, or reject. */
export function SignupsPanel() {
  const t = useT();
  const { session } = useSession();
  const q = useQuery({
    queryKey: ["platform-signups"],
    queryFn: () => platformApi.signups(session!),
    enabled: !!session,
    retry: false,
    refetchInterval: (x) => (x.state.data?.signups.some((s) => s.state === "approved") ? 5_000 : 60_000),
  });
  if (!q.data) return null;
  const list = q.data.signups;
  const waiting = list.filter((s) => s.state === "pending" || s.state === "failed" || s.state === "approved");
  const rest = list.filter((s) => !waiting.includes(s)).slice(0, 10);
  const tr = q.data.trial;
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">{t("Trial sign-ups")}</h2>
        <p className="text-xs text-muted">{t("Trial: {d} days, up to {l} learners, {c} center", { d: tr.days, l: tr.maxLearners, c: tr.maxCenters })}</p>
      </div>
      {waiting.length === 0 ? <p className="mt-2 text-sm text-muted">{t("No requests waiting.")}</p> : null}
      <ul className="mt-3 space-y-2">
        {waiting.map((s) => (
          <SignupRow key={s.id} s={s} />
        ))}
      </ul>
      {rest.length ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-muted">{t("Decided ({n})", { n: rest.length })}</summary>
          <ul className="mt-2 space-y-2">
            {rest.map((s) => (
              <SignupRow key={s.id} s={s} />
            ))}
          </ul>
        </details>
      ) : null}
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
      <SignupsPanel />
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
