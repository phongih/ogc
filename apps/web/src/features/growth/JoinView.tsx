/*
 * Public landing for a shared referral link (/join?ref=CODE&c=campaign). Records one click and
 * offers an enquiry: a learner's name, a course and a center; on the Platform also a phone to call
 * back, with consent (PB-1) — the demo stays synthetic, with no contact. Staff take it from there
 * in Admissions. Shared by the demo and the Platform through JoinApi.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "../../ui";
import { useT } from "../../i18n";
import { useJoinApi, type JoinInfo } from "./growthApi";
import {
  ContactFields,
  EMPTY_CONTACT,
  contactBody,
  contactReady,
  type ContactValue,
} from "./ContactFields";

export function JoinView() {
  const t = useT();
  const api = useJoinApi();
  const [params] = useSearchParams();
  const code = params.get("ref") ?? "";
  const campaignId = params.get("c");
  const [info, setInfo] = useState<JoinInfo | null>(null);
  const [name, setName] = useState("");
  const [course, setCourse] = useState("");
  const [center, setCenter] = useState("");
  const [contact, setContact] = useState<ContactValue>(EMPTY_CONTACT);
  const [result, setResult] = useState<string | null>(null);
  const counted = useRef(false);

  useEffect(() => {
    if (counted.current) return; // one click per visit (StrictMode runs effects twice)
    counted.current = true;
    void api.recordClick(code).then((i) => {
      setInfo(i);
      setCourse(i.courses[0]?.code ?? "");
      setCenter(i.centerNames[0] ?? "");
    });
  }, [api, code]);

  const school = info?.orgName || t("the center");
  const field = "mt-1 block w-full rounded-2xl border border-border bg-surface px-4 py-2.5";
  const ready =
    name.trim().length >= 2 && !!course && !!center && (!api.contact || contactReady(contact));
  return (
    <section aria-label="Join" className="mx-auto max-w-xl px-4 py-10">
      <header className="relative isolate overflow-hidden rounded-[2rem] border border-border bg-surface p-6 shadow-sm">
        <svg
          className="pointer-events-none absolute -right-10 -top-12 -z-10"
          width={200}
          height={200}
          viewBox="0 0 200 200"
          fill="none"
          stroke="var(--ogc-brand)"
          strokeOpacity={0.2}
          strokeWidth={1.2}
          aria-hidden="true"
        >
          {[30, 50, 70, 90].map((r) => (
            <circle key={r} cx={100} cy={100} r={r} />
          ))}
        </svg>
        <p className="text-4xl" aria-hidden="true">
          🎁
        </p>
        <h1 className="mt-2 font-brand text-3xl font-bold tracking-tight">
          {info?.orgName
            ? t("Join {school}", { school: info.orgName })
            : t("Learn English with us")}
        </h1>
        {info?.valid ? (
          <p className="mt-2 text-sm text-muted">
            {t(
              "A friend invited you (code {code}). Tell us who would like to learn — the center will call you back.",
              { code: code.toUpperCase() },
            )}
          </p>
        ) : null}
      </header>
      {!info ? (
        <p className="mt-4 text-muted">{t("Checking the invitation…")}</p>
      ) : !info.valid ? (
        <p className="mt-4 rounded-ogc-lg bg-danger-weak p-4 text-sm" role="alert">
          {t("This referral link is not valid (or the program is paused).")}
        </p>
      ) : result === "ok" ? (
        <section className="mt-5 rounded-ogc-lg border border-border bg-success-weak p-6 text-center shadow-sm">
          <p className="text-4xl" aria-hidden="true">
            🎉
          </p>
          <p className="mt-2 text-lg font-semibold" role="status">
            {t("Thank you — the center will be in touch about a placement test.")}
          </p>
          <p className="text-sm text-muted">{t(api.note)}</p>
        </section>
      ) : (
        <section className="mt-5 space-y-4 rounded-ogc-lg border border-border bg-surface p-5 text-sm shadow-sm">
          {!api.contact ? (
            <p className="text-xs text-muted">
              {t("Synthetic demo data only, please: no real names or contact details.")}
            </p>
          ) : null}
          <label className="block">
            <span className="font-medium">{t("Learner's name")}</span>
            <input
              aria-label="Learner name"
              className={field}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {info.courses.length ? (
            <label className="block">
              <span className="font-medium">{t("Course")}</span>
              <select
                aria-label="Course"
                className={field}
                value={course}
                onChange={(e) => setCourse(e.target.value)}
              >
                {info.courses.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="rounded-2xl bg-amber-weak p-3 text-amber-ink">
              {t(
                "{school} has not opened courses for online sign-up yet — please call the center.",
                { school },
              )}
            </p>
          )}
          <label className="block">
            <span className="font-medium">{t("Center")}</span>
            <select
              aria-label="Center"
              className={field}
              value={center}
              onChange={(e) => setCenter(e.target.value)}
            >
              {info.centerNames.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          {api.contact ? (
            <ContactFields value={contact} onChange={setContact} school={school} />
          ) : null}
          <Button
            className="w-full"
            disabled={!ready}
            onClick={async () => {
              const r = await api.submitLead(code, {
                learnerName: name,
                courseCode: course,
                centerName: center,
                campaignId,
                ...(api.contact ? contactBody(contact) : {}),
              });
              setResult(r.ok ? "ok" : (r.detail ?? r.reason));
            }}
          >
            {t("Send enquiry")}
          </Button>
          {result && result !== "ok" ? (
            <p role="alert" className="text-danger">
              {t("Not sent: {why}", { why: t(result) })}
            </p>
          ) : null}
        </section>
      )}
      <p className="mt-6 text-sm">
        <Link to={api.home.to} className="text-brand">
          ← {t(api.home.label)}
        </Link>
      </p>
    </section>
  );
}
