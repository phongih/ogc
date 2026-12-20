// Organization wizard (OGC-ADR-051, platform admin only): organization & public link → brand →
// first admin → first center → review & submit. A submitted organization is provisioned on the
// server by the operator (a new organization needs its own login in the IIOS kernel).
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, PageHeader, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { useSession } from "../App";
import { platformApi, type OrgPlanData } from "../client";
import { PRESETS } from "../appearance/presets";
import { setupReasonOf } from "./CenterWizard";
import {
  CenterInfoFields,
  Field,
  ReviewRow,
  RoomsEditor,
  Wizard,
  centerInfoProblem,
  inputClass,
  roomsProblem,
  useDraft,
  type WizardStep,
} from "./wizard";

const RESERVED = new Set([
  "admin", "api", "app", "apps", "assets", "auth", "help", "icons", "join", "login", "logout", "mail", "manifest",
  "offline", "ogc", "platform", "public", "settings", "setup", "showcase", "signin", "signup", "static", "support",
  "sw", "v1", "www",
]);
/** A public link from a name: Vietnamese letters without marks, words joined by dashes. */
export function slugify(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/g, "");
}
export function slugLocalProblem(s: string): string | null {
  if (s.length < 3 || s.length > 30 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s))
    return "The public link uses 3–30 lower-case letters, digits and dashes.";
  if (RESERVED.has(s)) return "This word is reserved. Choose another public link.";
  return null;
}
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const HEX = /^#[0-9a-f]{6}$/;
const BRAND_PAIRS = [
  ["#1a73e8", "#f9ab00"],
  ["#0f766e", "#f59e0b"],
  ["#b91c1c", "#1e3a8a"],
  ["#7c3aed", "#10b981"],
  ["#0e7490", "#e11d48"],
  ["#1f2937", "#eab308"],
] as const;

type SlugCheck = { value: string; state: "checking" | "ok" | "taken" | "error" };

export function orgSteps(slug: SlugCheck | null): WizardStep<OrgPlanData>[] {
  return [
    {
      title: "Organization & public link",
      hint: "The organization's name, its public page address and how to reach it.",
      problem: (d) => {
        const i = d.info ?? {};
        if ((i.name ?? "").trim().length < 2) return "Enter the organization's name.";
        const local = slugLocalProblem(i.slug ?? "");
        if (local) return local;
        if (!slug || slug.value !== i.slug || slug.state === "checking") return "Checking the public link…";
        if (slug.state === "taken") return "This public link is already taken.";
        if (slug.state === "error") return "Could not check the public link. Try again.";
        if ((i.phone ?? "").replace(/\D/g, "").length < 8 || !/^[0-9 +().-]{0,20}$/.test(i.phone ?? "")) return "Enter a phone number.";
        if (!/^[0-9]{10}(-[0-9]{3})?$/.test((i.taxCode ?? "").trim())) return "The tax code has 10 digits (or 10 digits, a dash and 3 more for a branch).";
        return null;
      },
      render: (d, set) => <InfoStep d={d} set={set} slug={slug} />,
    },
    {
      title: "Brand",
      hint: "Colours, a short tagline and the default background everyone sees.",
      problem: (d) => (HEX.test(d.brand?.primaryColor ?? "") && HEX.test(d.brand?.accentColor ?? "") ? null : "Choose the two brand colours."),
      render: (d, set) => <BrandStep d={d} set={set} />,
    },
    {
      title: "First admin",
      hint: "The person who will run the organization. They sign in with this Google account.",
      problem: (d) => {
        if (!(d.admin?.name ?? "").trim()) return "Enter the admin's name.";
        if (!EMAIL.test((d.admin?.email ?? "").trim())) return "Enter the admin's Google e-mail.";
        return null;
      },
      render: (d, set) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name">
            <input className={inputClass} value={d.admin?.name ?? ""} maxLength={120} onChange={(e) => set((x) => ({ ...x, admin: { ...x.admin, name: e.target.value } }))} />
          </Field>
          <Field label="Google e-mail" hint="An invitation to sign in is prepared for this address.">
            <input className={inputClass} type="email" inputMode="email" autoComplete="off" value={d.admin?.email ?? ""} maxLength={254} onChange={(e) => set((x) => ({ ...x, admin: { ...x.admin, email: e.target.value } }))} />
          </Field>
        </div>
      ),
    },
    {
      title: "First center",
      hint: "Where the organization starts. Staff, courses and classes are added after it opens.",
      problem: (d) => centerInfoProblem(d.center?.info) ?? roomsProblem(d.center?.rooms),
      render: (d, set) => (
        <div className="space-y-6">
          <CenterInfoFields info={d.center?.info ?? {}} onChange={(info) => set((x) => ({ ...x, center: { ...x.center, info } }))} />
          <div>
            <StepHeading text="Rooms" />
            <RoomsEditor rooms={d.center?.rooms ?? []} onChange={(rooms) => set((x) => ({ ...x, center: { ...x.center, rooms } }))} />
          </div>
        </div>
      ),
    },
    { title: "Review & submit", render: (d) => <OrgReview d={d} /> },
  ];
}

function StepHeading({ text }: { text: string }) {
  const t = useT();
  return <h3 className="mb-2 text-sm font-semibold">{t(text)}</h3>;
}

function InfoStep({ d, set, slug }: { d: OrgPlanData; set: (c: (d: OrgPlanData) => OrgPlanData) => void; slug: SlugCheck | null }) {
  const t = useT();
  const i = d.info ?? {};
  // the link follows the name until it is edited by hand
  const [linked, setLinked] = useState(!i.slug || i.slug === slugify(i.name ?? ""));
  const status =
    i.slug && !slugLocalProblem(i.slug) && slug?.value === i.slug
      ? { checking: "Checking…", ok: "Available", taken: "Already taken", error: "Could not check" }[slug.state]
      : "";
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Organization name" hint="e.g. Anh Ngữ London">
          <input
            className={inputClass}
            value={i.name ?? ""}
            maxLength={80}
            autoFocus
            onChange={(e) => {
              const name = e.target.value;
              set((x) => ({ ...x, info: { ...x.info, name, ...(linked ? { slug: slugify(name) } : {}) } }));
            }}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label="Public link" hint="Used for the organization's public course page. Only lower-case letters, digits and dashes.">
          <div className="flex items-stretch overflow-hidden rounded-ogc border border-border focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-weak">
            <span className="flex items-center bg-surface-2 px-3 text-sm text-muted">/showcase/</span>
            <input
              className="min-w-0 flex-1 bg-surface px-3 py-2 text-sm focus:outline-none"
              value={i.slug ?? ""}
              maxLength={30}
              onChange={(e) => {
                setLinked(false);
                set((x) => ({ ...x, info: { ...x.info, slug: e.target.value.toLowerCase() } }));
              }}
            />
          </div>
        </Field>
        {status ? (
          <p role="status" className={`mt-1 text-xs ${slug?.state === "ok" ? "text-success-ink" : slug?.state === "checking" ? "text-muted" : "text-danger"}`}>
            {t(status)}
          </p>
        ) : null}
      </div>
      <Field label="Phone">
        <input className={inputClass} type="tel" inputMode="tel" value={i.phone ?? ""} maxLength={20} onChange={(e) => set((x) => ({ ...x, info: { ...x.info, phone: e.target.value } }))} />
      </Field>
      <Field label="Tax code (business registration number)" hint="Typed in only; no papers are uploaded.">
        <input className={inputClass} inputMode="numeric" value={i.taxCode ?? ""} maxLength={14} onChange={(e) => set((x) => ({ ...x, info: { ...x.info, taxCode: e.target.value } }))} />
      </Field>
    </div>
  );
}

function BrandStep({ d, set }: { d: OrgPlanData; set: (c: (d: OrgPlanData) => OrgPlanData) => void }) {
  const t = useT();
  const b = d.brand ?? {};
  const setB = (patch: Partial<NonNullable<OrgPlanData["brand"]>>) => set((x) => ({ ...x, brand: { ...x.brand, ...patch } }));
  const backgrounds = PRESETS.filter((p) => p.kind === "color" || p.kind === "gradient");
  const primary = HEX.test(b.primaryColor ?? "") ? b.primaryColor! : "#1a73e8";
  const accent = HEX.test(b.accentColor ?? "") ? b.accentColor! : "#f9ab00";
  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-sm font-medium">{t("Suggested pairs")}</p>
        <div className="flex flex-wrap gap-2">
          {BRAND_PAIRS.map(([p, a]) => (
            <button
              key={p + a}
              type="button"
              aria-label={t("Use colours {p} and {a}", { p, a })}
              aria-pressed={b.primaryColor === p && b.accentColor === a}
              onClick={() => setB({ primaryColor: p, accentColor: a })}
              className="flex overflow-hidden rounded-full border border-border aria-pressed:ring-2 aria-pressed:ring-brand"
            >
              <span className="h-8 w-8" style={{ background: p }} />
              <span className="h-8 w-8" style={{ background: a }} />
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Main colour">
          <input type="color" className="h-10 w-full cursor-pointer rounded-ogc border border-border bg-surface" value={primary} onChange={(e) => setB({ primaryColor: e.target.value.toLowerCase() })} />
        </Field>
        <Field label="Accent colour">
          <input type="color" className="h-10 w-full cursor-pointer rounded-ogc border border-border bg-surface" value={accent} onChange={(e) => setB({ accentColor: e.target.value.toLowerCase() })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Tagline" hint="Optional, at most 120 characters.">
            <input className={inputClass} value={b.tagline ?? ""} maxLength={120} onChange={(e) => setB({ tagline: e.target.value })} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Default background">
            <select className={inputClass} value={b.background ?? ""} onChange={(e) => setB({ background: e.target.value || undefined })}>
              <option value="">{t("Plain (default)")}</option>
              {backgrounds.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(p.label)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
      <div className="rounded-ogc border border-border p-4" aria-label={t("Preview")}>
        <p className="text-xs uppercase tracking-wide text-muted">{t("Preview")}</p>
        <p className="mt-1 text-lg font-bold" style={{ color: primary }}>
          {d.info?.name || t("Organization name")}
        </p>
        {b.tagline ? <p className="text-sm text-muted">{b.tagline}</p> : null}
        <span className="mt-3 inline-block rounded-full px-4 py-1.5 text-sm font-semibold text-white" style={{ background: primary }}>
          {t("Enquire")}
        </span>{" "}
        <span className="mt-3 inline-block rounded-full px-3 py-1 text-xs font-semibold" style={{ background: accent, color: "#111" }}>
          {t("New")}
        </span>
      </div>
    </div>
  );
}

function OrgReview({ d }: { d: OrgPlanData }) {
  const t = useT();
  const bg = PRESETS.find((p) => p.id === d.brand?.background);
  return (
    <div className="space-y-4">
      <dl>
        <ReviewRow label="Organization name">{d.info?.name}</ReviewRow>
        <ReviewRow label="Public link">/showcase/{d.info?.slug}</ReviewRow>
        <ReviewRow label="Phone">{d.info?.phone}</ReviewRow>
        <ReviewRow label="Tax code">{d.info?.taxCode}</ReviewRow>
        <ReviewRow label="Brand">
          <span className="inline-flex items-center gap-2">
            <span className="inline-block h-4 w-4 rounded-full" style={{ background: d.brand?.primaryColor }} />
            <span className="inline-block h-4 w-4 rounded-full" style={{ background: d.brand?.accentColor }} />
            {d.brand?.tagline}
          </span>
        </ReviewRow>
        <ReviewRow label="Default background">{bg ? t(bg.label) : t("Plain (default)")}</ReviewRow>
        <ReviewRow label="First admin">
          {d.admin?.name} · {d.admin?.email}
        </ReviewRow>
        <ReviewRow label="First center">
          {[d.center?.info?.name, d.center?.info?.address].filter(Boolean).join(" · ")}
          {(d.center?.rooms ?? []).length ? ` · ${t("{n} rooms", { n: (d.center?.rooms ?? []).length })}` : ""}
        </ReviewRow>
      </dl>
      <p className="rounded-ogc bg-surface-2 p-3 text-sm text-muted">
        {t("After you submit, the answers are locked and the organization waits for provisioning on the server. The first admin is invited when it is provisioned.")}
      </p>
    </div>
  );
}

export function OrgWizardPage() {
  const t = useT();
  const { id = "" } = useParams();
  const { session } = useSession();
  const qc = useQueryClient();
  const w = useDraft<OrgPlanData>(id);
  const [slug, setSlug] = useState<SlugCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wanted = w.data?.info?.slug ?? "";

  // check the public link on the server 400 ms after it stops changing
  useEffect(() => {
    if (!session || !wanted || slugLocalProblem(wanted)) return undefined;
    setSlug({ value: wanted, state: "checking" });
    let live = true;
    const timer = window.setTimeout(() => {
      platformApi
        .checkSlug(session, wanted, id)
        .then((r) => live && setSlug({ value: wanted, state: r.ok ? "ok" : "taken" }))
        .catch(() => live && setSlug({ value: wanted, state: "error" }));
    }, 400);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [session, wanted, id]);

  const steps = useMemo(() => orgSteps(slug), [slug]);
  const submit = useMutation({
    mutationFn: async () => {
      await w.flush();
      return platformApi.submitOrg(session!, id);
    },
    onSuccess: () => {
      setError(null);
      void w.refresh();
      void qc.invalidateQueries({ queryKey: ["setup"] });
    },
    onError: (e) => setError(setupReasonOf(t, e)),
  });

  if (w.query.isError) return <ErrorState message={setupReasonOf(t, w.query.error)} onRetry={() => void w.refresh()} />;
  if (!w.draft || !w.data) return <Spinner />;
  if (w.draft.state !== "draft")
    return (
      <div className="mx-auto max-w-xl py-8 text-center">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-amber-weak text-2xl text-amber-ink" aria-hidden="true">
          ⏳
        </div>
        <h1 className="text-2xl font-bold">{t("{name} is ready for provisioning", { name: w.draft.name })}</h1>
        <p className="mt-2 text-sm text-muted">
          {t("The answers are locked. The operator provisions the organization on the server; then its first admin is invited to sign in.")}
        </p>
        <p className="mt-2 text-xs text-muted">{t("Draft id: {id}", { id })}</p>
        <Link to="/setup" className="mt-6 inline-block rounded-full border border-border px-5 py-2.5 text-sm font-semibold hover:bg-surface-2">
          {t("Back to setup")}
        </Link>
      </div>
    );

  return (
    <div>
      <PageHeader title="Open a new organization" subtitle="Your answers are saved as a draft as you go." />
      <Wizard
        steps={steps}
        data={w.data}
        setData={w.setData}
        step={w.step}
        setStep={w.setStep}
        save={w.save}
        finish={
          <div className="flex flex-wrap items-center gap-3">
            {error ? (
              <span role="alert" className="text-sm text-danger">
                {error}
              </span>
            ) : null}
            <Button type="button" disabled={submit.isPending} onClick={() => submit.mutate()}>
              {submit.isPending ? t("Submitting…") : t("Submit the organization")}
            </Button>
          </div>
        }
      />
    </div>
  );
}
