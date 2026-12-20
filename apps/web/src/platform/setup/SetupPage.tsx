// Setup (OGC-ADR-051): start or resume the wizards — open a center (org admin), open an
// organization (platform admin) — and see the organization's centers.
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useSession } from "../App";
import { platformApi, type DraftKind, type DraftSummary } from "../client";
import { setupReasonOf } from "./CenterWizard";

const STATE: Record<string, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "bg-surface-2 text-muted" },
  submitted: { label: "In progress", tone: "bg-amber-weak text-amber-ink" },
  done: { label: "Done", tone: "bg-success-weak text-success-ink" },
};

function DraftRow({ d, onDiscard, busy }: { d: DraftSummary; onDiscard: () => void; busy: boolean }) {
  const t = useT();
  const { locale } = useI18n();
  const s = STATE[d.state] ?? STATE.draft!;
  const steps = 5;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="font-medium">
          {d.name || t(d.kind === "center" ? "New center (no name yet)" : "New organization (no name yet)")}
        </p>
        <p className="text-xs text-muted">
          {t(d.kind === "center" ? "Center" : "Organization")} ·{" "}
          {d.state === "draft" ? t("step {n} of {total}", { n: d.step + 1, total: steps }) + " · " : ""}
          {t("updated {when}", { when: new Date(d.updatedAt).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }) })}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${s.tone}`}>{t(s.label)}</span>
        <Link
          to={`/setup/${d.kind}/${d.id}`}
          className="rounded-full border border-border px-4 py-1.5 text-sm font-semibold hover:bg-surface-2"
        >
          {t(d.state === "draft" ? "Continue" : "View")}
        </Link>
        {d.state === "draft" ? (
          <Button variant="ghost" type="button" className="!px-3 !py-1.5" disabled={busy} onClick={onDiscard}>
            {t("Discard")}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function SetupPage() {
  const t = useT();
  const { session } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["setup", session?.orgId],
    queryFn: () => platformApi.setup(session!),
    enabled: !!session,
    refetchInterval: (x) => (x.state.data?.drafts.some((d) => d.state === "submitted") ? 10_000 : false),
  });
  const start = useMutation({
    mutationFn: (kind: DraftKind) => platformApi.createDraft(session!, kind),
    onSuccess: (r) => nav(`/setup/${r.kind}/${r.id}`),
    onError: (e) => setError(setupReasonOf(t, e)),
  });
  const discard = useMutation({
    mutationFn: (id: string) => platformApi.discardDraft(session!, id),
    onSettled: () => qc.invalidateQueries({ queryKey: ["setup"] }),
  });

  if (q.isError) return <ErrorState message={setupReasonOf(t, q.error)} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Spinner />;
  const v = q.data;
  const centerDrafts = v.drafts.filter((d) => d.kind === "center");
  const orgDrafts = v.drafts.filter((d) => d.kind === "org");
  const confirmDiscard = (d: DraftSummary) => {
    if (window.confirm(t("Discard this draft? Its answers are deleted."))) discard.mutate(d.id);
  };

  return (
    <div className="space-y-6">
      {v.platformOrg ? (
        <PageHeader title="Open an organization" subtitle="Prepare a new school organization step by step; the operator then provisions it." />
      ) : (
        <PageHeader title="Setup" subtitle="Open new centers step by step. Drafts are kept on the server." />
      )}
      {error ? (
        <p role="alert" className="rounded-ogc bg-danger-weak p-3 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {v.platformOrg ? null : (
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">{t("Centers")}</h2>
            <p className="text-sm text-muted">{t("Each center has its own rooms, staff and classes.")}</p>
          </div>
          <Button type="button" disabled={start.isPending} onClick={() => start.mutate("center")}>
            + {t("Open a new center")}
          </Button>
        </div>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {v.centers.map((c) => (
            <li key={c.id} className="rounded-ogc border border-border p-3">
              <p className="font-semibold">{c.name}</p>
              <p className="text-sm text-muted">{c.address || t("No address yet")}</p>
              <p className="mt-1 text-xs text-muted">
                {[c.phone, c.hours, c.rooms.length ? t("{n} rooms", { n: c.rooms.length }) : ""].filter(Boolean).join(" · ") || "\u00a0"}
              </p>
            </li>
          ))}
        </ul>
        {centerDrafts.length ? (
          <>
            <h3 className="mt-5 text-sm font-semibold">{t("Center wizards")}</h3>
            <ul className="divide-y divide-border">
              {centerDrafts.map((d) => (
                <DraftRow key={d.id} d={d} busy={discard.isPending} onDiscard={() => confirmDiscard(d)} />
              ))}
            </ul>
          </>
        ) : null}
      </Card>
      )}

      {v.platformAdmin ? (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">{t("Organizations")}</h2>
              <p className="max-w-xl text-sm text-muted">
                {t("Prepare a new organization (another center brand) with its public link, brand, first admin and first center. After you submit it, it is provisioned on the server by the operator.")}
              </p>
            </div>
            <Button type="button" disabled={start.isPending} onClick={() => start.mutate("org")}>
              + {t("Open a new organization")}
            </Button>
          </div>
          {orgDrafts.length ? (
            <ul className="mt-3 divide-y divide-border">
              {orgDrafts.map((d) => (
                <DraftRow key={d.id} d={d} busy={discard.isPending} onDiscard={() => confirmDiscard(d)} />
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
