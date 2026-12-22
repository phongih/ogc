// Trial sign-up (OGC-ADR-057): a school signs in with Google (to prove its e-mail) and fills a
// short form. OGC's team approves it, then the school's admin gets an invitation to sign in with
// that same Google account. 14 days, up to 15 learners, 1 center.
import { useCallback, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { ApiError, platformApi } from "../client";
import { Field, inputClass } from "../setup/wizard";
import { GoogleButton } from "./LoginPage";

export const TERMS_VERSION = "2026-12-v1";

const REFUSAL: Record<string, string> = {
  not_signed_in: "Google did not confirm this account. Please sign in again.",
  already_requested: "This Google account already has a request waiting. We will be in touch soon.",
  already_has_trial: "This Google account already has a trial. Sign in to use it.",
  already_customer: "This e-mail already belongs to an OGC customer. Sign in instead.",
  too_many_requests: "Too many requests from this network. Please try again in an hour.",
  invalid:
    "Please check the form: names only (no links or e-mail addresses) and a valid phone number.",
  iios_unavailable: "Sign-up is temporarily unavailable. Please try again in a minute.",
};

function payload(token: string, f: Record<string, string>, agreed: boolean) {
  const n = f.learners?.trim() ? Number(f.learners) : null;
  return {
    idToken: token,
    orgName: f.orgName ?? "",
    centerName: f.centerName ?? "",
    centerAddress: f.centerAddress ?? "",
    contactName: f.contactName ?? "",
    phone: f.phone ?? "",
    learnersHint: n !== null && Number.isFinite(n) ? Math.max(0, Math.round(n)) : null,
    note: f.note ?? "",
    terms: agreed ? TERMS_VERSION : "",
  };
}

export function SignupPage() {
  const t = useT();
  const health = useQuery({ queryKey: ["health"], queryFn: platformApi.health });
  const [token, setToken] = useState<string | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [agreed, setAgreed] = useState(false);
  const onToken = useCallback((tk: string) => setToken(tk), []);
  const send = useMutation({
    mutationFn: () => platformApi.signup(payload(token ?? "", f, agreed)),
  });

  if (health.isLoading) return <Spinner label="Loading" />;
  if (health.isError)
    return (
      <ErrorState
        message="Could not reach the Platform API."
        onRetry={() => void health.refetch()}
      />
    );
  const google = health.data?.signIn?.google;
  if (!health.data?.signup || !google)
    return (
      <section className="mx-auto max-w-md py-10">
        <Card>
          <p className="text-sm">{t("Self sign-up is not open yet. Please contact OGC.")}</p>
        </Card>
      </section>
    );

  if (send.isSuccess)
    return (
      <section className="mx-auto max-w-md py-10 text-center">
        <Card>
          <h1 className="text-xl font-bold">{t("Thank you! Your request was sent.")}</h1>
          <p className="mt-2 text-sm text-muted">
            {t(
              "OGC's team will review it, usually within one working day. Then sign in with {email} — the same Google account.",
              { email: send.data.email },
            )}
          </p>
          <Link
            to="/login"
            className="mt-4 inline-block text-sm font-semibold text-brand underline"
          >
            {t("Go to sign-in")}
          </Link>
        </Card>
      </section>
    );

  const err =
    send.error instanceof ApiError
      ? String((send.error.body as { error?: unknown } | null)?.error ?? "")
      : send.isError
        ? "iios_unavailable"
        : "";
  const set = (k: string) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const ready =
    !!token &&
    agreed &&
    (f.orgName ?? "").trim().length >= 2 &&
    (f.centerName ?? "").trim().length >= 2 &&
    (f.contactName ?? "").trim().length >= 2 &&
    /^[0-9 +().-]{8,20}$/.test((f.phone ?? "").trim());
  return (
    <section className="mx-auto max-w-lg py-4 sm:py-10">
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-bold tracking-tight">{t("Try OGC free for 14 days")}</h1>
        <p className="mt-1 text-sm text-muted">
          {t("Up to 15 learners and 1 center. No payment needed.")}
        </p>
      </div>
      <Card>
        <h2 className="mb-2 font-brand text-lg font-semibold">{t("1. Sign in with Google")}</h2>
        {token ? (
          <p className="rounded-ogc bg-success-weak px-3 py-2 text-sm text-success-ink">
            {t("Google account confirmed. This account will be your school's admin.")}
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm text-muted">
              {t("The Google account you use here becomes your school's admin account.")}
            </p>
            <GoogleButton clientId={google} onToken={onToken} />
          </>
        )}
        <form
          className="mt-5 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) send.mutate();
          }}
        >
          <h2 className="font-brand text-lg font-semibold">{t("2. About your school")}</h2>
          <Field label="School or organization name">
            <input
              className={inputClass}
              value={f.orgName ?? ""}
              maxLength={80}
              required
              onChange={set("orgName")}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="First center's name">
              <input
                className={inputClass}
                value={f.centerName ?? ""}
                maxLength={80}
                required
                onChange={set("centerName")}
              />
            </Field>
            <Field label="About how many learners?">
              <input
                className={inputClass}
                type="number"
                min={0}
                inputMode="numeric"
                value={f.learners ?? ""}
                onChange={set("learners")}
              />
            </Field>
          </div>
          <Field label="Center address">
            <input
              className={inputClass}
              value={f.centerAddress ?? ""}
              maxLength={200}
              onChange={set("centerAddress")}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Your name">
              <input
                className={inputClass}
                value={f.contactName ?? ""}
                maxLength={120}
                required
                onChange={set("contactName")}
              />
            </Field>
            <Field label="Phone">
              <input
                className={inputClass}
                type="tel"
                inputMode="tel"
                value={f.phone ?? ""}
                maxLength={20}
                required
                onChange={set("phone")}
              />
            </Field>
          </div>
          <Field label="Anything we should know? (optional)">
            <textarea
              className={inputClass}
              rows={2}
              value={f.note ?? ""}
              maxLength={500}
              onChange={set("note")}
            />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <span>
              {t(
                "I agree that OGC may contact me about this trial. During the trial, only enter learners whose parents have agreed, using the consent form OGC provides.",
              )}
            </span>
          </label>
          {err ? (
            <p role="alert" className="rounded-ogc bg-danger-weak px-3 py-2 text-sm text-danger">
              {t(REFUSAL[err] ?? REFUSAL.iios_unavailable!)}
            </p>
          ) : null}
          <Button type="submit" disabled={!ready || send.isPending}>
            {send.isPending ? t("Sending…") : t("Send request")}
          </Button>
          {!token ? <p className="text-xs text-muted">{t("Sign in with Google first.")}</p> : null}
        </form>
      </Card>
      <p className="mt-4 text-center text-sm">
        {t("Already have an account?")}{" "}
        <Link to="/login" className="text-brand underline">
          {t("Sign in")}
        </Link>
      </p>
    </section>
  );
}
