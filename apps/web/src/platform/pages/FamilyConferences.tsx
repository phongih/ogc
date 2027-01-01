/*
 * PTC-1: a family books parent–teacher conferences (web and Zalo Mini App): for each child, the
 * teachers who take part (homeroom and subject teachers), their free times; then the bookings
 * with the room or online link, and the notes and actions the teacher shared.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConferenceBooking, FamilyConference, FamilyConferenceTeacher } from "@ogc/contracts";
import { Button, Card, Chip, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { useChildren } from "../children";
import { useMiniApp } from "../miniapp";
import {
  BOOKING_LABEL,
  BOOKING_TONE,
  ENTRY_LABEL,
  INPUT,
  KIND_LABEL,
  OWNER_LABEL,
  REASON,
  dayLabel,
  vnDate,
  vnTime,
  whenText,
  windowsText,
} from "./conferenceShared";

export function FamilyConferences() {
  const { t } = useI18n();
  const s = useSignedIn();
  const { active } = useChildren(s);
  const q = useQuery({
    queryKey: ["conf", "family"],
    queryFn: () => platformApi.familyConferences(s),
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const mineOnly = <T extends { learnerId: string }>(x: T) => !active || x.learnerId === active;
  const bookings = q.data.bookings.filter(mineOnly);
  const confs = q.data.conferences
    .map((c) => ({ ...c, children: c.children.filter(mineOnly) }))
    .filter((c) => c.children.length > 0);
  return (
    <section className="space-y-5">
      <PageHeader
        title="Parent–teacher conferences"
        subtitle="Book a time with your child's teachers."
      />
      {msg ? (
        <p
          role={msg.ok ? "status" : "alert"}
          className={msg.ok ? "text-success-ink" : "text-danger"}
        >
          {msg.text}
        </p>
      ) : null}
      {bookings.length ? (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">{t("My bookings")}</h2>
          {bookings.map((b) => (
            <BookingCard key={b.id} b={b} onMsg={setMsg} />
          ))}
        </div>
      ) : null}
      {confs.length === 0 && bookings.length === 0 ? (
        <EmptyState
          title="No conferences open"
          hint="When the school opens parent–teacher conferences, you can book here."
        />
      ) : null}
      {confs.map((c) => (
        <ConferenceCard key={c.id} c={c} onMsg={setMsg} />
      ))}
    </section>
  );
}

function BookingCard({
  b,
  onMsg,
}: {
  b: ConferenceBooking;
  onMsg: (m: { ok: boolean; text: string } | null) => void;
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const shared = b.entries ?? [];
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm text-muted">
            {b.conferenceName} · {b.learnerName}
          </p>
          <p className="text-lg font-semibold">
            {dayLabel(b.start, locale)} · {vnTime(b.start)}–{vnTime(b.end)}
          </p>
          <p className="text-sm">
            {t("with {name}", { name: b.teacherName })}
            {b.mode === "online" ? ` · ${t("Online")}` : b.room ? ` · ${t("Room")} ${b.room}` : ""}
            {b.kind === "three_way" ? ` · ${t("your child joins")}` : ""}
          </p>
        </div>
        <Chip tone={BOOKING_TONE[b.state]}>{t(BOOKING_LABEL[b.state])}</Chip>
      </div>
      {b.meetingUrl && (b.state === "booked" || b.state === "checked_in") ? (
        <a
          className="inline-flex rounded-full bg-brand px-4 py-2 text-sm font-semibold text-brand-fg"
          href={b.meetingUrl}
          target="_blank"
          rel="noreferrer"
        >
          {t("Join online")}
        </a>
      ) : null}
      {b.question ? (
        <p className="text-sm text-muted">
          {t("Your question")}: {b.question}
        </p>
      ) : null}
      {shared.length ? (
        <div className="space-y-2 rounded-ogc bg-surface-2 p-3 text-sm">
          <p className="font-medium">{t("From the teacher")}</p>
          <ul className="space-y-2">
            {shared.map((e) => (
              <li key={e.id}>
                <span className="mr-2">
                  <Chip tone={e.kind === "action" ? "accent" : "plain"}>
                    {t(ENTRY_LABEL[e.kind])}
                  </Chip>
                </span>
                <span
                  className={`whitespace-pre-line ${e.doneAt ? "line-through text-muted" : ""}`}
                >
                  {e.body}
                </span>
                {e.kind === "action" && (e.owner || e.dueOn) ? (
                  <span className="block text-xs text-muted">
                    {e.owner ? t(OWNER_LABEL[e.owner]) : ""}
                    {e.dueOn ? ` · ${t("due")} ${dayLabel(`${e.dueOn}T05:00:00Z`, locale)}` : ""}
                    {e.doneAt ? ` · ${t("Done")}` : ""}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {b.canCancel ? (
        cancelling ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{t("Cancel this booking?")}</span>
            <Button
              onClick={async () => {
                const r = await platformApi.conferencesWrite(s, `/bookings/${b.id}`, {
                  action: "cancel",
                });
                onMsg(
                  r.ok
                    ? { ok: true, text: t("Booking cancelled.") }
                    : { ok: false, text: t(REASON[r.reason] ?? "Could not save.") },
                );
                setCancelling(false);
                await qc.invalidateQueries({ queryKey: ["conf"] });
              }}
            >
              {t("Yes, cancel it")}
            </Button>
            <Button variant="ghost" onClick={() => setCancelling(false)}>
              {t("Keep it")}
            </Button>
          </div>
        ) : (
          <button
            type="button"
            className="text-sm text-danger underline"
            onClick={() => setCancelling(true)}
          >
            {t("Cancel booking")}
          </button>
        )
      ) : null}
    </Card>
  );
}

function ConferenceCard({
  c,
  onMsg,
}: {
  c: FamilyConference;
  onMsg: (m: { ok: boolean; text: string } | null) => void;
}) {
  const { t, locale } = useI18n();
  const now = Date.now();
  const status = c.bookable
    ? c.closesAt
      ? `${t("Booking closes")} ${whenText(c.closesAt, locale)}`
      : t("Booking is open")
    : c.state === "open" && c.opensAt && Date.parse(c.opensAt) > now
      ? `${t("Booking opens")} ${whenText(c.opensAt, locale)}`
      : t("Booking has closed. Please contact the school to change a time.");
  return (
    <Card className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{c.name}</h2>
          <Chip>{t(KIND_LABEL[c.kind])}</Chip>
        </div>
        <p className="mt-1 text-sm text-muted">{windowsText(c.windows, locale)}</p>
        <p className={`text-sm ${c.bookable ? "text-success-ink" : "text-muted"}`}>{status}</p>
        {c.note ? <p className="mt-2 whitespace-pre-line text-sm">{c.note}</p> : null}
      </div>
      {c.children.map((k) => (
        <div key={k.learnerId} className="space-y-2">
          <h3 className="font-semibold">{k.name}</h3>
          <ul className="divide-y divide-border rounded-ogc border border-border">
            {k.teachers.map((x) => (
              <TeacherRow key={x.teacherId} c={c} learnerId={k.learnerId} x={x} onMsg={onMsg} />
            ))}
          </ul>
        </div>
      ))}
    </Card>
  );
}

function TeacherRow({
  c,
  learnerId,
  x,
  onMsg,
}: {
  c: FamilyConference;
  learnerId: string;
  x: FamilyConferenceTeacher;
  onMsg: (m: { ok: boolean; text: string } | null) => void;
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const mini = useMiniApp();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState("");
  const [mode, setMode] = useState<"in_person" | "online">("in_person");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const days = [...new Set(x.free.map((f) => vnDate(f.start)))].sort();
  const book = async () => {
    setBusy(true);
    try {
      const r = await platformApi.conferencesWrite(s, `/${c.id}/book`, {
        slotId: pick,
        learnerId,
        mode,
        question: question.trim() || null,
        channel: mini ? "miniapp" : "web",
      });
      if (r.ok) {
        onMsg({ ok: true, text: t("Booked. See “My bookings” above.") });
        setOpen(false);
        setPick("");
        setQuestion("");
      } else onMsg({ ok: false, text: t(REASON[r.reason] ?? "Could not save.") });
      await qc.invalidateQueries({ queryKey: ["conf"] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="space-y-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">{x.name}</p>
          <p className="text-xs text-muted">
            {x.what.replace("Homeroom", t("Homeroom"))}
            {x.room ? ` · ${t("Room")} ${x.room}` : ""}
            {x.online ? ` · ${t("online possible")}` : ""}
          </p>
        </div>
        {x.bookingId ? (
          <Chip tone="success" icon="check">
            {t("Booked")}
          </Chip>
        ) : c.bookable ? (
          x.free.length ? (
            <Button
              variant={open ? "ghost" : "primary"}
              className="px-4 py-1.5"
              onClick={() => setOpen(!open)}
            >
              {t(open ? "Close" : "Choose a time")}
            </Button>
          ) : (
            <span className="text-xs text-muted">{t("No free times left")}</span>
          )
        ) : null}
      </div>
      {open ? (
        <div className="space-y-3">
          {days.map((d) => (
            <div key={d}>
              <p className="mb-1 text-xs font-medium text-muted">
                {dayLabel(`${d}T05:00:00Z`, locale)}
              </p>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2">
                {x.free
                  .filter((f) => vnDate(f.start) === d)
                  .map((f) => (
                    <button
                      key={f.slotId}
                      type="button"
                      aria-pressed={pick === f.slotId}
                      onClick={() => setPick(f.slotId)}
                      className={`rounded-ogc border px-2 py-2 text-sm font-medium ${
                        pick === f.slotId
                          ? "border-brand bg-brand text-brand-fg"
                          : "border-border bg-surface hover:bg-surface-2"
                      }`}
                    >
                      {vnTime(f.start)}
                    </button>
                  ))}
              </div>
            </div>
          ))}
          {pick ? (
            <div className="space-y-2 rounded-ogc bg-surface-2 p-3 text-sm">
              {x.online ? (
                <div className="flex flex-wrap gap-4">
                  {(["in_person", "online"] as const).map((m) => (
                    <label key={m} className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        name={`mode-${x.teacherId}`}
                        checked={mode === m}
                        onChange={() => setMode(m)}
                      />
                      {t(m === "online" ? "Online" : "In person")}
                    </label>
                  ))}
                </div>
              ) : null}
              <label className="flex flex-col gap-1">
                {t("What would you like to talk about? (optional)")}
                <textarea
                  className={`${INPUT} min-h-16`}
                  maxLength={1000}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
              </label>
              <Button onClick={book} disabled={busy}>
                {t("Book {time}", {
                  time: vnTime(
                    x.free.find((f) => f.slotId === pick)?.start ?? new Date().toISOString(),
                  ),
                })}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
