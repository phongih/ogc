/*
 * Brand & provider profile on the Platform (owner 24/11). Public (no sign-in): the organization's
 * profile page and, on a course page, the provider block and its opted-in teachers — verified,
 * unexpired badges only. Staff (brand:manage): edit the profile, claim organization badges,
 * verify / reject / withdraw badges someone ELSE claimed. Teacher: their own public profile
 * (opt in / out) and their own badges. Synthetic data; the Credly check is a fake register.
 */
import { useState, type CSSProperties } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MASCOT_MOODS,
  CREDENTIAL_SOURCE_LABEL,
  CREDENTIAL_SOURCES,
  type BrandAdmin,
  type BrandProfileInput,
  type BrandResult,
  type Credential,
  type CredentialClaim,
  type CredentialSource,
  type MyPublicProfile,
  type PublicBadge,
  type PublicInstructor,
} from "@ogc/contracts";
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
  StatTile,
} from "../ui";
import { Card as ToneCard } from "./pages/DashboardPage";
import { platformApi, publicLogoUrl } from "./client";
import { useSignedIn } from "./App";
import { MascotStudio } from "./MascotCard";
import { OgiOwl } from "../features/learner/Mascot";
import { shrinkImage } from "./appearance/AppearanceDialog";
import { brandingChanged } from "./branding";
import { useT } from "../i18n";

const field = "mt-1 block w-full rounded-ogc border border-border bg-surface p-2";
const STATUS_LABEL: Record<Credential["status"], string> = {
  claimed: "Waiting for verification",
  verified: "Verified",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
/** Brand colors only frame the page (a top rule and a marker) — text keeps the theme's contrast. */
const frame = (primary: string): CSSProperties => ({ borderTop: `4px solid ${primary}` });

function Failure({ r }: { r: BrandResult | undefined }) {
  const t = useT();
  return r && !r.ok ? (
    <span role="alert" className="text-danger">
      {t(r.detail ?? r.reason)}
    </span>
  ) : null;
}

// ── public ────────────────────────────────────────────────────────────────────────────────
export function BadgeList({ badges, label }: { badges: PublicBadge[]; label: string }) {
  const t = useT();
  if (!badges.length) return <p className="text-sm text-muted">{t("No verified badges yet.")}</p>;
  return (
    <ul aria-label={label} className="grid gap-2">
      {badges.map((b) => (
        <li
          key={`${b.source}-${b.badgeCode}`}
          data-testid={`badge-${b.badgeCode}`}
          className="flex items-start gap-2 rounded-xl bg-success-weak px-3 py-2 text-sm"
        >
          <span aria-hidden="true">✓</span>
          <span className="min-w-0">
            <span className="block font-medium">{b.title}</span>
            <span className="block text-xs text-muted">
              {b.issuer} · {t(CREDENTIAL_SOURCE_LABEL[b.source])} · {b.badgeCode} ·{" "}
              {t("issued {date}", { date: b.issuedOn })}
              {b.expiresOn ? ` · ${t("valid until {date}", { date: b.expiresOn })}` : ""}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Instructors({ people }: { people: PublicInstructor[] }) {
  const t = useT();
  return (
    <section aria-label="Teachers" className="space-y-3">
      <h2 className="font-semibold">{t("Teachers")}</h2>
      {people.length ? (
        people.map((p) => (
          <div
            key={p.displayName}
            data-testid={`instructor-${p.displayName}`}
            className="space-y-2 rounded-2xl border border-border p-3"
          >
            <div className="flex items-center gap-3">
              <span
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-brand text-sm font-bold text-brand-fg"
                aria-hidden="true"
              >
                {p.displayName
                  .trim()
                  .split(/\s+/)
                  .slice(-2)
                  .map((w) => w[0]?.toUpperCase())
                  .join("")}
              </span>
              <p className="font-semibold">{p.displayName}</p>
            </div>
            {p.bio ? <p className="text-sm">{p.bio}</p> : null}
            <BadgeList badges={p.badges} label={`Badges of ${p.displayName}`} />
          </div>
        ))
      ) : (
        <p className="text-sm text-muted">
          {t("Teachers choose whether to show a public profile.")}
        </p>
      )}
    </section>
  );
}

/** The provider block on a public course page. */
export function ProviderBlock(props: {
  slug: string;
  name: string;
  brand: { tagline: string; primaryColor: string; badges: PublicBadge[]; hasLogo?: boolean };
  instructors: PublicInstructor[];
}) {
  const t = useT();
  return (
    <section
      className="space-y-4 rounded-ogc-lg border border-border bg-surface p-5 shadow-sm"
      style={frame(props.brand.primaryColor)}
    >
      <section aria-label="Provider" className="space-y-2">
        <h2 className="font-semibold">{t("About the provider")}</h2>
        {props.brand.hasLogo ? (
          <img
            src={publicLogoUrl(props.slug)}
            alt={props.name}
            className="h-12 max-w-[10rem] object-contain"
          />
        ) : null}
        <p className="text-sm">
          <span className="font-medium">{props.name}</span>
          {props.brand.tagline ? ` — ${props.brand.tagline}` : ""}
        </p>
        <BadgeList badges={props.brand.badges} label="Provider badges" />
        <Link to={`/showcase/${props.slug}/about`} className="text-sm text-brand underline">
          {t("About {name}", { name: props.name })}
        </Link>
      </section>
      <Instructors people={props.instructors} />
    </section>
  );
}

export function ShowcaseBrandPage() {
  const t = useT();
  const { org = "" } = useParams();
  const q = useQuery({
    queryKey: ["brand-public", org],
    queryFn: () => platformApi.publicBrand(org),
  });
  if (q.isLoading) return <Spinner label="Loading the profile" />;
  if (q.isError)
    return <ErrorState message="Could not load the profile." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Not found" hint="This organization has no public page." />;
  const b = q.data;
  return (
    <section className="space-y-5">
      <header
        className="relative isolate overflow-hidden rounded-[2rem] border border-border bg-surface p-6 shadow-sm sm:p-8"
        style={{
          backgroundImage: `radial-gradient(120% 140% at 100% 0%, ${b.primaryColor}22 0%, transparent 60%)`,
        }}
      >
        <svg
          className="pointer-events-none absolute -right-10 -top-12 -z-10"
          width={220}
          height={220}
          viewBox="0 0 220 220"
          fill="none"
          stroke={b.primaryColor}
          strokeOpacity={0.25}
          strokeWidth={1.2}
          aria-hidden="true"
        >
          {[30, 52, 74, 96].map((r) => (
            <circle key={r} cx={110} cy={110} r={r} />
          ))}
        </svg>
        {b.hasLogo ? (
          <img
            src={publicLogoUrl(b.org.slug)}
            alt=""
            className="mb-3 h-16 max-w-[14rem] rounded-xl bg-surface object-contain p-1 shadow-sm"
          />
        ) : (
          <span
            className="mb-3 block h-1.5 w-14 rounded-full"
            style={{ background: b.primaryColor }}
            aria-hidden="true"
          />
        )}
        <h1 className="font-brand text-3xl font-bold tracking-tight sm:text-4xl">{b.org.name}</h1>
        {b.tagline ? <p className="mt-2 max-w-2xl text-muted">{b.tagline}</p> : null}
        <Link
          to={`/showcase/${b.org.slug}`}
          className="mt-4 inline-flex rounded-full bg-brand px-4 py-2 text-sm font-medium text-brand-fg hover:opacity-90"
        >
          {b.courses
            ? t("See the {n} courses at {name} →", { n: b.courses, name: b.org.name })
            : t("Courses at {name} →", { name: b.org.name })}
        </Link>
      </header>
      {b.about ? (
        <p className="whitespace-pre-line rounded-ogc-lg border border-border bg-surface p-5 shadow-sm">
          {b.about}
        </p>
      ) : null}
      <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        <section className="space-y-2 rounded-ogc-lg border border-border bg-surface p-5 shadow-sm">
          <h2 className="font-semibold">🏫 {t("Centers")}</h2>
          <ul aria-label="Centers" className="space-y-1.5 text-sm">
            {b.centers.map((c) => (
              <li key={c} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: b.accentColor }}
                />
                {c}
              </li>
            ))}
          </ul>
        </section>
        <section className="space-y-2 rounded-ogc-lg border border-border bg-surface p-5 shadow-sm">
          <h2 className="font-semibold">🏅 {t("Verified badges")}</h2>
          <p className="text-xs text-muted">
            {t(
              "Checked by someone at the organization other than the person who added it — against the issuer's register or by seeing the certificate.",
            )}
          </p>
          <BadgeList badges={b.badges} label="Organization badges" />
        </section>
      </div>
      <div className="rounded-ogc-lg border border-border bg-surface p-5 shadow-sm">
        <Instructors people={b.instructors} />
      </div>
    </section>
  );
}

// ── shared: claim a badge ──────────────────────────────────────────────────────────────────
function ClaimForm(props: {
  onClaim: (c: CredentialClaim) => Promise<BrandResult>;
  who: string;
  /** P-1: the sources this deploy can check */
  sources?: readonly CredentialSource[];
  onDone?: () => void;
}) {
  const sources = props.sources ?? CREDENTIAL_SOURCES;
  const t = useT();
  const qc = useQueryClient();
  const empty: CredentialClaim = {
    title: "",
    issuer: "",
    source: sources[0] ?? "certificate",
    badgeCode: "",
    issuedOn: "",
    expiresOn: null,
  };
  const [d, setD] = useState(empty);
  const claim = useMutation({
    mutationFn: () => props.onClaim(d),
    onSuccess: (r) => {
      if (r.ok) {
        setD(empty);
        void qc.invalidateQueries({ queryKey: ["brand"] });
        props.onDone?.();
      }
    },
  });
  return (
    <section aria-label="Add a badge" className="space-y-2 text-sm">
      <h2 className="text-base font-medium">{t(`Add a badge ${props.who}`)}</h2>
      <p className="text-muted">
        {t("Someone else with brand access verifies it before it is shown.")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          {t("Title")}
          <input
            className={field}
            value={d.title}
            onChange={(e) => setD({ ...d, title: e.target.value })}
          />
        </label>
        <label className="block">
          {t("Issuer")}
          <input
            className={field}
            value={d.issuer}
            onChange={(e) => setD({ ...d, issuer: e.target.value })}
          />
        </label>
        <label className="block">
          {t("Source")}
          <select
            className={field}
            value={d.source}
            onChange={(e) => setD({ ...d, source: e.target.value as CredentialSource })}
          >
            {sources.map((s) => (
              <option key={s} value={s}>
                {t(CREDENTIAL_SOURCE_LABEL[s])}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          {t("Badge code")}
          <input
            className={field}
            value={d.badgeCode}
            onChange={(e) => setD({ ...d, badgeCode: e.target.value })}
          />
        </label>
        <label className="block">
          {t("Issued on")}
          <input
            type="date"
            className={field}
            value={d.issuedOn}
            onChange={(e) => setD({ ...d, issuedOn: e.target.value })}
          />
        </label>
        <label className="block">
          {t("Valid until (optional)")}
          <input
            type="date"
            className={field}
            value={d.expiresOn ?? ""}
            onChange={(e) => setD({ ...d, expiresOn: e.target.value || null })}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => claim.mutate()} disabled={claim.isPending}>
          {t("Add badge")}
        </Button>
        <Failure r={claim.data} />
        {claim.data?.ok ? (
          <span role="status">
            {t("Added {id} — waiting for verification.", { id: claim.data.id ?? "" })}
          </span>
        ) : null}
      </div>
    </section>
  );
}

function CredentialLine({ c }: { c: Credential }) {
  const t = useT();
  return (
    <>
      <span className="font-medium">
        {c.id} · {c.title}
      </span>{" "}
      · {c.issuer}{" "}
      <Badge>{t(c.expired && c.status === "verified" ? "Expired" : STATUS_LABEL[c.status])}</Badge>
      <span className="block text-xs text-muted">
        {t(CREDENTIAL_SOURCE_LABEL[c.source])} · {c.badgeCode} ·{" "}
        {t("issued {date}", { date: c.issuedOn })}
        {c.expiresOn ? ` · ${t("valid until {date}", { date: c.expiresOn })}` : ""} ·{" "}
        {t("added by {who}", { who: c.claimedBy })}
        {c.decidedBy ? ` · ${t(`${c.status} by {who}`, { who: c.decidedBy })}` : ""}
        {c.note ? ` · ${c.note}` : ""}
      </span>
    </>
  );
}

// ── staff: the brand page ──────────────────────────────────────────────────────────────────
/* BR-1 (owner 22/12, after EduOS): tabs — Overview (a live card of the brand), Identity (logo,
   words, colours, with a preview of the public page as it is typed), Mascot (a picture and
   lines for each mood), Badges, Teachers. */
const BRAND_TABS = [
  { id: "overview", label: "Overview" },
  { id: "identity", label: "Identity" },
  { id: "mascot", label: "Mascot" },
  { id: "badges", label: "Badges" },
  { id: "teachers", label: "Teachers" },
] as const;
type BrandTab = (typeof BRAND_TABS)[number]["id"];

/** A library image as an address for <img> (signed-in fetch, kept for the visit). */
export function useLibraryImage(id: string | null | undefined) {
  const s = useSignedIn();
  return useQuery({
    queryKey: ["media-image", id],
    queryFn: () => platformApi.mediaImageUrl(s, id!),
    enabled: !!id,
    staleTime: Infinity,
  }).data;
}

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

/** "Anh Ngữ London" → "anh-ngu-london" (the suggested public address). */
export function slugOf(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/, "");
}

const ADDRESS_ERRORS: Record<string, string> = {
  slug_format: "Use 3–30 lowercase letters, digits and single dashes.",
  slug_reserved: "This word is reserved. Choose another public link.",
  slug_taken: "Another school already uses this address.",
  name_length: "The name shown is 2–80 characters.",
  already_set: "Your school already has a public address.",
  not_allowed: "Your access policy does not include brand:manage.",
};

/** PB-3: a school without a public address sets it once; nothing is public before. */
function PublicAddressCard() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [name, setName] = useState(s.orgName);
  const [slug, setSlug] = useState(() => slugOf(s.orgName));
  const save = useMutation({
    mutationFn: () => platformApi.setPublicAddress(s, slug, name),
    onSuccess: (r) => {
      if (r.ok) void qc.invalidateQueries();
    },
  });
  const origin = typeof window !== "undefined" ? window.location.host : "app.ogc.eduos.vn";
  return (
    <ToneCard tone={2} title={t("Your public address")} glyph="building">
      <div className="space-y-3 text-sm">
        <div>
          <p className="text-muted">
            {t("Your school has no public page yet, so its courses cannot be shown to visitors. Choose the address once — it cannot be changed later, so links you share keep working.")}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs text-muted">{t("Public link")}</span>
            <div className="mt-1 flex items-center rounded-ogc border border-border bg-surface">
              <span className="pl-3 text-muted">{origin}/showcase/</span>
              <input
                className="min-w-0 flex-1 bg-transparent py-2 pr-3 outline-none"
                value={slug}
                maxLength={30}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
              />
            </div>
          </label>
          <label className="block">
            <span className="text-xs text-muted">{t("Name shown to visitors")}</span>
            <input
              className="mt-1 w-full rounded-ogc border border-border bg-surface px-3 py-2"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => save.mutate()} disabled={save.isPending || slug.length < 3 || name.trim().length < 2}>
            {t("Set the public address")}
          </Button>
          {save.data && !save.data.ok ? (
            <span role="alert" className="text-danger">
              {t(ADDRESS_ERRORS[save.data.reason] ?? save.data.reason)}
            </span>
          ) : null}
        </div>
      </div>
    </ToneCard>
  );
}

export function BrandPage() {
  const t = useT();
  const s = useSignedIn();
  const [params, setParams] = useSearchParams();
  const tab = (BRAND_TABS.find((x) => x.id === params.get("tab"))?.id ?? "overview") as BrandTab;
  const q = useQuery({
    queryKey: ["brand", "admin", s.principalId],
    queryFn: () => platformApi.brandAdmin(s),
  });
  if (q.isLoading) return <Spinner label="Loading the brand profile" />;
  if (q.isError)
    return <ErrorState message="Could not load the brand profile." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Staff only" />;
  const a = q.data;
  const go = (id: BrandTab) => setParams(id === "overview" ? {} : { tab: id });
  return (
    <section className="space-y-5">
      <PageHeader
        title="Brand profile"
        subtitle={t("{name} · how learners, families and visitors see your school", {
          name: a.org.name,
        })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={t("Brand profile")} className="flex flex-wrap gap-2">
          {BRAND_TABS.map((x) => (
            <button
              key={x.id}
              role="tab"
              type="button"
              aria-selected={tab === x.id}
              onClick={() => go(x.id)}
              className={`rounded-full border px-4 py-1.5 text-sm transition ${
                tab === x.id
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {t(x.label)}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {a.org.slug ? (
          <Link
            to={`/showcase/${a.org.slug}/about`}
            className="rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-medium hover:bg-surface-2"
          >
            {t("Open the public profile")} ↗
          </Link>
        ) : null}
      </div>
      {!a.org.slug && a.canManage ? <PublicAddressCard /> : null}
      {!a.canManage ? (
        <p role="note" className="text-sm text-muted">
          {t("Read-only: your access policy does not include brand:manage.")}
        </p>
      ) : null}
      {tab === "overview" ? <BrandOverview a={a} go={go} /> : null}
      {tab === "identity" ? <IdentityTab a={a} /> : null}
      {tab === "mascot" ? <MascotStudio /> : null}
      {tab === "badges" ? <BadgesTab a={a} /> : null}
      {tab === "teachers" ? <TeachersTab a={a} /> : null}
    </section>
  );
}

function BrandOverview({ a, go }: { a: BrandAdmin; go: (t: BrandTab) => void }) {
  const t = useT();
  const s = useSignedIn();
  const m = useQuery({ queryKey: ["mascot", s.principalId], queryFn: () => platformApi.mascot(s) });
  const logo = useLibraryImage(a.profile.logoImageId);
  const welcome = m.data?.moods?.welcome;
  const mascotImg = useLibraryImage(welcome?.imageId ?? m.data?.imageId);
  const verified = a.credentials.filter((c) => c.status === "verified" && !c.expired).length;
  const waiting = a.credentials.filter((c) => c.status === "claimed").length;
  const publicTeachers = a.teachers.filter((x) => x.isPublic).length;
  const moodsSet = MASCOT_MOODS.filter((k) => {
    const d = m.data?.moods?.[k];
    return !!d && (!!d.imageId || d.lines.some((l) => l.trim()));
  }).length;
  const p = a.profile;
  return (
    <div className="space-y-5">
      <section
        aria-label={t("Brand card")}
        className="relative isolate overflow-hidden rounded-[2rem] border border-border bg-surface p-6 shadow-sm sm:p-8"
        style={{
          backgroundImage: `radial-gradient(120% 140% at 100% 0%, ${p.primaryColor}26 0%, transparent 60%)`,
        }}
      >
        <svg
          className="pointer-events-none absolute -right-10 -top-12 -z-10"
          width={240}
          height={240}
          viewBox="0 0 220 220"
          fill="none"
          stroke={p.primaryColor}
          strokeOpacity={0.25}
          strokeWidth={1.2}
          aria-hidden="true"
        >
          {[30, 52, 74, 96].map((r) => (
            <circle key={r} cx={110} cy={110} r={r} />
          ))}
        </svg>
        <div className="flex flex-wrap items-start gap-6">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex items-center gap-4">
              {logo ? (
                <img
                  src={logo}
                  alt={t("Logo")}
                  className="h-16 max-w-[10rem] rounded-xl bg-surface object-contain p-1 shadow-sm"
                />
              ) : (
                <span
                  className="inline-flex h-16 w-16 items-center justify-center rounded-2xl font-brand text-xl font-bold text-white"
                  style={{ background: p.primaryColor }}
                  aria-hidden="true"
                >
                  {initialsOf(a.org.name)}
                </span>
              )}
              <div className="min-w-0">
                <h2 className="font-brand text-2xl font-bold tracking-tight sm:text-3xl">
                  {a.org.name}
                </h2>
                <p className="text-muted">{p.tagline || t("No tagline yet.")}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {(
                [
                  ["Primary color", p.primaryColor],
                  ["Accent color", p.accentColor],
                ] as const
              ).map(([label, c]) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-2.5 py-1"
                >
                  <span
                    className="h-4 w-4 rounded-full border border-border"
                    style={{ background: c }}
                  />
                  {t(label)} · <code>{c}</code>
                </span>
              ))}
              <span
                className="rounded-full px-4 py-1.5 text-sm font-semibold text-white"
                style={{ background: p.primaryColor }}
              >
                {t("Sample button")}
              </span>
            </div>
            {a.canManage ? (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button onClick={() => go("identity")}>{t("Edit identity")}</Button>
                <Button variant="ghost" onClick={() => go("mascot")}>
                  {t("Edit the mascot")}
                </Button>
              </div>
            ) : null}
          </div>
          <div className="flex w-56 shrink-0 flex-col items-center gap-2 text-center">
            <div className="h-28 w-28">
              {mascotImg ? (
                <img
                  src={mascotImg}
                  alt={m.data?.name || "Ogi"}
                  className="h-full w-full object-contain"
                />
              ) : (
                <OgiOwl className="h-full w-full" />
              )}
            </div>
            <p className="ogc-bubble relative w-full rounded-2xl border-2 border-[#0b1f4b] bg-surface px-3 py-2 font-brand text-sm font-semibold dark:border-border">
              {welcome?.lines.find((l) => l.trim()) ??
                t("Hi, explorer! Ready for a new discovery?")}
            </p>
            <p className="text-xs text-muted">{m.data?.name || "Ogi"}</p>
          </div>
        </div>
      </section>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button type="button" className="text-left" onClick={() => go("badges")}>
          <StatTile tone="green" icon="check" label={t("Verified badges")} value={verified} />
        </button>
        <button type="button" className="text-left" onClick={() => go("badges")}>
          <StatTile
            tone="orange"
            icon="clock"
            label={t("Waiting for verification")}
            value={waiting}
          />
        </button>
        <button type="button" className="text-left" onClick={() => go("teachers")}>
          <StatTile
            tone="blue"
            icon="users"
            label={t("Teachers on the public page")}
            value={`${publicTeachers}/${a.teachers.length}`}
          />
        </button>
        <button type="button" className="text-left" onClick={() => go("mascot")}>
          <StatTile
            tone="purple"
            icon="star"
            label={t("Mascot moods set")}
            value={`${moodsSet}/4`}
          />
        </button>
      </div>
    </div>
  );
}

// ── identity: logo, words and colours, with a live preview ─────────────────────────────────
function IdentityTab({ a }: { a: BrandAdmin }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [d, setD] = useState<BrandProfileInput>({
    tagline: a.profile.tagline,
    about: a.profile.about,
    primaryColor: a.profile.primaryColor,
    accentColor: a.profile.accentColor,
  });
  const logoId = a.profile.logoImageId ?? null;
  const logo = useLibraryImage(logoId);
  const save = useMutation({
    mutationFn: () => platformApi.saveBrandProfile(s, d),
    onSuccess: (r) => (r.ok ? qc.invalidateQueries({ queryKey: ["brand"] }) : undefined),
  });
  const setLogo = useMutation({
    mutationFn: async (f: File | null) => {
      const id = f ? (await platformApi.uploadMediaImage(s, await shrinkImage(f, { keepAlpha: true }))).id : null;
      await platformApi.setBrandLogo(s, id);
    },
    onSuccess: () => {
      brandingChanged();
      return qc.invalidateQueries({ queryKey: ["brand"] });
    },
  });
  const hex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);
  const color = (k: "primaryColor" | "accentColor", label: string) => (
    <label className="block">
      {t(label)}
      <span className="mt-1 flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          className="h-10 w-12 cursor-pointer rounded-ogc border border-border bg-surface"
          value={hex(d[k]) ? d[k] : "#000000"}
          onChange={(e) => setD({ ...d, [k]: e.target.value })}
          disabled={!a.canManage}
        />
        <input
          className={field}
          value={d[k]}
          onChange={(e) => setD({ ...d, [k]: e.target.value })}
          disabled={!a.canManage}
        />
      </span>
    </label>
  );
  const primary = hex(d.primaryColor) ? d.primaryColor : a.profile.primaryColor;
  const accent = hex(d.accentColor) ? d.accentColor : a.profile.accentColor;
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[1fr_24rem]">
      <div className="space-y-5">
        <ToneCard
          title="Logo"
          sub={t("On your pages, the app header and your public pages.")}
          glyph="star"
          tone={1}
        >
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <div className="flex h-20 w-40 items-center justify-center rounded-2xl border border-dashed border-border bg-surface-2 p-2">
              {logo ? (
                <img src={logo} alt={t("Logo")} className="max-h-full max-w-full object-contain" />
              ) : (
                <span className="text-xs text-muted">{t("No logo yet")}</span>
              )}
            </div>
            {a.canManage ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative cursor-pointer rounded-full border border-border bg-surface px-4 py-2 text-sm font-semibold hover:bg-surface-2">
                    {t(
                      setLogo.isPending ? "Uploading…" : logo ? "Change the logo" : "Upload a logo",
                    )}
                    <input
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      aria-label={t("Upload a logo")}
                      className="absolute inset-0 cursor-pointer opacity-0"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setLogo.mutate(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {logoId ? (
                    <button
                      type="button"
                      className="text-xs font-medium text-muted hover:underline"
                      disabled={setLogo.isPending}
                      onClick={() => setLogo.mutate(null)}
                    >
                      {t("Remove the logo")}
                    </button>
                  ) : null}
                </div>
                <p className="text-xs text-muted">
                  {t("A wide PNG with a transparent background looks best.")}
                </p>
                {setLogo.isError ? (
                  <p role="alert" className="text-xs text-danger">
                    {t("Could not save the logo.")}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </ToneCard>
        <ToneCard
          title="Public profile"
          sub={t(
            "No phone numbers, e-mail addresses or links: visitors enquire through the course form and leads go to Admissions.",
          )}
          glyph="book"
          tone={0}
        >
          <section aria-label="Public profile" className="space-y-3 text-sm">
            {a.profile.updatedBy ? (
              <p className="text-xs text-muted">
                {t("Last saved by {who}.", { who: a.profile.updatedBy })}
              </p>
            ) : null}
            <label className="block">
              {t("Tagline")}
              <input
                className={field}
                value={d.tagline}
                onChange={(e) => setD({ ...d, tagline: e.target.value })}
                disabled={!a.canManage}
              />
            </label>
            <label className="block">
              {t("About")}
              <textarea
                className={field}
                rows={5}
                value={d.about}
                onChange={(e) => setD({ ...d, about: e.target.value })}
                disabled={!a.canManage}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              {color("primaryColor", "Primary color")}
              {color("accentColor", "Accent color")}
            </div>
            {a.canManage ? (
              <div className="flex items-center gap-2">
                <Button onClick={() => save.mutate()} disabled={save.isPending}>
                  {t("Save profile")}
                </Button>
                <Failure r={save.data} />
                {save.data?.ok ? <span role="status">{t("Saved.")}</span> : null}
              </div>
            ) : null}
          </section>
        </ToneCard>
      </div>
      <aside aria-label={t("Live preview")} className="space-y-3 lg:sticky lg:top-20">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          {t("Live preview")}
        </p>
        <div
          className="relative isolate overflow-hidden rounded-[1.75rem] border border-border bg-surface p-5 shadow-sm"
          style={{
            backgroundImage: `radial-gradient(120% 140% at 100% 0%, ${primary}26 0%, transparent 60%)`,
          }}
        >
          <svg
            className="pointer-events-none absolute -right-10 -top-12 -z-10"
            width={180}
            height={180}
            viewBox="0 0 220 220"
            fill="none"
            stroke={primary}
            strokeOpacity={0.25}
            strokeWidth={1.2}
            aria-hidden="true"
          >
            {[30, 52, 74, 96].map((r) => (
              <circle key={r} cx={110} cy={110} r={r} />
            ))}
          </svg>
          {logo ? (
            <img
              src={logo}
              alt=""
              className="mb-3 h-12 max-w-[10rem] rounded-lg bg-surface object-contain p-1 shadow-sm"
            />
          ) : (
            <span className="mb-3 block h-1.5 w-12 rounded-full" style={{ background: primary }} />
          )}
          <p className="font-brand text-xl font-bold tracking-tight">{a.org.name}</p>
          <p className="mt-1 text-sm text-muted">{d.tagline || t("Your tagline appears here.")}</p>
          <span
            className="mt-3 inline-flex rounded-full px-4 py-1.5 text-xs font-semibold text-white"
            style={{ background: primary }}
          >
            {t("Courses at {name} →", { name: a.org.name })}
          </span>
        </div>
        {d.about ? (
          <p className="line-clamp-5 whitespace-pre-line rounded-2xl border border-border bg-surface p-4 text-sm shadow-sm">
            {d.about}
          </p>
        ) : null}
        <div className="rounded-2xl border border-border bg-surface p-4 text-sm shadow-sm">
          <p className="mb-2 font-semibold">🏫 {t("Centers")}</p>
          <p className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: accent }} />
            {t("Your centers are listed here.")}
          </p>
        </div>
      </aside>
    </div>
  );
}

function BadgesTab({ a }: { a: BrandAdmin }) {
  const t = useT();
  const s = useSignedIn();
  return (
    <div className="space-y-5">
      <ToneCard
        title="Badges"
        sub={t(
          "Checked by someone at the organization other than the person who added it — against the issuer's register or by seeing the certificate.",
        )}
        glyph="check"
        tone={2}
      >
        {a.credentials.length ? (
          <ul aria-label="Badges" className="space-y-3">
            {a.credentials.map((c) => (
              <li
                key={c.id}
                data-testid={`cred-${c.id}`}
                className="rounded-2xl border border-border bg-surface p-3 text-sm"
              >
                <span className="text-xs text-muted">
                  {c.holder === "org" ? t("Organization") : `${t("Teacher")} · ${c.holderName}`}
                </span>
                <br />
                <CredentialLine c={c} />
                {a.canManage ? <Decide c={c} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("No badges yet.")}</p>
        )}
      </ToneCard>
      {a.canManage ? (
        <Card>
          <ClaimForm
            sources={a.sources}
            who="for the organization"
            onClaim={(c) => platformApi.claimOrgCredential(s, c)}
          />
        </Card>
      ) : null}
    </div>
  );
}

function TeachersTab({ a }: { a: BrandAdmin }) {
  const t = useT();
  return (
    <ToneCard
      title="Teachers on the public page"
      sub={t(
        "Each teacher decides for themselves (Public profile); staff cannot publish a teacher.",
      )}
      glyph="users"
      tone={3}
    >
      {a.teachers.length ? (
        <ul aria-label="Teachers' choice" className="grid gap-2 sm:grid-cols-2">
          {a.teachers.map((x) => (
            <li
              key={x.name}
              className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3 text-sm"
            >
              <span
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-fg"
                aria-hidden="true"
              >
                {initialsOf(x.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{x.name}</span>
                {x.isPublic ? (
                  <span className="block text-xs text-muted">
                    {t("public as “{name}”", { name: x.displayName ?? x.name })}
                  </span>
                ) : null}
              </span>
              <Chip tone={x.isPublic ? "success" : "muted"}>
                {t(x.isPublic ? "Public" : "Not public")}
              </Chip>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("No teachers yet.")}</p>
      )}
    </ToneCard>
  );
}

function Decide({ c }: { c: Credential }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [seen, setSeen] = useState(false);
  const [why, setWhy] = useState("");
  const act = useMutation({
    mutationFn: (verb: "verify" | "reject" | "withdraw") =>
      platformApi.decideCredential(s, c.id, verb, verb === "verify" ? { seen } : { reason: why }),
    onSuccess: (r) => (r.ok ? qc.invalidateQueries({ queryKey: ["brand"] }) : undefined),
  });
  if (c.status !== "claimed" && c.status !== "verified") return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      {c.status === "claimed" && c.mine ? (
        <span className="text-xs text-muted">{t("You added it — someone else verifies it.")}</span>
      ) : null}
      {c.status === "claimed" && !c.mine && c.source === "certificate" ? (
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} />
          {t("I have seen the certificate")}
        </label>
      ) : null}
      {c.status === "claimed" && !c.mine ? (
        <Button variant="ghost" onClick={() => act.mutate("verify")} disabled={act.isPending}>
          {t(c.source === "credly_mock" ? "Check & verify" : "Verify")}
        </Button>
      ) : null}
      <input
        aria-label={`Reason for ${c.id}`}
        placeholder={t("Reason (reject / withdraw)")}
        className="rounded-ogc border border-border bg-surface p-1 text-xs"
        value={why}
        onChange={(e) => setWhy(e.target.value)}
      />
      {c.status === "claimed" && !c.mine ? (
        <Button variant="ghost" onClick={() => act.mutate("reject")} disabled={act.isPending}>
          {t("Reject")}
        </Button>
      ) : null}
      <Button variant="ghost" onClick={() => act.mutate("withdraw")} disabled={act.isPending}>
        {t("Withdraw")}
      </Button>
      <Failure r={act.data} />
    </div>
  );
}

// ── teacher: my public profile ─────────────────────────────────────────────────────────────
export function MyPublicProfilePage() {
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["brand", "me", s.principalId],
    queryFn: () => platformApi.myPublicProfile(s),
  });
  if (q.isLoading) return <Spinner label="Loading your profile" />;
  if (q.isError)
    return <ErrorState message="Could not load your profile." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Teachers only" />;
  return <MyProfile p={q.data} />;
}

/* P-1 (owner 22/12): status chips of a teacher's own badges */
const CRED_TONE = {
  claimed: "warn",
  verified: "success",
  rejected: "danger",
  withdrawn: "muted",
} as const;

function MyBadge({ c }: { c: Credential }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const withdraw = useMutation({
    mutationFn: () => platformApi.withdrawMyCredential(s, c.id, why),
    onSuccess: (r) => (r.ok ? qc.invalidateQueries({ queryKey: ["brand"] }) : undefined),
  });
  const expired = c.expired && c.status === "verified";
  return (
    <li
      data-testid={`cred-${c.id}`}
      className="rounded-2xl border border-border bg-surface p-3 text-sm"
    >
      <div className="flex flex-wrap items-start gap-2">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{c.title}</span>
          <span className="block text-xs text-muted">
            {c.issuer} · {t(CREDENTIAL_SOURCE_LABEL[c.source])} · {c.badgeCode}
          </span>
          <span className="block text-xs text-muted">
            {t("issued {date}", { date: c.issuedOn })}
            {c.expiresOn ? ` · ${t("valid until {date}", { date: c.expiresOn })}` : ""}
            {c.note ? ` · ${c.note}` : ""}
          </span>
        </span>
        <Chip tone={expired ? "muted" : CRED_TONE[c.status]}>
          {t(expired ? "Expired" : STATUS_LABEL[c.status])}
        </Chip>
      </div>
      {c.status === "claimed" || c.status === "verified" ? (
        open ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              aria-label={t("Reason to withdraw")}
              placeholder={t("Reason to withdraw")}
              className="min-w-0 flex-1 rounded-full border border-border bg-surface px-3 py-1.5"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
            <Button variant="ghost" onClick={() => withdraw.mutate()} disabled={withdraw.isPending}>
              {t("Withdraw")}
            </Button>
            <button
              type="button"
              className="text-xs text-muted hover:underline"
              onClick={() => setOpen(false)}
            >
              {t("Cancel")}
            </button>
            <Failure r={withdraw.data} />
          </div>
        ) : (
          <button
            type="button"
            className="mt-2 text-xs font-medium text-danger hover:underline"
            onClick={() => setOpen(true)}
          >
            {t("Withdraw…")}
          </button>
        )
      ) : null}
    </li>
  );
}

function MyProfile({ p }: { p: MyPublicProfile }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [d, setD] = useState({ isPublic: p.isPublic, displayName: p.displayName, bio: p.bio });
  const [adding, setAdding] = useState(false);
  const save = useMutation({
    mutationFn: () => platformApi.saveMyPublicProfile(s, d),
    onSuccess: (r) => (r.ok ? qc.invalidateQueries({ queryKey: ["brand"] }) : undefined),
  });
  const shown = p.credentials.filter((c) => c.status === "verified" && !c.expired);
  const initials = (d.displayName || p.name)
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  const dirty = d.isPublic !== p.isPublic || d.displayName !== p.displayName || d.bio !== p.bio;
  return (
    <section className="space-y-5">
      <PageHeader
        title="My public profile"
        subtitle={`${p.name} · ${t("you decide what visitors see")}`}
      />
      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <ToneCard
          title="Profile"
          glyph="users"
          tone={0}
          action={
            <Chip tone={p.isPublic ? "success" : "muted"}>
              {t(p.isPublic ? "Shown" : "Hidden")}
            </Chip>
          }
        >
          <section aria-label="Profile" className="space-y-4 text-sm">
            <label className="flex cursor-pointer items-center gap-3 rounded-2xl bg-surface-2 p-3">
              <span className="relative inline-flex h-6 w-11 shrink-0">
                <input
                  type="checkbox"
                  role="switch"
                  className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
                  checked={d.isPublic}
                  onChange={(e) => setD({ ...d, isPublic: e.target.checked })}
                />
                <span
                  aria-hidden="true"
                  className={`absolute inset-0 rounded-full transition peer-focus-visible:ring-2 ${d.isPublic ? "bg-success" : "bg-border"}`}
                />
                <span
                  aria-hidden="true"
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${d.isPublic ? "left-[22px]" : "left-0.5"}`}
                />
              </span>
              <span className="font-medium">{t("Show my profile on the public pages")}</span>
            </label>
            <label className="block">
              <span className="font-medium">{t("Display name")}</span>
              <input
                className={field}
                maxLength={40}
                value={d.displayName}
                onChange={(e) => setD({ ...d, displayName: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="flex items-baseline justify-between font-medium">
                {t("Short bio (up to 400 characters)")}
                <span
                  className={`text-xs font-normal ${d.bio.length > 400 ? "text-danger" : "text-muted"}`}
                >
                  {d.bio.length}/400
                </span>
              </span>
              <textarea
                className={field}
                rows={4}
                placeholder={t(
                  "e.g. 8 years teaching IELTS; I love helping shy learners speak up.",
                )}
                value={d.bio}
                onChange={(e) => setD({ ...d, bio: e.target.value })}
              />
            </label>
            <p className="text-xs text-muted">
              {t(
                "When on, visitors of the public course pages see your display name, this short bio and your verified badges — on the courses whose classes you teach. No photo, no contact details. Turning it off removes it at once. Staff cannot turn it on for you.",
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => save.mutate()} disabled={save.isPending || !dirty}>
                {t("Save my profile")}
              </Button>
              <Failure r={save.data} />
              {save.data?.ok && !dirty ? <span role="status">{t("Saved.")}</span> : null}
            </div>
          </section>
        </ToneCard>

        <ToneCard
          title="What visitors see"
          sub={t("A preview of your block on the public course pages")}
          glyph="star"
          tone={1}
        >
          <div className={`space-y-3 transition ${d.isPublic ? "" : "opacity-50 grayscale"}`}>
            <div className="flex items-center gap-3">
              <span
                className="ogc-tone-solid inline-flex h-12 w-12 items-center justify-center rounded-full text-base font-bold"
                aria-hidden="true"
              >
                {initials}
              </span>
              <div className="min-w-0">
                <p className="truncate font-semibold">{d.displayName || p.name}</p>
                <p className="text-xs text-muted">{t("Teacher")}</p>
              </div>
            </div>
            {d.bio ? (
              <p className="whitespace-pre-line text-sm">{d.bio}</p>
            ) : (
              <p className="text-sm italic text-muted">{t("No bio yet.")}</p>
            )}
            {shown.length ? (
              <ul className="space-y-1.5">
                {shown.map((b) => (
                  <li
                    key={b.id}
                    className="flex items-start gap-2 rounded-xl bg-success-weak px-3 py-2 text-sm"
                  >
                    <span aria-hidden="true">✓</span>
                    <span className="min-w-0">
                      <span className="block font-medium">{b.title}</span>
                      <span className="block text-xs text-muted">{b.issuer}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">{t("Verified badges show here.")}</p>
            )}
          </div>
          {!d.isPublic ? (
            <p className="mt-3 rounded-xl bg-surface-2 p-3 text-xs text-muted">
              {t("Hidden: visitors do not see you while this is off.")}
            </p>
          ) : null}
          <div className="mt-4 border-t border-border pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
              {t("Shown on")}
            </p>
            {p.courses.length ? (
              <ul className="space-y-1 text-sm">
                {p.courses.map((c) => (
                  <li key={c.ref}>
                    {p.showcaseSlug ? (
                      <Link
                        className="text-brand hover:underline"
                        to={`/showcase/${p.showcaseSlug}/courses/${encodeURIComponent(c.ref)}`}
                        target="_blank"
                      >
                        {c.title} ↗
                      </Link>
                    ) : (
                      c.title
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">
                {t("No public course page has a class of yours yet.")}
              </p>
            )}
          </div>
        </ToneCard>
      </div>

      <ToneCard
        title="My badges"
        sub={t("Someone else with brand access verifies each badge before it is shown.")}
        glyph="check"
        tone={3}
        action={
          !adding ? (
            <Button variant="ghost" onClick={() => setAdding(true)}>
              + {t("Add a badge")}
            </Button>
          ) : null
        }
      >
        {adding ? (
          <div className="mb-4 rounded-2xl border border-dashed border-border p-4">
            <ClaimForm
              who="of yours"
              sources={p.sources}
              onClaim={(c) => platformApi.claimMyCredential(s, c)}
              onDone={() => setAdding(false)}
            />
            <button
              type="button"
              className="mt-2 text-xs text-muted hover:underline"
              onClick={() => setAdding(false)}
            >
              {t("Close")}
            </button>
          </div>
        ) : null}
        {p.credentials.length ? (
          <ul aria-label="My badges" className="grid gap-3 sm:grid-cols-2">
            {p.credentials.map((c) => (
              <MyBadge key={c.id} c={c} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("No badges yet.")}</p>
        )}
      </ToneCard>
    </section>
  );
}
