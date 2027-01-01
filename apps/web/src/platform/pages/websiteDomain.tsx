/*
 * WS-4: the school's own domain, on the Settings tab of the website. A domain is the school's once
 * a TXT record proves it (the old site keeps running meanwhile); then the name is pointed to OGC
 * (A / CNAME), the server makes its HTTPS certificate (ops/site/add-domain.sh), and a publisher
 * makes it the primary name: canonical links, sitemap, RSS and sharing use it, and
 * app.ogc.eduos.vn/s/<school> moves there.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SiteDomain, SiteDomainCheck, SiteDomainsView, SiteView } from "@ogc/contracts";
import { Button, Card, Chip, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { INPUT } from "./websiteFields";

const REASON: Record<string, string> = {
  bad_host: "This is not a domain name OGC can use (for example sna.edu.vn).",
  exists: "This domain is already in the list.",
  too_many: "At most 3 domains.",
  taken: "Another school on OGC has already proved this domain.",
  not_verified: "Prove the domain first (the TXT record).",
  dns: "The domain does not point to OGC yet (A / CNAME record).",
  https: "The domain does not answer on https yet: the server has to make its certificate first.",
  no_public_address: "Set the school's public address on the Brand page first.",
  not_found: "Not found.",
  access_policy: "Only people who can publish the website change this.",
};
const HTTPS: Record<string, string> = {
  tls: "no valid HTTPS certificate yet",
  not_this_site: "it answers, but not with this website",
  unreachable: "it cannot be reached",
  timeout: "it took too long",
};

function Copy({ text }: { text: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="shrink-0 rounded border border-border px-2 py-0.5 text-xs text-muted hover:bg-surface-2"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          },
          () => undefined,
        );
      }}
    >
      {done ? t("Copied") : t("Copy")}
    </button>
  );
}

/** the TXT name without the last two labels (_ogc.new.sna.edu.vn → _ogc.new): what most
 *  Vietnamese DNS panels expect; a guess (the zone may be longer), said as an example */
const shortName = (name: string) => {
  const p = name.split(".");
  const cut = /^(edu|com|net|org|gov|ac|co)$/.test(p[p.length - 2]!) ? 3 : 2;
  return p.slice(0, Math.max(1, p.length - cut)).join(".");
};

function Mark({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2">
      <span className={ok ? "text-success-ink" : "text-danger"} aria-hidden>
        {ok ? "✓" : "✗"}
      </span>
      <span>{label}</span>
      {detail ? <span className="break-all text-xs text-muted">{detail}</span> : null}
    </li>
  );
}

export function DomainsCard({ v }: { v: SiteView }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["site-domains"], queryFn: () => platformApi.siteDomains(s) });
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, SiteDomainCheck>>({});
  const [ask, setAsk] = useState<string | null>(null);
  const can = v.canPublish;

  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const view = q.data;

  const done = async (
    key: string,
    r:
      | ({ ok: true; check?: SiteDomainCheck } & SiteDomainsView)
      | { ok: false; reason: string; check?: SiteDomainCheck },
  ) => {
    setBusy(null);
    if (r.check) setChecks((x) => ({ ...x, [r.check!.host]: r.check! }));
    if (!r.ok) {
      setMsg(t(REASON[r.reason] ?? "Could not save: {r}", { r: r.reason }));
      return false;
    }
    setMsg(null);
    const next: SiteDomainsView = { domains: r.domains, target: r.target, slug: r.slug };
    qc.setQueryData(["site-domains"], next);
    if (key === "primary") await qc.invalidateQueries({ queryKey: ["site"] });
    return true;
  };
  const add = async () => {
    setBusy("add");
    if (await done("add", await platformApi.siteDomainAdd(s, host))) setHost("");
  };
  const verifiedHosts = view.domains.filter((d) => d.verifiedAt).map((d) => d.host);
  const ips = view.target.ips;

  return (
    <Card>
      <h3 className="font-semibold">{t("Own domain")}</h3>
      <p className="text-xs text-muted">
        {t(
          "The website is at {a}. Connect the school's own domain (sna.edu.vn or www.sna.edu.vn) so visitors go straight to it; the old addresses of a WordPress import move with it.",
          { a: `app.ogc.eduos.vn/s/${view.slug ?? "…"}` },
        )}
      </p>
      <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-xs text-muted">
        <li>{t("Add the domain below.")}</li>
        <li>
          {t(
            "Add the TXT record at the domain's DNS provider, then Check: this proves the domain is the school's. The old website keeps running.",
          )}
        </li>
        <li>
          {t(
            "When the school is ready to move: point the domain to OGC (A or CNAME record), then the server administrator runs the HTTPS command shown below.",
          )}
        </li>
        <li>
          {t(
            "Make it the primary domain: links for Google, Zalo and Facebook, the sitemap and RSS use it, and the OGC address moves there.",
          )}
        </li>
      </ol>
      {!can ? (
        <p className="mt-2 text-xs text-amber-ink">
          {t("Only people who can publish the website change this.")}
        </p>
      ) : null}

      <div className="mt-3 space-y-3">
        {view.domains.map((d) => (
          <DomainRow
            key={d.host}
            d={d}
            ips={ips}
            target={view.target.host}
            check={checks[d.host] ?? null}
            can={can}
            busy={busy}
            others={verifiedHosts.filter((h) => h !== d.host)}
            ask={ask === d.host}
            onAsk={(x) => setAsk(x ? d.host : null)}
            onCheck={async () => {
              setBusy(`check:${d.host}`);
              await done("check", await platformApi.siteDomainCheck(s, d.host));
            }}
            onPrimary={async (p) => {
              setBusy(`primary:${d.host}`);
              await done("primary", await platformApi.siteDomainPrimary(s, d.host, p));
            }}
            onDelete={async () => {
              setBusy(`delete:${d.host}`);
              setAsk(null);
              await done(
                d.primary ? "primary" : "delete",
                await platformApi.siteDomainDelete(s, d.host),
              );
            }}
          />
        ))}
        {!view.domains.length ? (
          <p className="text-sm text-muted">{t("No own domain yet.")}</p>
        ) : null}
      </div>

      {can && view.domains.length < 3 ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-muted">{t("Domain")}</span>
            <input
              className={INPUT}
              placeholder="sna.edu.vn"
              value={host}
              maxLength={300}
              onChange={(e) => setHost(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && host.trim()) void add();
              }}
            />
          </label>
          <Button disabled={!host.trim() || busy !== null} onClick={add}>
            {t("Add domain")}
          </Button>
        </div>
      ) : null}
      {msg ? (
        <p className="mt-2 text-sm text-danger" role="alert">
          {msg}
        </p>
      ) : null}
    </Card>
  );
}

function DomainRow({
  d,
  ips,
  target,
  check,
  can,
  busy,
  others,
  ask,
  onAsk,
  onCheck,
  onPrimary,
  onDelete,
}: {
  d: SiteDomain;
  ips: string[];
  target: string;
  check: SiteDomainCheck | null;
  can: boolean;
  busy: string | null;
  others: string[];
  ask: boolean;
  onAsk: (x: boolean) => void;
  onCheck: () => void;
  onPrimary: (p: boolean) => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const verified = !!d.verifiedAt;
  const cmd = `sudo ogc-add-domain ${[d.host, ...others].join(" ")}`;
  const rows: [string, string, string][] = [
    ["TXT", d.txt.name, d.txt.value],
    ...ips.map((ip): [string, string, string] => [ip.includes(":") ? "AAAA" : "A", d.host, ip]),
  ];
  return (
    <div className="rounded-ogc border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <a
          className="break-all font-semibold underline"
          href={`https://${d.host}`}
          target="_blank"
          rel="noreferrer"
        >
          {d.host}
        </a>
        <Chip tone={verified ? "success" : "warn"}>
          {verified ? t("Verified") : t("Not verified")}
        </Chip>
        {d.primary ? <Chip tone="info">{t("Primary domain")}</Chip> : null}
        <span className="flex-1" />
        {can ? (
          <>
            <Button variant="ghost" disabled={busy !== null} onClick={onCheck}>
              {busy === `check:${d.host}` ? t("Checking…") : t("Check DNS")}
            </Button>
            {verified && !d.primary ? (
              <Button disabled={busy !== null} onClick={() => onPrimary(true)}>
                {busy === `primary:${d.host}` ? t("Checking…") : t("Make primary")}
              </Button>
            ) : null}
            {d.primary ? (
              <Button variant="ghost" disabled={busy !== null} onClick={() => onPrimary(false)}>
                {t("Stop using as primary")}
              </Button>
            ) : null}
            <Button variant="ghost" disabled={busy !== null} onClick={() => onAsk(true)}>
              {t("Remove")}
            </Button>
          </>
        ) : null}
      </div>
      {ask ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-ogc bg-danger/10 p-2 text-sm">
          <span>
            {d.primary
              ? t(
                  "Remove {h}? The website goes back to the OGC address; visitors on this domain see nothing.",
                  { h: d.host },
                )
              : t("Remove {h}?", { h: d.host })}
          </span>
          <Button className="!bg-danger !text-white" onClick={onDelete}>
            {t("Remove")}
          </Button>
          <Button variant="ghost" onClick={() => onAsk(false)}>
            {t("Cancel")}
          </Button>
        </div>
      ) : null}

      <p className="mt-2 text-xs font-semibold">{t("DNS records to add")}</p>
      <ul className="mt-1 divide-y divide-border rounded-ogc border border-border text-xs">
        <li className="hidden bg-surface-2 px-2 py-1 font-semibold sm:grid sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1.6fr)] sm:gap-2">
          <span>{t("Type")}</span>
          <span>{t("Name")}</span>
          <span>{t("Value")}</span>
        </li>
        {rows.map(([type, name, value]) => (
          <li
            key={`${type}${value}`}
            className="grid gap-1 px-2 py-1.5 sm:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,1.6fr)] sm:gap-2"
          >
            <span className="font-semibold">
              {type}
              <span className="font-normal text-muted sm:hidden"> · {name}</span>
            </span>
            <span className="hidden break-all font-mono sm:block">{name}</span>
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1 break-all font-mono">{value}</span>
              <Copy text={value} />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">
        {t(
          "Many DNS panels add the domain themselves: then the Name is only the part before it, e.g. {short} for the TXT record.",
          { short: shortName(d.txt.name) },
        )}{" "}
        {t(
          "TXT first (the old website keeps working). A record: when the school moves; remove the old A / AAAA records of this name. A name with a prefix (www) may use a CNAME to {target} instead. With Cloudflare, use DNS only (grey cloud).",
          { target },
        )}
      </p>

      {check ? (
        <ul className="mt-2 space-y-0.5 text-sm" aria-label={t("Check result")}>
          <Mark
            ok={check.txt.ok}
            label={check.txt.ok ? t("TXT record found") : t("TXT record not found yet")}
            detail={!check.txt.ok && check.txt.found.length ? check.txt.found.join(" · ") : ""}
          />
          {check.txt.misplaced ? (
            <li className="text-xs text-amber-ink">
              {t(
                "The record is at {n}: the DNS panel added the domain to the name. In the Name box type only {short}.",
                { n: check.txt.misplaced, short: shortName(d.txt.name) },
              )}
            </li>
          ) : null}
          {check.taken ? (
            <Mark ok={false} label={t("Another school on OGC has already proved this domain.")} />
          ) : null}
          <Mark
            ok={check.dns.ok}
            label={
              check.dns.ok
                ? t("The domain points to OGC")
                : t("The domain does not point to OGC yet")
            }
            detail={
              check.dns.found.length
                ? t("now: {a}", { a: check.dns.found.join(", ") })
                : t("no address found")
            }
          />
          {check.https ? (
            <Mark
              ok={check.https.ok}
              label={check.https.ok ? t("HTTPS works") : t("HTTPS does not work yet")}
              detail={check.https.reason ? t(HTTPS[check.https.reason] ?? check.https.reason) : ""}
            />
          ) : null}
          <li className="text-xs text-muted">
            {t("DNS changes can take from a few minutes to a few hours to be seen.")}
          </li>
        </ul>
      ) : null}

      {verified ? (
        <div className="mt-2">
          <p className="text-xs font-semibold">{t("HTTPS certificate (server administrator)")}</p>
          <p className="text-xs text-muted">
            {t(
              "After the domain points to OGC, run this once on the server; the certificate renews by itself.",
            )}
          </p>
          <div className="mt-1 flex items-center gap-2 rounded-ogc bg-surface-2 px-2 py-1">
            <code className="min-w-0 flex-1 break-all text-xs">{cmd}</code>
            <Copy text={cmd} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
