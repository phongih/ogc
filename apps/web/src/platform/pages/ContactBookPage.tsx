/*
 * K12-4a (owner 28/12): the contact book of a K-12 school — the school and a learner's family
 * write to each other (notes, replies, "seen"), the homeroom teacher's daily notes, and meetings.
 * Learners neither see nor write in it.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ContactBookView, ContactEntry, ContactMeeting } from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { useChildren } from "../children";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

export function ContactBookPage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const nav = useNavigate();
  const family = s.role === "guardian";
  const { active } = useChildren(s);
  const q = useQuery({
    queryKey: ["contact", "inbox"],
    queryFn: () => platformApi.contactInbox(s),
  });
  const [find, setFind] = useState("");
  const found = useQuery({
    queryKey: ["contact", "find", find],
    queryFn: () => platformApi.contactLearners(s, find),
    enabled: !family && find.trim().length >= 2,
  });
  const [homeroom, setHomeroom] = useState("");
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const learners = q.data.learners.filter((l) => !family || !active || l.id === active);
  return (
    <section className="space-y-5">
      <PageHeader
        title="Contact book"
        subtitle={
          family
            ? "Notes from the school about your child; reply or ask a teacher to meet."
            : "Notes between the school and families, daily notes and meetings. Learners do not see the contact book."
        }
      />
      {!family ? (
        <Card>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            {t("Write about a learner")}
            <input
              className={`${INPUT} min-w-64`}
              placeholder={t("Type a name…")}
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
          </label>
          {found.data?.length ? (
            <ul className="mt-2 flex flex-wrap gap-2">
              {found.data.map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    className="rounded-full border border-border px-3 py-1 text-sm hover:bg-surface-2"
                    onClick={() => nav(`/contact-book/${encodeURIComponent(l.id)}`)}
                  >
                    {l.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}
      {!family && q.data.homerooms.length ? (
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{t("Daily notes")}</h2>
            <select
              className={INPUT}
              aria-label={t("Homeroom")}
              value={homeroom}
              onChange={(e) => setHomeroom(e.target.value)}
            >
              <option value="">{t("Choose a homeroom")}</option>
              {q.data.homerooms.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
          {homeroom ? <DailyNotes homeroom={homeroom} /> : null}
        </Card>
      ) : null}
      {!learners.length ? (
        <EmptyState
          title={
            family
              ? "Nothing in the contact book yet."
              : "No note yet: find a learner to write about."
          }
        />
      ) : (
        <Card>
          <ul>
            {learners.map((l) => (
              <li
                key={l.id}
                className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-sm first:border-t-0"
              >
                <Link
                  className="font-medium text-brand hover:underline"
                  to={`/contact-book/${encodeURIComponent(l.id)}`}
                >
                  {l.name}
                </Link>
                {l.homeroom ? <span className="text-xs text-muted">{l.homeroom}</span> : null}
                {l.unread ? (
                  <span className="rounded-full bg-brand px-2 py-0.5 text-xs text-white">
                    {t("{n} new", { n: l.unread })}
                  </span>
                ) : null}
                {l.openMeetings ? (
                  <span className="rounded-full bg-amber-weak px-2 py-0.5 text-xs text-amber-ink">
                    {t("{n} meeting asked", { n: l.openMeetings })}
                  </span>
                ) : null}
                {l.lastAt ? (
                  <span className="ml-auto text-xs text-muted">
                    {vnTime(l.lastAt).slice(0, 10)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function DailyNotes({ homeroom }: { homeroom: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [date, setDate] = useState(vnToday());
  const q = useQuery({
    queryKey: ["contact", "daily", homeroom, date],
    queryFn: () => platformApi.contactDaily(s, homeroom, date),
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) setNotes(Object.fromEntries(q.data.learners.map((l) => [l.id, l.note ?? ""])));
  }, [q.data]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  return (
    <div className="mt-3 space-y-2">
      <input
        className={INPUT}
        type="date"
        max={vnToday()}
        aria-label={t("Day")}
        value={date}
        onChange={(e) => setDate(e.target.value)}
      />
      <ul className="space-y-1">
        {v.learners.map((l) => (
          <li key={l.id} className="flex flex-wrap items-start gap-2 text-sm">
            <span className="w-48 pt-1">{l.name}</span>
            <textarea
              className={`${INPUT} min-w-64 flex-1`}
              rows={1}
              maxLength={2000}
              aria-label={t("Daily note for {name}", { name: l.name })}
              value={notes[l.id] ?? ""}
              onChange={(e) => setNotes({ ...notes, [l.id]: e.target.value })}
            />
            {l.seen ? <span className="pt-1 text-xs text-success-ink">{t("Seen")}</span> : null}
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <Button
          onClick={async () => {
            const changed = v.learners
              .filter((l) => (notes[l.id] ?? "").trim() !== (l.note ?? ""))
              .map((l) => ({ learnerId: l.id, body: (notes[l.id] ?? "").trim() }));
            const r = await platformApi.contactWrite(s, "/daily", {
              homeroomId: homeroom,
              date,
              notes: changed,
            });
            setMsg(
              r.ok
                ? t("Saved {n} notes.", { n: r.saved ?? 0 })
                : t("Could not save: {r}", { r: r.reason }),
            );
            if (r.ok) await qc.invalidateQueries({ queryKey: ["contact"] });
          }}
        >
          {t("Save the daily notes")}
        </Button>
        {msg ? (
          <span role="status" className="text-xs text-muted">
            {msg}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function ContactBookLearnerPage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const { learnerId = "" } = useParams();
  const q = useQuery({
    queryKey: ["contact", "book", learnerId],
    queryFn: () => platformApi.contactBook(s, learnerId),
    retry: false,
  });
  const [body, setBody] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  // opening the book marks what the other side wrote as seen
  useEffect(() => {
    if (q.data?.threads.some((x) => x.entry.unread || x.replies.some((r) => r.unread)))
      void platformApi
        .contactWrite(s, `/${encodeURIComponent(learnerId)}/seen`, {})
        .then(() => qc.invalidateQueries({ queryKey: ["contact", "inbox"] }));
  }, [q.data, learnerId, s, qc]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return <EmptyState title="This contact book is not yours to see." />;
  const v = q.data;
  const write = async (path: string, b: object) => {
    const r = await platformApi.contactWrite(s, path, b);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
    if (r.ok) await qc.invalidateQueries({ queryKey: ["contact"] });
    return r.ok;
  };
  const base = `/${encodeURIComponent(learnerId)}`;
  return (
    <section className="space-y-4">
      <Link to="/contact-book" className="text-sm text-brand-ink underline">
        {t("← Contact book")}
      </Link>
      <PageHeader title={v.learner.name} subtitle={v.learner.homeroom ?? undefined} />
      <Card>
        <textarea
          className={`${INPUT} w-full`}
          rows={3}
          maxLength={4000}
          aria-label={t(v.family ? "Write to the school" : "Write to the family")}
          placeholder={t(v.family ? "Write to the school" : "Write to the family")}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <div className="mt-2 flex items-center gap-2">
          <Button
            disabled={!body.trim()}
            onClick={async () => {
              if (await write(`${base}/entries`, { body: body.trim() })) setBody("");
            }}
          >
            {t("Send")}
          </Button>
          {msg ? (
            <span role="status" className="text-xs text-danger">
              {msg}
            </span>
          ) : null}
        </div>
      </Card>
      <Meetings v={v} base={base} write={write} />
      {!v.threads.length ? (
        <EmptyState title="Nothing in the contact book yet." />
      ) : (
        v.threads.map((th) => (
          <Card key={th.entry.id}>
            <EntryView e={th.entry} write={write} />
            {th.replies.length ? (
              <ul className="mt-2 space-y-2 border-l-2 border-border pl-3">
                {th.replies.map((r) => (
                  <li key={r.id}>
                    <EntryView e={r} write={write} />
                  </li>
                ))}
              </ul>
            ) : null}
            <Reply onSend={(b) => write(`${base}/entries`, { body: b, parentId: th.entry.id })} />
          </Card>
        ))
      )}
    </section>
  );
}

function EntryView({
  e,
  write,
}: {
  e: ContactEntry;
  write: (p: string, b: object) => Promise<boolean>;
}) {
  const { t } = useI18n();
  return (
    <div className="text-sm">
      <p className="text-xs text-muted">
        <span className="font-semibold text-ink">{e.authorName}</span>
        {e.kind === "daily" ? ` · ${t("Daily note {d}", { d: e.onDate ?? "" })}` : ""} ·{" "}
        {vnTime(e.at)}
        {e.unread ? (
          <span className="ml-2 rounded-full bg-brand px-2 text-white">{t("New")}</span>
        ) : null}
        {e.mine && e.seen ? <span className="ml-2 text-success-ink">✓ {t("Seen")}</span> : null}
        {e.mine ? (
          <button
            type="button"
            className="ml-2 text-xs text-muted underline"
            onClick={() => void write(`/entries/${e.id}/hide`, {})}
          >
            {t("Remove")}
          </button>
        ) : null}
      </p>
      <p className="mt-1 whitespace-pre-line">{e.body}</p>
    </div>
  );
}

function Reply({ onSend }: { onSend: (b: string) => Promise<boolean> }) {
  const { t } = useI18n();
  const [b, setB] = useState("");
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <input
        className={`${INPUT} min-w-64 flex-1`}
        maxLength={4000}
        aria-label={t("Reply")}
        placeholder={t("Reply…")}
        value={b}
        onChange={(e) => setB(e.target.value)}
      />
      <Button
        variant="ghost"
        disabled={!b.trim()}
        onClick={async () => {
          if (await onSend(b.trim())) setB("");
        }}
      >
        {t("Reply")}
      </Button>
    </div>
  );
}

const MEETING_STATE: Record<ContactMeeting["state"], string> = {
  requested: "Asked",
  confirmed: "Confirmed",
  declined: "Declined",
  cancelled: "Cancelled",
};

function Meetings({
  v,
  base,
  write,
}: {
  v: ContactBookView;
  base: string;
  write: (p: string, b: object) => Promise<boolean>;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [teacher, setTeacher] = useState(
    v.family ? (v.teachers[0]?.id ?? "") : (v.meTeacherId ?? ""),
  );
  const [topic, setTopic] = useState("");
  const [options, setOptions] = useState<string[]>([""]);
  const [place, setPlace] = useState("");
  const when = (x: string) =>
    new Date(x).toLocaleString(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Ho_Chi_Minh",
    });
  const canAsk = v.family ? v.teachers.length > 0 : !!v.meTeacherId;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t("Meetings")}</h2>
        {canAsk ? (
          <button
            type="button"
            className="text-sm font-semibold text-brand hover:underline"
            onClick={() => setOpen(!open)}
          >
            {t(v.family ? "Ask a teacher to meet" : "Ask the family to meet")}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-2 space-y-2 text-sm">
          {v.family ? (
            <select
              className={INPUT}
              aria-label={t("Teacher")}
              value={teacher}
              onChange={(e) => setTeacher(e.target.value)}
            >
              {v.teachers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {x.what}
                </option>
              ))}
            </select>
          ) : null}
          <input
            className={`${INPUT} w-full`}
            maxLength={300}
            aria-label={t("Topic")}
            placeholder={t("Topic")}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
          {options.map((o, i) => (
            <input
              key={i}
              className={INPUT}
              type="datetime-local"
              aria-label={t("Time {n}", { n: i + 1 })}
              value={o}
              onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))}
            />
          ))}
          {options.length < 3 ? (
            <button
              type="button"
              className="ml-2 text-xs text-brand underline"
              onClick={() => setOptions([...options, ""])}
            >
              {t("+ another time")}
            </button>
          ) : null}
          {!v.family ? (
            <input
              className={`${INPUT} w-full`}
              maxLength={300}
              aria-label={t("Place or link")}
              placeholder={t("Place or link")}
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            />
          ) : null}
          <Button
            disabled={!topic.trim() || !options.some(Boolean) || !teacher}
            onClick={async () => {
              const ok = await write(`${base}/meetings`, {
                teacherId: teacher,
                topic: topic.trim(),
                // the times are the school's (Vietnam, UTC+7)
                options: options
                  .filter(Boolean)
                  .map((o) => new Date(`${o}:00+07:00`).toISOString()),
                ...(place.trim() ? { place: place.trim() } : {}),
              });
              if (ok) {
                setOpen(false);
                setTopic("");
                setOptions([""]);
              }
            }}
          >
            {t("Send the request")}
          </Button>
        </div>
      ) : null}
      {v.meetings.length ? (
        <ul className="mt-2 space-y-2 text-sm">
          {v.meetings.map((m) => (
            <li key={m.id} className="border-t border-border pt-2">
              <p>
                <span className="font-medium">{m.topic}</span> · {m.teacherName} ·{" "}
                <span className="text-xs text-muted">
                  {t(MEETING_STATE[m.state])}
                  {m.at ? ` · ${when(m.at)}` : ""}
                  {m.place ? ` · ${m.place}` : ""}
                </span>
              </p>
              <p className="text-xs text-muted">
                {t("Asked by {n}", { n: m.requestedBy })}
                {m.state === "requested" ? ` · ${m.options.map(when).join(" / ")}` : ""}
                {m.note ? ` · ${m.note}` : ""}
              </p>
              {m.canDecide ? (
                <div className="mt-1 flex flex-wrap gap-2">
                  {m.options.map((o, i) => (
                    <Button
                      key={o}
                      variant="ghost"
                      onClick={() =>
                        void write(`/meetings/${m.id}`, { action: "confirm", option: i })
                      }
                    >
                      {t("Confirm {w}", { w: when(o) })}
                    </Button>
                  ))}
                  <Button
                    variant="ghost"
                    onClick={() => void write(`/meetings/${m.id}`, { action: "decline" })}
                  >
                    {t("Decline")}
                  </Button>
                </div>
              ) : m.mine && (m.state === "requested" || m.state === "confirmed") ? (
                <button
                  type="button"
                  className="mt-1 text-xs text-muted underline"
                  onClick={() => void write(`/meetings/${m.id}`, { action: "cancel" })}
                >
                  {t("Cancel the meeting")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

/** "2026-12-29 10:26" in Vietnam time: stored times are UTC. */
function vnTime(x: string): string {
  return new Date(x).toLocaleString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).slice(0, 16);
}
