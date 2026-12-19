// Sign-in. Real: "Sign in with Google" (OGC-ADR-047) when the API publishes a client id — the ID
// token goes to IIOS through the API and IIOS decides. Staging: the synthetic persona picker
// (dev login) as before; it is never shown in production.
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { ApiError, platformApi, type Persona, type SignedIn } from "../client";
import { homeFor, useSession } from "../App";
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
};

function GoogleButton({ clientId, onToken }: { clientId: string; onToken: (t: string) => void }) {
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

  const signedIn = (s: SignedIn) => {
    setSession({
      grant: s.grant,
      expiresAt: s.expiresAt,
      orgId: s.orgId,
      orgName: s.orgName,
      principalId: s.principalId,
      displayName: s.displayName,
      role: s.role,
      orgAdmin: s.orgAdmin,
    });
    nav(homeFor(s.role));
  };
  const google = useMutation({ mutationFn: platformApi.googleLogin, onSuccess: signedIn });
  const { mutate: googleMutate } = google;
  const onToken = useCallback((t: string) => googleMutate(t), [googleMutate]);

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
    return <ErrorState message="Could not reach the Platform API." onRetry={() => health.refetch()} />;

  const signIn = health.data?.signIn;
  const googleError =
    google.error instanceof ApiError
      ? REFUSAL[String((google.error.body as { error?: unknown } | null)?.error)] ?? REFUSAL.iios_unavailable
      : google.isError
        ? REFUSAL.iios_unavailable
        : null;
  const byOrg = new Map<string, Persona[]>();
  for (const p of personas.data ?? []) byOrg.set(p.orgName, [...(byOrg.get(p.orgName) ?? []), p]);

  const refusal = googleError ? t(googleError) : null;
  return (
    <section className="mx-auto max-w-md py-4 sm:py-10">
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-bold tracking-tight">{production ? t("Sign in") : t("Sign in (staging)")}</h1>
        <p className="mt-1 text-sm text-muted">
          {signIn
            ? t("Sign in to {org} with the Google account your center invited.", { org: signIn.orgName })
            : t("Synthetic personas from the mock IIOS. The grant is issued by IIOS, not by this page.")}
        </p>
      </div>
      {signIn ? (
        <Card className="mb-4">
          <h2 className="mb-3 text-center font-brand text-lg font-semibold">{signIn.orgName}</h2>
          {google.isPending ? (
            <Spinner label="Signing in" />
          ) : (
            <GoogleButton clientId={signIn.google} onToken={onToken} />
          )}
          {refusal ? (
            <p role="alert" className="mt-3 rounded-ogc bg-danger-weak px-3 py-2 text-sm text-danger">
              {refusal}
            </p>
          ) : null}
          <p className="mt-4 text-center text-xs text-muted">
            {t("Only Google accounts your center has invited can sign in.")}
          </p>
        </Card>
      ) : production ? (
        <Card className="mb-4">
          <p className="text-sm">{t("Sign-in is not configured yet.")}</p>
        </Card>
      ) : null}
      {!production && byOrg.size > 0 ? (
        <>
          {signIn ? <h2 className="mb-2 text-sm text-muted">{t("Staging personas (synthetic)")}</h2> : null}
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
