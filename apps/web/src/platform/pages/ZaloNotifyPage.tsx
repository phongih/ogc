/*
 * Z-1 (OGC-ADR-067): reminders by Zalo, from OGC's Official Account, by phone number.
 *  - Guardians (and learners 16+, once staff turned it on) add their phone, agree, pick events,
 *    or turn reminders off.
 *  - Staff record a phone with how consent was obtained, turn a contact off, and read the log.
 *  - /zalo-oa (no sign-in): where Zalo sends the OA owner back when OGC's app is granted access
 *    to the OA; it only shows the code to paste into the worker on the server.
 */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NOTIFY_EVENTS, type NotifyEvent, type NotifyMessage } from "@ogc/contracts";
import { Button, Chip, ErrorState, PageHeader, Spinner } from "../../ui";
import { formatCenterDateTime } from "../../lib/centerTime";
import { useI18n, useT } from "../../i18n";
import { platformApi } from "../client";
import { useSignedIn } from "../App";

const EVENT_LABEL: Record<NotifyEvent, string> = {
  letter: "A new letter",
  course_due: "A course due soon or overdue",
  tuition_due: "Tuition due soon",
  schedule_change: "Schedule changes and make-ups",
  class_report: "After each live lesson: attendance, stars and answers",
};
const METHOD_LABEL: Record<string, string> = {
  self: "Agreed in OGC",
  paper: "Paper form",
  zalo: "Zalo",
  in_person: "In person",
  phone: "Phone call",
};
const STATUS_TONE = {
  queued: "info",
  sent: "success",
  failed: "danger",
  skipped: "muted",
} as const;
const STATUS_LABEL = {
  queued: "Waiting to send",
  sent: "Sent",
  failed: "Not delivered",
  skipped: "Not sent",
} as const;

function Events({
  value,
  onChange,
}: {
  value: NotifyEvent[];
  onChange: (v: NotifyEvent[]) => void;
}) {
  const t = useT();
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-sm font-medium">{t("Send me a Zalo message when")}</legend>
      {NOTIFY_EVENTS.map((e) => (
        <label key={e} className="flex items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={value.includes(e)}
            onChange={(x) =>
              onChange(x.target.checked ? [...value, e] : value.filter((v) => v !== e))
            }
          />
          {t(EVENT_LABEL[e])}
        </label>
      ))}
    </fieldset>
  );
}

function Log({ list, names = false }: { list: NotifyMessage[]; names?: boolean }) {
  const { t, locale } = useI18n();
  if (!list.length) return <p className="text-sm text-muted">{t("No messages yet.")}</p>;
  return (
    <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
      {list.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
          <Chip tone={STATUS_TONE[m.status]}>{t(STATUS_LABEL[m.status])}</Chip>
          {names ? <span className="font-medium">{m.name}</span> : null}
          <span>{t(EVENT_LABEL[m.event])}</span>
          <span className="text-xs text-muted">
            · {formatCenterDateTime(m.sentAt ?? m.at, locale)}
          </span>
          {m.error && m.status !== "sent" && names ? (
            <span className="w-full truncate text-xs text-muted">{m.error}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Mine() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["my-notify", s.principalId],
    queryFn: () => platformApi.myNotify(s),
  });
  const [phone, setPhone] = useState<string | null>(null);
  const [events, setEvents] = useState<NotifyEvent[] | null>(null);
  const [consent, setConsent] = useState(false);
  const done = () => qc.invalidateQueries({ queryKey: ["my-notify"] });
  const save = useMutation({
    mutationFn: () =>
      platformApi.saveMyNotify(s, {
        phone: phone ?? q.data?.contact?.phone ?? "",
        events: events ?? q.data?.contact?.events ?? NOTIFY_EVENTS,
        consent,
      }),
    onSuccess: (r) => {
      if (r.ok) {
        setPhone(null);
        setConsent(false);
      }
      void done();
    },
  });
  const off = useMutation({ mutationFn: () => platformApi.myNotifyOff(s), onSuccess: done });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError)
    return <ErrorState message="Could not load your Zalo settings." onRetry={() => q.refetch()} />;
  const v = q.data!;
  const c = v.contact;
  if (!v.canSelfRegister)
    return (
      <p className="ogc-learn-card rounded-[1.5rem] bg-surface p-5 text-sm">
        {t("Zalo reminders for learners start at 16. Ask your center to turn them on for you.")}
      </p>
    );
  const on = !!c && !c.optedOut;
  const shownPhone = phone ?? (c ? `0${c.phone.slice(2)}` : "");
  const needsConsent =
    !c ||
    c.optedOut ||
    (phone !== null && phone.replace(/\D/g, "").slice(-9) !== c.phone.slice(-9));
  return (
    <div className="space-y-5">
      <div className="ogc-learn-card space-y-4 rounded-[1.75rem] bg-surface p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-brand text-lg font-bold">📲 {t("Zalo reminders")}</h2>
          {on ? <Chip tone="success">{t("On")}</Chip> : <Chip tone="muted">{t("Off")}</Chip>}
        </div>
        <label className="block space-y-1 text-sm">
          <span className="block font-medium">{t("Your Zalo phone number")}</span>
          <input
            inputMode="tel"
            autoComplete="tel"
            placeholder="0912 345 678"
            className="w-full max-w-xs rounded-full border border-border bg-surface px-4 py-2"
            value={shownPhone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </label>
        <Events value={events ?? c?.events ?? NOTIFY_EVENTS} onChange={setEvents} />
        {needsConsent ? (
          <label className="flex items-start gap-2.5 rounded-2xl bg-surface-2 p-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>
              {t(
                "I agree that OGC keeps this phone number to send me these reminders by Zalo, from OGC's Official Account. I can turn them off here at any time.",
              )}
            </span>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={save.isPending || !shownPhone || (needsConsent && !consent)}
            onClick={() => save.mutate()}
          >
            {on ? t("Save") : t("Turn on")}
          </Button>
          {on ? (
            <button
              type="button"
              className="text-sm font-medium text-danger hover:underline"
              onClick={() => off.mutate()}
            >
              {t("Turn off")}
            </button>
          ) : null}
          {save.data && !save.data.ok ? (
            <span role="alert" className="text-sm text-danger">
              {save.data.detail ?? t("Could not save.")}
            </span>
          ) : null}
          {save.data?.ok ? (
            <span role="status" className="text-sm text-success-ink">
              {t("Saved.")}
            </span>
          ) : null}
        </div>
        <p className="text-xs text-muted">
          {t("Messages come between 6:00 and 22:00. They never include the text of a letter.")}
        </p>
      </div>
      <div className="space-y-2">
        <h2 className="font-semibold">{t("Recent messages")}</h2>
        <Log list={v.recent} />
      </div>
    </div>
  );
}

function Admin() {
  const t = useT();
  const { locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notify-admin"], queryFn: () => platformApi.notifyAdmin(s) });
  const [pid, setPid] = useState("");
  const [phone, setPhone] = useState("");
  const [method, setMethod] = useState("paper");
  const [age16, setAge16] = useState(false);
  const done = () => qc.invalidateQueries({ queryKey: ["notify-admin"] });
  const add = useMutation({
    mutationFn: () => platformApi.addNotifyContact(s, { principalId: pid, phone, method, age16 }),
    onSuccess: (r) => {
      if (r.ok) {
        setPid("");
        setPhone("");
        setAge16(false);
      }
      void done();
    },
  });
  const off = useMutation({
    mutationFn: (p: string) => platformApi.notifyContactOff(s, p),
    onSuccess: done,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError)
    return <ErrorState message="Could not load Zalo reminders." onRetry={() => q.refetch()} />;
  const v = q.data!;
  const cand = v.candidates.find((c) => c.principalId === pid);
  return (
    <div className="space-y-6">
      <div className="ogc-learn-card space-y-3 rounded-[1.75rem] bg-surface p-5">
        <h2 className="font-brand text-lg font-bold">{t("Add a phone with consent")}</h2>
        <p className="text-xs text-muted">
          {t(
            "Parents can also add their own number on their Zalo reminders page. Learners get reminders only from 16.",
          )}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className="block font-medium">{t("Who")}</span>
            <select
              className="w-64 rounded-xl border border-border bg-surface px-3 py-2"
              value={pid}
              onChange={(e) => setPid(e.target.value)}
            >
              <option value="">{t("Choose…")}</option>
              {v.candidates.map((c) => (
                <option key={c.principalId} value={c.principalId}>
                  {c.name} · {t(c.role === "guardian" ? "Parent" : "Learner")}
                  {c.detail ? ` (${c.detail})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block font-medium">{t("Zalo phone number")}</span>
            <input
              inputMode="tel"
              placeholder="0912 345 678"
              className="w-40 rounded-xl border border-border bg-surface px-3 py-2"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="block font-medium">{t("Consent obtained by")}</span>
            <select
              className="rounded-xl border border-border bg-surface px-3 py-2"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {["paper", "zalo", "in_person", "phone"].map((m) => (
                <option key={m} value={m}>
                  {t(METHOD_LABEL[m]!)}
                </option>
              ))}
            </select>
          </label>
          {cand?.role === "learner" ? (
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input type="checkbox" checked={age16} onChange={(e) => setAge16(e.target.checked)} />
              {t("I confirmed this learner is 16 or over")}
            </label>
          ) : null}
          <Button
            disabled={!pid || !phone || add.isPending || (cand?.role === "learner" && !age16)}
            onClick={() => add.mutate()}
          >
            {t("Turn on")}
          </Button>
        </div>
        {add.data && !add.data.ok ? (
          <p role="alert" className="text-sm text-danger">
            {add.data.detail ?? t("Could not save.")}
          </p>
        ) : null}
      </div>
      <div className="space-y-2">
        <h2 className="font-semibold">
          {t("Who gets reminders ({n})", { n: v.contacts.filter((c) => !c.optedOut).length })}
        </h2>
        {v.contacts.length ? (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {v.contacts.map((c) => (
              <li
                key={c.principalId}
                className={`flex flex-wrap items-center gap-2 px-3 py-2 text-sm ${c.optedOut ? "opacity-60" : ""}`}
              >
                <span className="font-medium">{c.name}</span>
                <Chip>{t(c.role === "guardian" ? "Parent" : "Learner")}</Chip>
                <span className="font-mono text-xs">{c.phoneMasked}</span>
                <span className="text-xs text-muted">
                  · {t(METHOD_LABEL[c.consentMethod]!)} ·{" "}
                  {formatCenterDateTime(c.consentAt, locale)}
                </span>
                {c.optedOut ? <Chip tone="muted">{t("Off")}</Chip> : null}
                <span className="flex-1" />
                {!c.optedOut ? (
                  <button
                    type="button"
                    className="text-xs font-medium text-danger hover:underline"
                    onClick={() => off.mutate(c.principalId)}
                  >
                    {t("Turn off")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">{t("No one yet.")}</p>
        )}
      </div>
      <div className="space-y-2">
        <h2 className="font-semibold">{t("Message log")}</h2>
        <Log list={v.recent} names />
      </div>
    </div>
  );
}

export function ZaloNotifyPage() {
  const s = useSignedIn();
  return (
    <section className="space-y-5">
      <PageHeader
        title="Zalo reminders"
        subtitle="Reminders from OGC's Zalo Official Account: new letters, due courses, tuition and schedule changes."
      />
      {s.role === "guardian" ? <SchoolPhone /> : null}
      {s.role === "staff" ? <Admin /> : <Mine />}
    </section>
  );
}

/** K12-MB-3c: the parent's own number as their school has it (others see it masked). */
function SchoolPhone() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["me", "school-phone"],
    queryFn: () => platformApi.mySchoolPhone(s),
  });
  if (!q.data?.phone) return null;
  return (
    <p className="rounded-ogc border border-border bg-surface px-4 py-3 text-sm">
      {t(
        "Your number in the school's records: {phone}. Others see it masked; staff and your child's homeroom teacher can show it to call you.",
        {
          phone: q.data.phone,
        },
      )}
    </p>
  );
}

/** Zalo sends the OA admin here after granting OGC's app access to the OA (no sign-in needed). */
export function ZaloOaCallbackPage() {
  const t = useT();
  const [p] = useSearchParams();
  const code = p.get("code");
  return (
    <section className="mx-auto max-w-xl space-y-4 p-6">
      <PageHeader title="Zalo Official Account" />
      {code ? (
        <>
          <p className="text-sm">
            {t("Paste this code into the command on the server within a few minutes:")}
          </p>
          <pre className="overflow-x-auto rounded-xl bg-surface-2 p-3 text-xs">
            node dist/notifyWorker.mjs connect {code}
          </pre>
        </>
      ) : (
        <p className="text-sm text-muted">{t("No code from Zalo here.")}</p>
      )}
    </section>
  );
}
