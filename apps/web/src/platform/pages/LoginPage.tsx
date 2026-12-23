// Sign-in. Real: "Sign in with Google" (OGC-ADR-047) when the API publishes a client id — the ID
// token goes to IIOS through the API and IIOS decides. Staging: the synthetic persona picker
// (dev login) as before; it is never shown in production.
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { finishZalo, startZalo } from "../zaloAuth";
import { finishMicrosoft, startMicrosoft } from "../microsoftAuth";
import { useMiniApp } from "../miniapp";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { ApiError, platformApi, type OrgChoice, type Persona, type SignedIn } from "../client";
import { NEXT_KEY, homeFor, useSession } from "../App";
import { useI18n } from "../../i18n";

interface GsiId {
  initialize(o: { client_id: string; callback: (r: { credential?: string }) => void }): void;
  renderButton(el: HTMLElement, o: Record<string, unknown>): void;
}
declare global {
  interface Window {
    google?: { accounts?: { id?: GsiId } };
  }
}

const GSI_SRC = "https://accounts.google.com/gsi/client";
let gsiLoading: Promise<GsiId> | null = null;
function loadGsi(): Promise<GsiId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  gsiLoading ??= new Promise<GsiId>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GSI_SRC;
    s.async = true;
    s.onload = () =>
      window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error("gsi"));
    s.onerror = () => {
      gsiLoading = null;
      reject(new Error("gsi"));
    };
    document.head.appendChild(s);
  });
  return gsiLoading;
}

const REFUSAL: Record<string, string> = {
  not_signed_in: "Google did not confirm this sign-in. Please try again.",
  not_invited: "This Google account has not been invited. Ask your center to invite your e-mail.",
  not_a_member: "This account is not (or no longer) a member of the center.",
  consent_required:
    "The center has not recorded your parent's consent yet. Please ask your parent to contact the center.",
  iios_unavailable: "Sign-in is temporarily unavailable. Please try again in a minute.",
  // Zalo (OGC-ADR-059)
  not_linked:
    "This Zalo account is not linked to your center yet. Ask your center for a Zalo sign-in link.",
  invite_invalid: "This sign-in link is not valid. Ask your center for a new one.",
  invite_expired: "This sign-in link has expired. Ask your center for a new one.",
  invite_used:
    "This sign-in link has already been used. Sign in with Zalo, or ask your center for a new link.",
  zalo_taken: "This Zalo account is already linked to someone else at this center.",
  zalo_mismatch: "The Zalo sign-in did not complete in this tab. Please try again.",
  zalo_not_signed_in: "Zalo did not confirm this sign-in. Please try again.",
  // SI-1 (OGC-ADR-086)
  ms_not_invited:
    "This Microsoft account has not been invited. Ask your school to invite your e-mail.",
  ms_not_signed_in: "Microsoft did not confirm this sign-in. Please try again.",
  tenant_not_registered:
    "Your school has not turned on Microsoft sign-in for this account's organization yet. Ask the school's admin.",
  microsoft_mismatch: "The Microsoft sign-in did not complete in this tab. Please try again.",
  microsoft_refused: "Microsoft sign-in was cancelled.",
  email_not_invited: "This e-mail has not been invited. Ask your center to invite it.",
  code_invalid: "That code is wrong or has expired. Ask for a new code.",
};

function MicrosoftButton({ clientId }: { clientId: string }) {
  const { t } = useI18n();
  const [going, setGoing] = useState(false);
  return (
    <button
      type="button"
      disabled={going}
      onClick={() => {
        setGoing(true);
        void startMicrosoft(clientId).catch(() => setGoing(false));
      }}
      className="flex w-full items-center justify-center gap-2 rounded-ogc border border-border bg-surface px-4 py-2.5 text-sm font-semibold hover:bg-surface-2 disabled:opacity-60"
    >
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 21 21">
        <rect x="1" y="1" width="9" height="9" fill="#f25022" />
        <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
        <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
        <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
      </svg>
      {going ? t("Opening Microsoft…") : t("Continue with Microsoft")}
    </button>
  );
}

/** SI-1: a one-time code by e-mail — the address, then the 6 digits. */
export function EmailCodeForm({
  busy,
  onCode,
}: {
  busy: boolean;
  onCode: (email: string, code: string) => void;
}) {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);
  const start = useMutation({
    mutationFn: (e: string) => platformApi.emailStart(e),
    onSuccess: (_r, e) => {
      setSentTo(e);
      setCode("");
      setWait(60);
    },
  });
  const okEmail = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim());
  if (!sentTo)
    return (
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (okEmail) start.mutate(email.trim().toLowerCase());
        }}
      >
        <label className="block text-sm">
          <span className="mb-1 block text-muted">{t("Your e-mail")}</span>
          <input
            type="email"
            autoComplete="email"
            className="w-full rounded-ogc border border-border bg-surface px-3 py-2"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <Button type="submit" disabled={!okEmail || start.isPending} className="w-full">
          {start.isPending ? t("Sending…") : t("Send me a code")}
        </Button>
        {start.isError ? (
          <p role="alert" className="text-sm text-danger">
            {t("Could not send the code. Please try again in a minute.")}
          </p>
        ) : null}
      </form>
    );
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (/^[0-9]{6}$/.test(code)) onCode(sentTo, code);
      }}
    >
      <p className="text-sm text-muted">
        {t(
          "If {email} was invited by your center, a 6-digit code is on its way. It is valid for 10 minutes.",
          { email: sentTo },
        )}
      </p>
      <input
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-label={t("Code")}
        maxLength={6}
        className="w-full rounded-ogc border border-border bg-surface px-3 py-2 text-center text-2xl tracking-[0.5em]"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
      <Button type="submit" disabled={code.length !== 6 || busy} className="w-full">
        {busy ? t("Signing in") : t("Sign in")}
      </Button>
      <div className="flex justify-between text-xs">
        <button type="button" className="text-muted underline" onClick={() => setSentTo(null)}>
          {t("Use another e-mail")}
        </button>
        <button
          type="button"
          className="text-brand underline disabled:text-muted disabled:no-underline"
          disabled={wait > 0 || start.isPending}
          onClick={() => start.mutate(sentTo)}
        >
          {wait > 0 ? t("Send again in {n} s", { n: wait }) : t("Send a new code")}
        </button>
      </div>
    </form>
  );
}

function ZaloButton({ appId, invite, label }: { appId: string; invite?: string; label: string }) {
  const { t } = useI18n();
  const [going, setGoing] = useState(false);
  return (
    <button
      type="button"
      disabled={going}
      onClick={() => {
        setGoing(true);
        void startZalo(appId, invite).catch(() => setGoing(false));
      }}
      className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0068ff] px-4 py-2.5 font-semibold text-white hover:bg-[#0054cc] disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className="grid h-6 w-6 place-items-center rounded-full bg-white text-xs font-bold text-[#0068ff]"
      >
        Z
      </span>
      {going ? t("Opening Zalo…") : t(label)}
    </button>
  );
}

export function GoogleButton({
  clientId,
  onToken,
}: {
  clientId: string;
  onToken: (t: string) => void;
}) {
  const { t, lang } = useI18n();
  const el = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadGsi()
      .then((id) => {
        if (!live || !el.current) return;
        id.initialize({
          client_id: clientId,
          callback: (r) => {
            if (r.credential) onToken(r.credential);
          },
        });
        el.current.innerHTML = "";
        id.renderButton(el.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: "signin_with",
          shape: "pill",
          locale: lang,
          width: Math.min(360, el.current.offsetWidth || 360),
        });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [clientId, onToken, lang]);
  return failed ? (
    <p role="alert" className="text-sm text-danger">
      {t("Could not load Google sign-in. Check your connection and reload the page.")}
    </p>
  ) : (
    <div ref={el} className="w-full" aria-label={t("Sign in with Google")} />
  );
}

const LAST_ORG = "ogc.lastOrg";
function lastOrg(): string | null {
  try {
    return localStorage.getItem(LAST_ORG);
  } catch {
    return null;
  }
}
function rememberOrg(orgId: string) {
  try {
    localStorage.setItem(LAST_ORG, orgId);
  } catch {
    /* private mode: nothing to remember */
  }
}

/** The account belongs to several organizations (OGC-ADR-052): pick one. */
export function OrgChooser({
  orgs,
  busy,
  onPick,
  onCancel,
}: {
  orgs: OrgChoice[];
  busy: boolean;
  onPick: (orgId: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      <h2 className="text-center font-brand text-lg font-semibold">
        {t("Choose an organization")}
      </h2>
      <p className="mb-3 mt-1 text-center text-sm text-muted">
        {t("Your Google account belongs to several organizations.")}
      </p>
      <ul className="space-y-2">
        {orgs.map((o) => (
          <li key={o.orgId}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(o.orgId)}
              className="flex w-full items-center gap-3 rounded-ogc border border-border bg-surface px-4 py-3 text-left transition hover:border-brand hover:bg-brand-weak disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-weak font-semibold text-brand-ink"
              >
                {(o.orgName ?? "?").trim().charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {o.orgName ?? t("Organization {id}", { id: o.orgId.slice(0, 8) })}
              </span>
              <span aria-hidden="true" className="text-muted">
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
      {busy ? <Spinner label="Signing in" /> : null}
      <button
        type="button"
        onClick={onCancel}
        className="mt-3 w-full text-center text-sm text-muted underline"
      >
        {t("Use another Google account")}
      </button>
    </div>
  );
}

export function LoginPage() {
  const { t } = useI18n();
  const { setSession } = useSession();
  const nav = useNavigate();
  const health = useQuery({ queryKey: ["health"], queryFn: platformApi.health });
  const production = health.data?.environment === "production";
  const personas = useQuery({
    queryKey: ["personas"],
    queryFn: platformApi.personas,
    enabled: health.isSuccess && !production,
    retry: false,
  });

  const [choice, setChoice] = useState<{
    idToken?: string;
    ticket?: string;
    via?: "zalo" | "microsoft" | "email";
    orgs: OrgChoice[];
  } | null>(null);
  const loc = useLocation();
  const params = new URLSearchParams(loc.search);
  const invite =
    loc.pathname === "/login/zalo" && !params.get("code")
      ? (params.get("invite") ?? undefined)
      : undefined;
  const signedIn = (s: SignedIn) => {
    rememberOrg(s.orgId);
    setChoice(null);
    setSession({
      grant: s.grant,
      expiresAt: s.expiresAt,
      orgId: s.orgId,
      orgName: s.orgName ?? t("Organization"),
      principalId: s.principalId,
      displayName: s.displayName,
      role: s.role,
      orgAdmin: s.orgAdmin,
    });
    let next: string | null = null;
    try {
      next = sessionStorage.getItem(NEXT_KEY);
      sessionStorage.removeItem(NEXT_KEY);
    } catch {
      /* storage may be unavailable */
    }
    nav(next && /^\/(?!\/)/.test(next) && !next.startsWith("/login") ? next : homeFor(s.role));
  };
  const google = useMutation({
    mutationFn: (v: { idToken: string; orgId?: string }) =>
      platformApi.googleLogin(v.idToken, v.orgId),
    onSuccess: (r, v) => {
      if ("choose" in r) {
        // the organization used last time first
        const last = lastOrg();
        setChoice({
          idToken: v.idToken,
          orgs: [...r.choose].sort((a, b) => Number(b.orgId === last) - Number(a.orgId === last)),
        });
      } else signedIn(r);
    },
  });
  const { mutate: googleMutate } = google;
  // Zalo came back to /login/zalo with a code (once; the URL is cleaned at once)
  const zalo = useMutation({
    mutationFn: (v: {
      code?: string;
      codeVerifier?: string;
      accessToken?: string;
      invite?: string;
      ticket?: string;
      orgId?: string;
    }) => platformApi.zaloLogin(v),
    onSuccess: (r) => {
      if ("choose" in r) {
        const last = lastOrg();
        setChoice({
          ticket: r.ticket,
          via: "zalo",
          orgs: [...r.choose].sort((a, b) => Number(b.orgId === last) - Number(a.orgId === last)),
        });
      } else signedIn(r);
    },
  });
  // SI-1 (OGC-ADR-086): Microsoft 365 and e-mail codes end like Zalo (a ticket to choose)
  const viaDone =
    (via: "microsoft" | "email") => (r: SignedIn | { choose: OrgChoice[]; ticket: string }) => {
      if ("choose" in r) {
        const last = lastOrg();
        setChoice({
          ticket: r.ticket,
          via,
          orgs: [...r.choose].sort((a, b) => Number(b.orgId === last) - Number(a.orgId === last)),
        });
      } else signedIn(r);
    };
  const microsoft = useMutation({
    mutationFn: (v: { code?: string; codeVerifier?: string; ticket?: string; orgId?: string }) =>
      platformApi.microsoftLogin(v),
    onSuccess: viaDone("microsoft"),
  });
  const emailCode = useMutation({
    mutationFn: (v: { email?: string; code?: string; ticket?: string; orgId?: string }) =>
      platformApi.emailLogin(v),
    onSuccess: viaDone("email"),
  });
  const [msBack, setMsBack] = useState<"mismatch" | "refused" | null>(null);
  const [byEmail, setByEmail] = useState(false);
  const msHandled = useRef(false);
  const { mutate: msMutate } = microsoft;
  useEffect(() => {
    if (msHandled.current || loc.pathname !== "/login/microsoft") return;
    const back = finishMicrosoft(new URLSearchParams(loc.search));
    if (!back) return;
    msHandled.current = true;
    nav("/login", { replace: true });
    if (back === "mismatch" || back === "refused") setMsBack(back);
    else msMutate(back);
  }, [loc.pathname, loc.search, nav, msMutate]);
  const [zaloMismatch, setZaloMismatch] = useState(false);
  const handled = useRef(false);
  const { mutate: zaloMutate } = zalo;
  useEffect(() => {
    if (handled.current || loc.pathname !== "/login/zalo") return;
    const p = new URLSearchParams(loc.search);
    if (!p.get("code") && !p.get("error")) return;
    handled.current = true;
    const back = finishZalo(p);
    nav("/login", { replace: true });
    if (back === "mismatch") setZaloMismatch(true);
    else if (back) zaloMutate(back);
  }, [loc.pathname, loc.search, nav, zaloMutate]);
  const onToken = useCallback((idToken: string) => googleMutate({ idToken }), [googleMutate]);
  // ADR-060: in the Zalo Mini App the person is already signed in to Zalo — sign in to OGC at once
  const mini = useMiniApp();
  const [miniTry, setMiniTry] = useState(0);
  const [miniFail, setMiniFail] = useState(false);
  useEffect(() => {
    if (!mini) return;
    let live = true;
    setMiniFail(false);
    mini
      .getZaloToken()
      .then(
        (accessToken) =>
          live && zaloMutate({ accessToken, ...(mini.invite ? { invite: mini.invite } : {}) }),
      )
      .catch(() => live && setMiniFail(true));
    return () => {
      live = false;
    };
  }, [mini, miniTry, zaloMutate]);

  const dev = useMutation({
    mutationFn: async (p: Persona) => ({ p, g: await platformApi.login(p.principalId, p.orgId) }),
    onSuccess: ({ p, g }) =>
      signedIn({
        ...g,
        orgName: p.orgName,
        principalId: p.principalId,
        displayName: p.displayName,
        role: p.role === "admin" ? "staff" : p.role,
        orgAdmin: p.role === "admin",
      }),
  });

  if (health.isLoading) return <Spinner label="Loading sign-in" />;
  if (health.isError)
    return (
      <ErrorState message="Could not reach the Platform API." onRetry={() => health.refetch()} />
    );

  const signIn = health.data?.signIn;
  const why = (e: unknown, isError: boolean) =>
    e instanceof ApiError
      ? (REFUSAL[String((e.body as { error?: unknown } | null)?.error)] ?? REFUSAL.iios_unavailable)
      : isError
        ? REFUSAL.iios_unavailable
        : null;
  const zaloCode =
    zalo.error instanceof ApiError
      ? String((zalo.error.body as { error?: unknown } | null)?.error)
      : "";
  const codeOf = (e: unknown) =>
    e instanceof ApiError ? String((e.body as { error?: unknown } | null)?.error) : "";
  const viaError = (e: unknown, isError: boolean, prefix: "ms" | "email") => {
    const c = codeOf(e);
    if (prefix === "ms" && (c === "not_invited" || c === "not_signed_in"))
      return REFUSAL[`ms_${c}`]!;
    if (prefix === "email" && c === "not_invited") return REFUSAL.email_not_invited!;
    return why(e, isError);
  };
  const googleError =
    viaError(microsoft.error, microsoft.isError, "ms") ??
    viaError(emailCode.error, emailCode.isError, "email") ??
    (msBack ? REFUSAL[`microsoft_${msBack}`]! : null) ??
    why(google.error, google.isError) ??
    (zaloCode === "not_signed_in" ? REFUSAL.zalo_not_signed_in! : why(zalo.error, zalo.isError)) ??
    (zaloMismatch ? REFUSAL.zalo_mismatch! : null);
  const byOrg = new Map<string, Persona[]>();
  for (const p of personas.data ?? []) byOrg.set(p.orgName, [...(byOrg.get(p.orgName) ?? []), p]);

  const refusal = googleError ? t(googleError) : null;
  if (mini)
    return (
      <section className="mx-auto max-w-md py-6">
        <Card>
          {choice ? (
            <OrgChooser
              orgs={choice.orgs}
              busy={zalo.isPending}
              onPick={(orgId) => zalo.mutate({ ticket: choice.ticket!, orgId })}
              onCancel={() => {
                setChoice(null);
                zalo.reset();
              }}
            />
          ) : refusal || miniFail ? (
            <div className="space-y-3 text-center">
              <p role="alert" className="rounded-ogc bg-danger-weak px-3 py-2 text-sm text-danger">
                {refusal ?? t("Zalo did not give OGC your sign-in. Please try again.")}
              </p>
              <Button
                onClick={() => {
                  zalo.reset();
                  setMiniTry((n) => n + 1);
                }}
              >
                {t("Try again")}
              </Button>
            </div>
          ) : (
            <Spinner label={t("Signing in with Zalo…")} />
          )}
        </Card>
      </section>
    );
  return (
    <section className="mx-auto max-w-md py-4 sm:py-10">
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-bold tracking-tight">
          {production ? t("Sign in") : t("Sign in (staging)")}
        </h1>
        <p className="mt-1 text-sm text-muted">
          {signIn
            ? signIn.microsoft || signIn.emailCode
              ? t("Sign in with the account or e-mail your center invited.")
              : signIn.zalo
                ? t("Sign in with the Google or Zalo account your center invited.")
                : t("Sign in with the Google account your center invited.")
            : t(
                "Synthetic personas from the mock IIOS. The grant is issued by IIOS, not by this page.",
              )}
        </p>
      </div>
      {signIn ? (
        <Card className="mb-4">
          {choice ? (
            <OrgChooser
              orgs={choice.orgs}
              busy={
                google.isPending || zalo.isPending || microsoft.isPending || emailCode.isPending
              }
              onPick={(orgId) =>
                choice.via === "microsoft"
                  ? microsoft.mutate({ ticket: choice.ticket!, orgId })
                  : choice.via === "email"
                    ? emailCode.mutate({ ticket: choice.ticket!, orgId })
                    : choice.ticket
                      ? zalo.mutate({ ticket: choice.ticket, orgId })
                      : google.mutate({ idToken: choice.idToken!, orgId })
              }
              onCancel={() => {
                setChoice(null);
                google.reset();
                zalo.reset();
                microsoft.reset();
                emailCode.reset();
              }}
            />
          ) : invite && signIn.zalo ? (
            <>
              <h2 className="mb-2 text-center font-brand text-lg font-semibold">
                {t("Your center invited you")}
              </h2>
              <p className="mb-4 text-center text-sm text-muted">
                {t(
                  "Sign in with Zalo once to link your account. Next time, just tap “Sign in with Zalo”.",
                )}
              </p>
              <ZaloButton appId={signIn.zalo} invite={invite} label="Sign in with Zalo" />
            </>
          ) : (
            <>
              <h2 className="mb-3 text-center font-brand text-lg font-semibold">
                {signIn.microsoft || signIn.emailCode
                  ? t("Choose how to sign in")
                  : t("Sign in with Google")}
              </h2>
              {google.isPending || zalo.isPending || microsoft.isPending ? (
                <Spinner label="Signing in" />
              ) : (
                <GoogleButton clientId={signIn.google} onToken={onToken} />
              )}
              {signIn.microsoft && !google.isPending && !zalo.isPending && !microsoft.isPending ? (
                <div className="mt-3">
                  <MicrosoftButton clientId={signIn.microsoft} />
                </div>
              ) : null}
              {signIn.zalo && !google.isPending && !zalo.isPending ? (
                <div className="mt-4 border-t border-border pt-4">
                  <ZaloButton appId={signIn.zalo} label="Sign in with Zalo" />
                </div>
              ) : null}
              {signIn.emailCode ? (
                <div className="mt-4 border-t border-border pt-4">
                  {byEmail ? (
                    <EmailCodeForm
                      busy={emailCode.isPending}
                      onCode={(email, code) => emailCode.mutate({ email, code })}
                    />
                  ) : (
                    <button
                      type="button"
                      className="w-full text-center text-sm font-semibold text-brand underline"
                      onClick={() => setByEmail(true)}
                    >
                      {t("Sign in with a code sent to your e-mail")}
                    </button>
                  )}
                </div>
              ) : null}
            </>
          )}
          {refusal ? (
            <p
              role="alert"
              className="mt-3 rounded-ogc bg-danger-weak px-3 py-2 text-sm text-danger"
            >
              {refusal}
            </p>
          ) : null}
          <p className="mt-4 text-center text-xs text-muted">
            {signIn.zalo || signIn.microsoft || signIn.emailCode
              ? t("Only accounts your center has invited or linked can sign in.")
              : t("Only Google accounts your center has invited can sign in.")}
          </p>
        </Card>
      ) : production ? (
        <Card className="mb-4">
          <p className="text-sm">{t("Sign-in is not configured yet.")}</p>
        </Card>
      ) : null}
      {!production && byOrg.size > 0 ? (
        <>
          {signIn ? (
            <h2 className="mb-2 text-sm text-muted">{t("Staging personas (synthetic)")}</h2>
          ) : null}
          {[...byOrg].map(([org, people]) => (
            <Card key={org} className="mb-4">
              <h2 className="mb-2 font-medium">{org}</h2>
              <ul className="flex flex-wrap gap-2">
                {people.map((p) => (
                  <li key={p.principalId}>
                    <Button variant="ghost" disabled={dev.isPending} onClick={() => dev.mutate(p)}>
                      {p.displayName}
                    </Button>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </>
      ) : null}
      {health.data?.signup ? (
        <p className="mb-2 text-center text-sm">
          {t("New to OGC?")}{" "}
          <Link to="/signup" className="font-semibold text-brand underline">
            {t("Try it free for 14 days")}
          </Link>
        </p>
      ) : null}
      <p className="text-center text-sm">
        {t("Not signed in?")}{" "}
        <Link to="/showcase" className="text-brand underline">
          {t("Browse public courses")}
        </Link>
      </p>
      {dev.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t("Sign-in refused.")}
        </p>
      ) : null}
    </section>
  );
}
