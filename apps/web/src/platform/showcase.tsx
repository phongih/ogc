/*
 * Public course showcase on the Platform (owner 23/11). Staff: a "Public showcase" card on a course
 * (on / off, offer, catalog course, learning needs — outside the immutable versions). Public (no
 * sign-in): the organizations with a showcase, an organization's courses ranked by fit for what
 * the visitor chooses (never by price), a course's page and a minimal enquiry form. Synthetic data.
 */
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LEARNING_NEEDS,
  SHOWCASE_OFFERS,
  type LearningNeed,
  type ShowcaseCard,
  type ShowcaseEnquiryKind,
  type ShowcaseOffer,
  type ShowcaseSettings,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../ui";
import { API_BASE, platformApi, publicLogoUrl } from "./client";
import { useI18n, useT } from "../i18n";
import {
  ContactFields,
  EMPTY_CONTACT,
  contactBody,
  contactReady,
  type ContactValue,
} from "../features/growth/ContactFields";
import { useSession, useSignedIn } from "./App";
import { ProviderBlock } from "./brand";
import { saveStudyPass, studyPass } from "./publicLearn";
import { forMode } from "./public/banks";

const NEED_LABEL: Record<LearningNeed, string> = {
  exam_prep: "Exam preparation",
  speaking_confidence: "Speaking confidence",
  school_support: "School support",
  work_english: "English for work",
  travel: "Travel",
  young_learner: "Young learners",
};
const OFFER_LABEL: Record<ShowcaseOffer, string> = {
  free: "Free",
  trial: "Free trial lesson",
  paid: "Paid",
};
const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(n)} ₫`;
const field = "mt-1 block w-full rounded-ogc border border-border bg-surface p-2";

function OfferLine({ c }: { c: Pick<ShowcaseCard, "offer" | "priceFromVnd"> }) {
  const { t, locale } = useI18n();
  return (
    <span>
      {/* "Paid" alone means "đã thanh toán" elsewhere in Vietnamese: a course with tuition here */}
      {c.offer === "paid" && locale.startsWith("vi") ? "Có học phí" : t(OFFER_LABEL[c.offer])}
      {c.offer !== "free" && c.priceFromVnd !== null
        ? ` · ${t(c.offer === "trial" ? "then from {price} / term" : "from {price} / term", { price: vnd(c.priceFromVnd) })}`
        : ""}
    </span>
  );
}

// ── staff: the course's showcase settings ──────────────────────────────────────────────────
export function ShowcaseSettingsCard() {
  const { ref = "" } = useParams();
  const session = useSession().session;
  if (session?.role !== "staff") return null;
  return <SettingsLoader courseRef={ref} />;
}

function SettingsLoader({ courseRef }: { courseRef: string }) {
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["showcase-settings", s.principalId, courseRef],
    queryFn: () => platformApi.showcaseSettings(s, courseRef),
  });
  if (!q.data) return null;
  return <SettingsForm key={JSON.stringify(q.data)} v={q.data} />;
}

/** A catalog code suggested from the Studio course: level + first words of the title. */
export function suggestCode(level: string, title: string): string {
  const words = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w && !["AND", "THE", "OF", "VA"].includes(w));
  const lv = level.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return [lv, ...words.filter((w) => w !== lv).slice(0, 2)].filter(Boolean).join("-").slice(0, 32);
}

function SettingsForm({ v }: { v: ShowcaseSettings }) {
  const s = useSignedIn();
  const t = useT();
  const qc = useQueryClient();
  const [d, setD] = useState({
    isPublic: v.isPublic,
    offer: v.offer,
    catalogCode: v.catalogCode ?? "",
    needs: v.needs,
  });
  const catalog =
    v.catalog ?? (v.catalogCode ? [{ code: v.catalogCode, name: v.catalogCode }] : []);
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState(() => suggestCode(v.level ?? "", v.title ?? ""));
  const [name, setName] = useState(v.title ?? "");
  const save = useMutation({
    mutationFn: () =>
      platformApi.saveShowcase(s, v.ref, { ...d, catalogCode: d.catalogCode || null }),
    onSuccess: (r) =>
      r.ok ? qc.invalidateQueries({ queryKey: ["showcase-settings"] }) : undefined,
  });
  const add = useMutation({
    mutationFn: () => platformApi.addCatalogCourse(s, code, name),
    onSuccess: async (r) => {
      if (!r.ok) return;
      // keep what was typed in the form: only the catalog list reloads
      qc.setQueryData<ShowcaseSettings>(["showcase-settings", s.principalId, v.ref], (old) =>
        old ? { ...old, catalog: [...(old.catalog ?? []), { code: r.code, name }] } : old,
      );
      setD((x) => ({ ...x, catalogCode: r.code }));
      setAdding(false);
      void qc.invalidateQueries({ queryKey: ["billing-options"] });
    },
  });
  const needCatalog = d.isPublic && !d.catalogCode;
  return (
    <Card className="mt-4">
      <section aria-label={t("Public showcase")} className="space-y-4 text-sm">
        <div>
          <h2 className="text-base font-semibold">{t("Public showcase")}</h2>
          <p className="mt-1 text-muted">
            {v.publishedVersion
              ? t(
                  "Visitors see the latest published version (v{n}); its content never changes here.",
                  {
                    n: v.publishedVersion,
                  },
                )
              : t("Publish a version first — only published courses can be shown.")}{" "}
            {t("Courses are ranked for each visitor by what they choose, never by price.")}
            {v.updatedBy ? ` ${t("Last set by {name}.", { name: v.updatedBy })}` : ""}
          </p>
        </div>
        {v.publicSlug === null ? (
          <p role="note" className="rounded-ogc border border-amber bg-amber-weak px-3 py-2">
            {t("Your school has no public address yet, so nothing shows to visitors.")}{" "}
            <Link className="font-semibold text-brand underline" to="/brand">
              {t("Set it on the Brand page")}
            </Link>
          </p>
        ) : null}
        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={d.isPublic}
            onChange={(e) => setD({ ...d, isPublic: e.target.checked })}
          />
          {t("Show on the public page")}
        </label>
        <label className="block">
          {t("Offer")}
          <select
            className={field}
            value={d.offer}
            onChange={(e) => setD({ ...d, offer: e.target.value as ShowcaseOffer })}
          >
            {SHOWCASE_OFFERS.map((o) => (
              <option key={o} value={o}>
                {t(OFFER_LABEL[o])}
              </option>
            ))}
          </select>
        </label>
        <div>
          <label className="block">
            {t("Catalog course (enquiries become Admissions leads for it)")}
            <select
              className={`${field} ${needCatalog ? "border-danger" : ""}`}
              value={d.catalogCode}
              onChange={(e) => setD({ ...d, catalogCode: e.target.value })}
            >
              <option value="">
                {catalog.length ? t("— choose —") : t("— the catalog is empty —")}
              </option>
              {catalog.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code === c.name ? c.code : `${c.code} · ${c.name}`}
                </option>
              ))}
            </select>
          </label>
          {!catalog.length ? (
            <p className="mt-1 text-xs text-muted">
              {t(
                "Your school has no course in its catalog yet. The catalog names what you enrol and charge for; add one here.",
              )}
            </p>
          ) : null}
          {adding ? (
            <form
              className="mt-2 space-y-2 rounded-ogc border border-border bg-surface-2 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                add.mutate();
              }}
            >
              <div className="grid gap-2 sm:grid-cols-[12rem_1fr]">
                <label className="block text-xs">
                  {t("Code")}
                  <input
                    className={field}
                    value={code}
                    maxLength={32}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                  />
                </label>
                <label className="block text-xs">
                  {t("Name")}
                  <input
                    className={field}
                    value={name}
                    maxLength={120}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="submit"
                  disabled={add.isPending || !code.trim() || name.trim().length < 2}
                >
                  {t("Add to the catalog")}
                </Button>
                <Button variant="ghost" onClick={() => setAdding(false)}>
                  {t("Cancel")}
                </Button>
                {add.data?.ok === false ? (
                  <span role="alert" className="text-danger">
                    {t(add.data.detail ?? add.data.reason)}
                  </span>
                ) : null}
              </div>
            </form>
          ) : (
            <button
              type="button"
              className="mt-2 text-sm font-semibold text-brand hover:underline"
              onClick={() => setAdding(true)}
            >
              + {t("New catalog course")}
            </button>
          )}
        </div>
        <fieldset>
          <legend>{t("Serves these learning needs")}</legend>
          <p className="text-xs text-muted">
            {t(
              "Tag “Young learners” to show the course in the public page's Kids mode; the others show in Adult mode.",
            )}
          </p>
          <div className="mt-1 flex flex-wrap gap-2">
            {LEARNING_NEEDS.map((n) => {
              const on = d.needs.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setD({ ...d, needs: on ? d.needs.filter((x) => x !== n) : [...d.needs, n] })
                  }
                  className={`rounded-full border px-3 py-1 ${on ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface"}`}
                >
                  {t(NEED_LABEL[n])}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => save.mutate()} disabled={save.isPending || needCatalog}>
            {t("Save showcase")}
          </Button>
          {needCatalog ? (
            <span className="text-xs text-muted">
              {t("Choose or add a catalog course to show it.")}
            </span>
          ) : null}
          {save.data?.ok === false ? (
            <span role="alert" className="text-danger">
              {t(save.data.detail ?? save.data.reason)}
            </span>
          ) : null}
          {save.data?.ok ? <span className="text-success-ink">✔ {t("Saved")}</span> : null}
          {d.isPublic && v.publishedVersion && v.publicSlug ? (
            <Link className="text-brand underline" to={`/showcase/${v.publicSlug}`}>
              {t("Open the public page")}
            </Link>
          ) : null}
        </div>
      </section>
    </Card>
  );
}

// ── public pages ───────────────────────────────────────────────────────────────────────────
// ── public pages (PB-1: in the style of the app, Vietnamese by default) ────────────────────

/** A cover as visitors see it: the school's image (public route) or an Unsplash photo with credit. */
function PublicCoverArt({
  slug,
  c,
  className = "",
  credit = false,
}: {
  slug: string;
  c: Pick<ShowcaseCard, "ref" | "cover" | "title">;
  className?: string;
  credit?: boolean;
}) {
  const t = useT();
  const cover = c.cover;
  const src = !cover
    ? null
    : cover.kind === "unsplash"
      ? cover.url
      : `${API_BASE}/v1/public/showcase/${encodeURIComponent(slug)}/courses/${encodeURIComponent(c.ref)}/cover`;
  return (
    <div
      className={`relative overflow-hidden ${className}`}
      style={{
        background:
          cover?.kind === "unsplash" && cover.color
            ? cover.color
            : "linear-gradient(135deg, var(--cat-learn-weak), var(--cat-practice-weak))",
      }}
    >
      {src ? (
        <img
          src={src}
          alt={cover?.kind === "unsplash" ? (cover.alt ?? "") : ""}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <span
          className="absolute inset-0 flex items-center justify-center text-5xl opacity-60"
          aria-hidden="true"
        >
          📘
        </span>
      )}
      {credit && cover?.kind === "unsplash" ? (
        <a
          href={`${cover.author.profileUrl}?utm_source=ogc_learning&utm_medium=referral`}
          target="_blank"
          rel="noreferrer"
          className="absolute bottom-2 left-2 max-w-[80%] truncate rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] text-white"
        >
          {t("Photo by {name} on Unsplash", { name: cover.author.name })}
        </a>
      ) : null}
    </div>
  );
}

/** The top of a public page, framed by the school's colour. */
export function PublicHero({
  color,
  title,
  subtitle,
  logo,
  children,
}: {
  color?: string;
  /** BR-1: the school's logo address, when it has one */
  logo?: string;
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  const c = color || "var(--ogc-brand)";
  return (
    <header
      className="relative isolate overflow-hidden rounded-[2rem] border border-border bg-surface p-6 shadow-sm sm:p-8"
      style={{
        backgroundImage: `radial-gradient(120% 140% at 100% 0%, ${c}22 0%, transparent 60%)`,
      }}
    >
      <svg
        className="pointer-events-none absolute -right-10 -top-12 -z-10"
        width={220}
        height={220}
        viewBox="0 0 220 220"
        fill="none"
        stroke={c}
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
          className="mb-3 h-14 max-w-[12rem] rounded-xl bg-surface object-contain p-1 shadow-sm"
        />
      ) : (
        <span
          className="mb-3 block h-1.5 w-14 rounded-full"
          style={{ background: c }}
          aria-hidden="true"
        />
      )}
      <h1 className="font-brand text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      {subtitle ? <p className="mt-2 max-w-2xl text-muted">{subtitle}</p> : null}
      {children ? <div className="mt-4">{children}</div> : null}
    </header>
  );
}

export function ShowcaseHomePage() {
  const t = useT();
  const q = useQuery({ queryKey: ["showcase-orgs"], queryFn: () => platformApi.showcaseOrgs() });
  if (q.isLoading) return <Spinner label="Loading courses" />;
  if (q.isError)
    return <ErrorState message="Could not load courses." onRetry={() => q.refetch()} />;
  return (
    <section className="space-y-5">
      <PublicHero title={t("Courses")} subtitle={t("Find an English course")} />
      {q.data?.length ? (
        <ul className="grid gap-4 sm:grid-cols-2" aria-label="Organizations">
          {q.data.map((o, i) => (
            <li key={o.slug}>
              <section
                data-tone={i % 4}
                className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
              >
                <div className="ogc-tone-head flex items-center gap-3 p-5">
                  <span
                    className="ogc-tone-solid inline-flex h-12 w-12 items-center justify-center rounded-2xl text-base font-bold"
                    aria-hidden="true"
                  >
                    {o.name
                      .replace(/[^\p{L}\p{N} ]/gu, "")
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0]?.toUpperCase())
                      .join("")}
                  </span>
                  <div className="min-w-0">
                    <Link
                      className="block truncate text-lg font-semibold hover:underline"
                      to={`/showcase/${o.slug}`}
                    >
                      {o.name}
                    </Link>
                    <span className="text-sm text-muted">{t("{n} courses", { n: o.courses })}</span>
                  </div>
                </div>
              </section>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No courses on show yet." />
      )}
    </section>
  );
}

export function ShowcaseOrgPage({
  audience,
  initialLevel = "",
  initialNeeds = [],
  hideHero = false,
  kids = false,
  filters = "all",
}: {
  /** PB-5: Kids mode has its own (age) filter; Adult mode its own goal chips */
  filters?: "all" | "selects" | "none";
  /** PB-5: the mode's courses only (Kids: tagged Young learners; Adult: the rest) */
  audience?: "kids" | "adult";
  initialLevel?: string;
  initialNeeds?: LearningNeed[];
  hideHero?: boolean;
  kids?: boolean;
} = {}) {
  const t = useT();
  const { org = "" } = useParams();
  const [level, setLevel] = useState(initialLevel);
  const [center, setCenter] = useState("");
  const [needs, setNeeds] = useState<LearningNeed[]>(initialNeeds);
  const q = useQuery({
    queryKey: ["showcase", org, level, center, needs],
    queryFn: () => platformApi.showcasePage(org, { level, center, needs }),
  });
  if (q.isLoading && !q.data) return <Spinner label="Loading courses" />;
  if (q.isError)
    return <ErrorState message="Could not load courses." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Not found" hint="This organization has no public page." />;
  const p = q.data;
  const courses = audience ? forMode(p.courses, audience) : p.courses;
  const needChoices = p.needs.filter((n) => !audience || n !== "young_learner");
  return (
    <section className="space-y-5">
      {hideHero ? null : (
        <PublicHero
          color={p.brand?.primaryColor}
          logo={p.brand?.hasLogo ? publicLogoUrl(p.org.slug) : undefined}
          title={t("Courses at {name}", { name: p.org.name })}
          subtitle={p.brand?.tagline || undefined}
        >
          <Link
            to={`/showcase/${p.org.slug}/about`}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2"
          >
            {t("About {name} — centers, verified badges, teachers", { name: p.org.name })} →
          </Link>
        </PublicHero>
      )}
      {filters === "none" ? null : (
        <section
          aria-label="What are you looking for?"
          className="space-y-3 rounded-ogc-lg border border-border bg-surface p-5 text-sm shadow-sm"
        >
          <div>
            <p className="font-semibold">{t("What are you looking for?")}</p>
            <p className="text-xs text-muted">
              {t(
                "Courses are ordered by how well they fit your choices — never by price. Nothing you choose is stored.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="flex items-center gap-2">
              <span className="sr-only">{t("Level")}</span>
              <select
                aria-label="Level"
                className="rounded-full border border-border bg-surface px-4 py-2"
                value={level}
                onChange={(e) => setLevel(e.target.value)}
              >
                <option value="">{t("Any level")}</option>
                {p.levels.map((l) => (
                  <option key={l} value={l}>
                    {t("Level {level}", { level: l })}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <span className="sr-only">{t("Center")}</span>
              <select
                aria-label="Center"
                className="rounded-full border border-border bg-surface px-4 py-2"
                value={center}
                onChange={(e) => setCenter(e.target.value)}
              >
                <option value="">{t("Any center")}</option>
                {p.centers.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {filters === "all" ? (
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">{t("Learning needs")}</legend>
              {needChoices.map((n) => {
                const on = needs.includes(n);
                return (
                  <label
                    key={n}
                    className={`relative flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 ${on ? "border-brand bg-brand-weak font-medium" : "border-border bg-surface"}`}
                  >
                    <input
                      type="checkbox"
                      className="absolute inset-0 cursor-pointer opacity-0"
                      checked={on}
                      onChange={(e) =>
                        setNeeds(e.target.checked ? [...needs, n] : needs.filter((x) => x !== n))
                      }
                    />
                    {on ? "✓ " : ""}
                    {t(NEED_LABEL[n])}
                  </label>
                );
              })}
            </fieldset>
          ) : null}
        </section>
      )}
      <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Courses">
        {courses.map((c) => (
          <li key={c.ref}>
            <article
              className={`flex h-full flex-col overflow-hidden border bg-surface shadow-sm transition hover:shadow-md ${kids ? "rounded-[1.75rem] border-2 border-[#ffd36e] hover:-translate-y-0.5" : "rounded-ogc-lg border-border"}`}
            >
              <PublicCoverArt slug={p.org.slug} c={c} className="aspect-[16/9]" />
              <div className="flex flex-1 flex-col gap-2 p-4">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="rounded-full bg-brand-weak px-2 py-0.5 font-semibold text-brand-ink">
                    {t("Level {level}", { level: c.level })}
                  </span>
                  <span className="rounded-full bg-surface-2 px-2 py-0.5">
                    {t("{n} lessons", { n: c.lessons })}
                  </span>
                </div>
                <Link
                  to={`/showcase/${p.org.slug}/${c.ref}`}
                  className="text-lg font-semibold leading-snug hover:underline"
                >
                  {c.title}
                </Link>
                <p className="line-clamp-3 text-sm text-muted">{c.summary}</p>
                <p className="text-sm font-medium" style={{ color: "var(--cat-adapt)" }}>
                  <OfferLine c={c} />
                </p>
                <p className="text-xs text-muted">
                  🏫 {c.centers.length ? c.centers.join(" · ") : t("Self-study — no class needed")}
                </p>
                {c.fit.reasons.length ? (
                  <ul
                    className="mt-auto space-y-0.5 rounded-xl bg-success-weak px-3 py-2 text-xs text-success-ink"
                    aria-label={`Why ${c.title} fits`}
                  >
                    {c.fit.reasons.map((r) => (
                      <li key={r}>✓ {r}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </article>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ShowcaseCoursePage() {
  const t = useT();
  const { org = "", ref = "" } = useParams();
  const q = useQuery({
    queryKey: ["showcase-course", org, ref],
    queryFn: () => platformApi.showcaseCourse(org, ref),
  });
  if (q.isLoading) return <Spinner label="Loading the course" />;
  if (q.isError)
    return <ErrorState message="Could not load the course." onRetry={() => q.refetch()} />;
  if (!q.data) return <EmptyState title="Course not found" hint="It is not on show." />;
  const c = q.data;
  return (
    <section className="space-y-5">
      <header className="overflow-hidden rounded-[2rem] border border-border bg-surface shadow-sm">
        <PublicCoverArt
          slug={c.org.slug}
          c={c}
          className={c.cover ? "aspect-[21/8]" : "h-28"}
          credit
        />
        <div className="space-y-3 p-6">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-full bg-brand-weak px-2.5 py-0.5 font-semibold text-brand-ink">
              {t("Level {level}", { level: c.level })}
            </span>
            <span className="rounded-full bg-surface-2 px-2.5 py-0.5">
              {t("{n} lessons", { n: c.lessons })}
            </span>
            {c.needs.map((n) => (
              <span key={n} className="rounded-full bg-surface-2 px-2.5 py-0.5">
                {t(NEED_LABEL[n])}
              </span>
            ))}
          </div>
          <h1 className="font-brand text-3xl font-bold tracking-tight">{c.title}</h1>
          <p className="text-sm text-muted">{c.org.name}</p>
          <p>{c.summary}</p>
          <p className="text-base font-semibold" style={{ color: "var(--cat-adapt)" }}>
            <OfferLine c={c} />
          </p>
          <p className="text-sm text-muted">
            🏫{" "}
            {c.centers.length
              ? t("Classes at {centers}", { centers: c.centers.join(" · ") })
              : t("Self-study — no class needed")}
          </p>
        </div>
      </header>
      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-5">
          <section
            data-tone={0}
            className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
          >
            <h2 className="ogc-tone-head p-4 font-semibold">🗺️ {t("Learning path")}</h2>
            <ol className="space-y-2 p-4 text-sm" aria-label="Learning path">
              {c.path.map((l, i) => (
                <li key={i} className="flex items-center gap-3">
                  <span
                    className="ogc-tone-solid inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                    aria-hidden="true"
                  >
                    {i + 1}
                  </span>
                  {l.title}
                </li>
              ))}
            </ol>
          </section>
          <ProviderBlock
            slug={c.org.slug}
            name={c.org.name}
            brand={c.brand}
            instructors={c.instructors}
          />
        </div>
        <div>
          <Enquiry
            slug={c.org.slug}
            school={c.org.name}
            courseRef={c.ref}
            offer={c.offer}
            centers={c.allCenters}
          />
        </div>
      </div>
      <Link to={`/showcase/${c.org.slug}`} className="inline-block text-sm text-brand">
        ← {t("All courses at {name}", { name: c.org.name })}
      </Link>
    </section>
  );
}

function Enquiry(props: {
  slug: string;
  school: string;
  courseRef: string;
  offer: ShowcaseOffer;
  centers: string[];
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [center, setCenter] = useState(props.centers[0] ?? "");
  const [kind, setKind] = useState<ShowcaseEnquiryKind>(
    props.offer === "trial" ? "trial" : "consult",
  );
  const [needs, setNeeds] = useState<LearningNeed[]>([]);
  const [contact, setContact] = useState<ContactValue>(EMPTY_CONTACT);
  const nav = useNavigate();
  const learnPath = `/showcase/${props.slug}/${props.courseRef}/learn`;
  const [hasPass] = useState(() => !!studyPass(props.slug, props.courseRef));
  const send = useMutation({
    mutationFn: () =>
      platformApi.showcaseEnquire(props.slug, props.courseRef, {
        learnerName: name,
        centerName: center,
        kind,
        needs,
        ...contactBody(contact),
      }),
    onSuccess: (r) => {
      // PB-4: a free course opens at once
      if (r.ok && r.pass) {
        saveStudyPass(props.slug, props.courseRef, r.pass);
        nav(learnPath);
      }
    },
  });
  if (hasPass && props.offer === "free" && !send.data)
    return (
      <section className="rounded-ogc-lg border border-border bg-success-weak p-6 text-center shadow-sm">
        <p className="text-4xl" aria-hidden="true">
          📖
        </p>
        <p className="mt-2 text-lg font-semibold">{t("You can study this course for free")}</p>
        <Link
          to={learnPath}
          className="mt-3 inline-flex items-center gap-2 rounded-full bg-success px-6 py-2.5 font-semibold text-white shadow"
        >
          {t("Continue learning")} →
        </Link>
        <p className="mt-2 text-xs text-muted">{t("Your progress is kept on this device.")}</p>
      </section>
    );
  if (send.data?.ok)
    return (
      <section className="rounded-ogc-lg border border-border bg-success-weak p-6 text-center shadow-sm">
        <p className="text-4xl" aria-hidden="true">
          🎉
        </p>
        <p role="status" className="mt-2 text-lg font-semibold">
          {t("Thank you — the center will be in touch.")}
        </p>
        <p className="text-sm text-muted">
          {t("The center sees your request in its admissions list.")}
        </p>
      </section>
    );
  const input = "mt-1 block w-full rounded-2xl border border-border bg-surface px-4 py-2.5";
  return (
    <section
      aria-label="Ask about this course"
      data-tone={3}
      className="ogc-tone sticky top-4 overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm"
    >
      <div className="ogc-tone-head p-4">
        <h2 className="text-base font-semibold">
          {t(
            props.offer === "trial"
              ? "Book a trial lesson or ask us"
              : props.offer === "free"
                ? "Sign up and start learning now"
                : "Ask about this course",
          )}
        </h2>
        {props.offer === "free" ? (
          <p className="mt-1 text-xs text-muted">
            {t("Free: the lessons open right after you send this form — no account needed.")}
          </p>
        ) : null}
        <p className="text-xs text-muted">
          {t("The center calls you back to talk about the course.")}
        </p>
      </div>
      <div className="space-y-3 p-4">
        {props.offer === "trial" ? (
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">{t("What would you like?")}</legend>
            {(["trial", "consult"] as const).map((k) => (
              <label
                key={k}
                className={`relative flex cursor-pointer items-center justify-center gap-1.5 rounded-2xl border px-3 py-2 ${kind === k ? "border-brand bg-brand-weak font-semibold" : "border-border"}`}
              >
                <input
                  type="radio"
                  className="absolute inset-0 cursor-pointer opacity-0"
                  checked={kind === k}
                  onChange={() => setKind(k)}
                />
                {t(k === "trial" ? "A trial lesson" : "A consultation")}
              </label>
            ))}
          </fieldset>
        ) : null}
        <label className="block">
          <span className="font-medium">{t("Learner's name")}</span>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className="font-medium">{t("Center")}</span>
          <select className={input} value={center} onChange={(e) => setCenter(e.target.value)}>
            {props.centers.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <ContactFields value={contact} onChange={setContact} school={props.school} />
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="mb-1 text-xs text-muted">{t("What do you need? (optional)")}</legend>
          {LEARNING_NEEDS.map((n) => {
            const on = needs.includes(n);
            return (
              <label
                key={n}
                className={`relative flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${on ? "border-brand bg-brand-weak font-medium" : "border-border"}`}
              >
                <input
                  type="checkbox"
                  className="absolute inset-0 cursor-pointer opacity-0"
                  checked={on}
                  onChange={(e) =>
                    setNeeds(e.target.checked ? [...needs, n] : needs.filter((x) => x !== n))
                  }
                />
                {on ? "✓ " : ""}
                {t(NEED_LABEL[n])}
              </label>
            );
          })}
        </fieldset>
        <Button
          className="w-full"
          onClick={() => send.mutate()}
          disabled={send.isPending || !name.trim() || !contactReady(contact)}
        >
          {t(props.offer === "free" ? "Send and start learning" : "Send")}
        </Button>
        {send.data && !send.data.ok ? (
          <p role="alert" className="text-danger">
            {t("Not sent: {why}", { why: t(send.data.detail ?? send.data.reason) })}
          </p>
        ) : null}
      </div>
    </section>
  );
}
