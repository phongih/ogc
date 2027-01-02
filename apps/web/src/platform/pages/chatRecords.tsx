/*
 * CH-2 (owner 02/01/2027): records in a staff conversation — /action, /decision, /meeting, /poll.
 * The forms that post them, the cards that show their current state in the conversation, "My
 * actions" and the decisions register (the chat list's tabs), and upcoming meetings for the
 * schedule pages. Times are Viet Nam time.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CHAT_ACTION_STATUSES,
  CHAT_PRIORITIES,
  type ChatActionCard,
  type ChatActionStatus,
  type ChatDecisionCard,
  type ChatMeetingCard,
  type ChatPerson,
  type ChatPollCard,
  type ChatPriority,
  type ChatRecord,
  type ChatThreadView,
} from "@ogc/contracts";
import { Button, Chip, Spinner, type ChipTone } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { INPUT, Modal, PeoplePicker } from "./chatParts";

export type RecordKind = "action" | "decision" | "meeting" | "poll";
type Thread = ChatThreadView["thread"];

const VN = 7 * 3_600_000;
const vnDate = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const vnHm = (iso: string) => new Date(Date.parse(iso) + VN).toISOString().slice(11, 16);
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const whenText = (startsAt: string, endsAt: string, locale: string) => {
  const day = new Date(startsAt).toLocaleDateString(locale, {
    timeZone: "Asia/Ho_Chi_Minh",
    weekday: "long",
    day: "numeric",
    month: "numeric",
  });
  return `${day} · ${vnHm(startsAt)}–${vnHm(endsAt)}`;
};

const REASON: Record<string, string> = {
  not_allowed: "You may not do this.",
  not_found: "Not found — it may have been removed.",
  not_a_member: "Choose someone in this conversation.",
  bad_link: "That decision or meeting is not in this conversation.",
  not_proposed: "This decision is no longer proposed.",
  cancelled: "This meeting was cancelled.",
  over: "This meeting is over.",
  closed: "This poll is closed.",
  in_the_past: "Choose a time in the future.",
  invalid: "Please check what you wrote.",
};
const STATUS_LABEL: Record<ChatActionStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  blocked: "Stuck",
  done: "Done",
  cancelled: "Cancelled",
};
const STATUS_TONE: Record<ChatActionStatus, ChipTone> = {
  not_started: "plain",
  in_progress: "info",
  blocked: "warn",
  done: "success",
  cancelled: "muted",
};
const PRIORITY_LABEL: Record<ChatPriority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};
const NEW_TITLE: Record<RecordKind, string> = {
  action: "New action item",
  decision: "New decision",
  meeting: "New team meeting",
  poll: "New poll",
};
export const RECORD_MENU: { kind: RecordKind; icon: string; label: string; cmd: string }[] = [
  { kind: "action", icon: "✅", label: "Action item", cmd: "/action" },
  { kind: "decision", icon: "📌", label: "Decision", cmd: "/decision" },
  { kind: "meeting", icon: "📅", label: "Team meeting", cmd: "/meeting" },
  { kind: "poll", icon: "📊", label: "Poll", cmd: "/poll" },
];

function useAct() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body: object) => {
    setErr("");
    setBusy(true);
    try {
      const r = await platformApi.chatWrite(s, path, body);
      if (!r.ok) setErr(t(REASON[r.reason] ?? "Could not save."));
      await qc.invalidateQueries({ queryKey: ["chat"] });
      return r.ok;
    } finally {
      setBusy(false);
    }
  };
  return { act, err, busy };
}

// ── who: a member of the conversation ───────────────────────────────────────────────────────
function WhoPicker({
  th,
  value,
  onChange,
  label,
}: {
  th: Thread;
  value: ChatPerson | null;
  onChange: (p: ChatPerson | null) => void;
  label: string;
}) {
  const { t } = useI18n();
  // a channel's readers come from its audience: search, the server checks membership
  if (th.kind === "channel")
    return (
      <div className="space-y-1">
        <span className="text-sm font-medium">{t(label)}</span>
        <PeoplePicker
          label={label}
          max={1}
          value={value ? [value] : []}
          onChange={(v) => onChange(v[0] ?? null)}
        />
      </div>
    );
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{t(label)}</span>
      <select
        className={INPUT}
        value={value?.pid ?? ""}
        onChange={(e) => {
          const m = th.members.find((x) => x.pid === e.target.value);
          onChange(m ? { pid: m.pid, name: m.name, role: "staff" } : null);
        }}
      >
        <option value="">{t("Choose…")}</option>
        {th.members.map((m) => (
          <option key={m.pid} value={m.pid}>
            {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}

// ── the forms ───────────────────────────────────────────────────────────────────────────────
export function RecordForm({
  kind,
  th,
  me,
  preset,
  onClose,
}: {
  kind: RecordKind;
  th: Thread;
  me: ChatPerson;
  preset?: { title?: string; decisionId?: string; meetingId?: string; linkTitle?: string };
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { act, err, busy } = useAct();
  const [title, setTitle] = useState(preset?.title ?? "");
  const [text, setText] = useState("");
  const [context, setContext] = useState("");
  const [who, setWho] = useState<ChatPerson | null>(kind === "decision" ? me : null);
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState<ChatPriority>("medium");
  const [date, setDate] = useState(vnDate(Date.now() + 86_400_000));
  const [from, setFrom] = useState("15:30");
  const [to, setTo] = useState("16:30");
  const [place, setPlace] = useState("");
  const [link, setLink] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [hide, setHide] = useState(false);
  const [closeDate, setCloseDate] = useState("");
  const [closeTime, setCloseTime] = useState("17:00");
  const opts = options.map((o) => o.trim()).filter(Boolean);
  const ok =
    title.trim() &&
    (kind === "action" || kind === "decision" ? !!who : true) &&
    (kind === "meeting" ? !!date && from < to && (!link || link.startsWith("https://")) : true) &&
    (kind === "poll"
      ? opts.length >= 2 && new Set(opts.map((o) => o.toLowerCase())).size === opts.length
      : true);
  const submit = async () => {
    const body =
      kind === "action"
        ? {
            title,
            ...(text.trim() ? { detail: text } : {}),
            assignee: who!.pid,
            ...(due ? { dueOn: due } : {}),
            priority,
            ...(preset?.decisionId ? { decisionId: preset.decisionId } : {}),
            ...(preset?.meetingId ? { meetingId: preset.meetingId } : {}),
          }
        : kind === "decision"
          ? {
              title,
              ...(text.trim() ? { decision: text } : {}),
              ...(context.trim() ? { context } : {}),
              owner: who!.pid,
              ...(preset?.meetingId ? { meetingId: preset.meetingId } : {}),
            }
          : kind === "meeting"
            ? {
                title,
                startsAt: `${date}T${from}:00+07:00`,
                endsAt: `${date}T${to}:00+07:00`,
                ...(place.trim() ? { location: place } : {}),
                ...(link.trim() ? { joinUrl: link.trim() } : {}),
              }
            : {
                question: title,
                options: opts,
                multi,
                anonymous,
                hideResults: hide,
                ...(closeDate ? { closesAt: `${closeDate}T${closeTime}:00+07:00` } : {}),
              };
    if (await act(`/threads/${th.id}/${kind}s`, body)) onClose();
  };
  const heading = RECORD_MENU.find((m) => m.kind === kind)!;
  return (
    <Modal title={`${heading.icon} ${t(NEW_TITLE[kind])}`} onClose={onClose}>
      <div className="space-y-3">
        {preset?.linkTitle ? (
          <p className="rounded-ogc bg-surface-2 px-3 py-2 text-xs text-muted">
            {t(preset.decisionId ? "Carries out: {title}" : "From the meeting: {title}", {
              title: preset.linkTitle,
            })}
          </p>
        ) : null}
        <label className="block space-y-1 text-sm">
          <span className="font-medium">
            {t(
              kind === "poll"
                ? "Question"
                : kind === "action"
                  ? "What needs doing"
                  : kind === "decision"
                    ? "Decision title"
                    : "Meeting title",
            )}
          </span>
          <input
            className={INPUT}
            autoFocus
            maxLength={kind === "poll" ? 300 : 250}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {kind === "action" ? (
          <>
            <WhoPicker th={th} value={who} onChange={setWho} label="Who does it" />
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("Due date")}</span>
                <input
                  type="date"
                  className={INPUT}
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("Priority")}</span>
                <select
                  className={INPUT}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as ChatPriority)}
                >
                  {CHAT_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {t(PRIORITY_LABEL[p])}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("Details (optional)")}</span>
              <textarea
                className={`${INPUT} min-h-20`}
                maxLength={2000}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          </>
        ) : null}
        {kind === "decision" ? (
          <>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("The decision")}</span>
              <textarea
                className={`${INPUT} min-h-20`}
                maxLength={4000}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("Why (optional)")}</span>
              <textarea
                className={`${INPUT} min-h-16`}
                maxLength={2000}
                value={context}
                onChange={(e) => setContext(e.target.value)}
              />
            </label>
            <WhoPicker th={th} value={who} onChange={setWho} label="Who agrees it" />
            <p className="text-xs text-muted">
              {t("It stays proposed until that person presses Agree.")}
            </p>
          </>
        ) : null}
        {kind === "meeting" ? (
          <>
            <div className="grid grid-cols-3 gap-3">
              <label className="col-span-3 block space-y-1 text-sm sm:col-span-1">
                <span className="font-medium">{t("Date")}</span>
                <input
                  type="date"
                  className={INPUT}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("Starts")}</span>
                <input
                  type="time"
                  className={INPUT}
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("Ends")}</span>
                <input
                  type="time"
                  className={INPUT}
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
            </div>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("Room (optional)")}</span>
              <input
                className={INPUT}
                maxLength={200}
                value={place}
                onChange={(e) => setPlace(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("Online link (optional)")}</span>
              <input
                className={INPUT}
                placeholder="https://…"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
            </label>
            <p className="text-xs text-muted">
              {t("Everyone in this conversation is invited. Times are Viet Nam time.")}
            </p>
          </>
        ) : null}
        {kind === "poll" ? (
          <>
            <div className="space-y-2">
              <span className="text-sm font-medium">{t("Options")}</span>
              {options.map((o, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    className={INPUT}
                    aria-label={t("Option {n}", { n: i + 1 })}
                    maxLength={200}
                    value={o}
                    onChange={(e) =>
                      setOptions(options.map((x, j) => (j === i ? e.target.value : x)))
                    }
                  />
                  {options.length > 2 ? (
                    <button
                      type="button"
                      aria-label={t("Remove")}
                      className="px-2 text-muted hover:text-danger"
                      onClick={() => setOptions(options.filter((_, j) => j !== i))}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              ))}
              {options.length < 10 ? (
                <button
                  type="button"
                  className="text-xs font-semibold text-brand"
                  onClick={() => setOptions([...options, ""])}
                >
                  + {t("Add an option")}
                </button>
              ) : null}
            </div>
            <div className="space-y-1.5 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={multi}
                  onChange={(e) => setMulti(e.target.checked)}
                />
                {t("Several choices allowed")}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={anonymous}
                  onChange={(e) => setAnonymous(e.target.checked)}
                />
                {t("Anonymous (nobody sees who chose what, not even you)")}
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
                {t("Show results only after voting")}
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("Closes (optional)")}</span>
                <input
                  type="date"
                  className={INPUT}
                  value={closeDate}
                  onChange={(e) => setCloseDate(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("At")}</span>
                <input
                  type="time"
                  className={INPUT}
                  disabled={!closeDate}
                  value={closeTime}
                  onChange={(e) => setCloseTime(e.target.value)}
                />
              </label>
            </div>
          </>
        ) : null}
        {err ? (
          <p role="alert" className="text-sm text-danger">
            {err}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" className="px-4 py-1.5" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button className="px-5 py-1.5" disabled={!ok || busy} onClick={submit}>
            {t("Post")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ── the cards ───────────────────────────────────────────────────────────────────────────────
const CARD =
  "w-full max-w-md space-y-2 rounded-2xl border border-border bg-surface p-4 text-sm shadow-sm";

export function RecordCard({
  r,
  th,
  onMake,
}: {
  r: ChatRecord;
  th: Thread;
  onMake: (
    kind: RecordKind,
    preset: { decisionId?: string; meetingId?: string; linkTitle: string },
  ) => void;
}) {
  if (r.kind === "action") return <ActionView a={r} />;
  if (r.kind === "decision") return <DecisionView d={r} th={th} onMake={onMake} />;
  if (r.kind === "meeting") return <MeetingView m={r} th={th} onMake={onMake} />;
  return <PollView p={r} />;
}

function ActionView({ a }: { a: ChatActionCard }) {
  const { t } = useI18n();
  const { act, err, busy } = useAct();
  const patch = (body: object) => act(`/actions/${a.id}`, body);
  const [why, setWhy] = useState<string | null>(null);
  return (
    <div className={CARD}>
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold">
          <span aria-hidden="true">✅ </span>
          <span className={a.status === "done" || a.status === "cancelled" ? "line-through" : ""}>
            {a.title}
          </span>
        </p>
        <Chip tone={STATUS_TONE[a.status]}>{t(STATUS_LABEL[a.status])}</Chip>
      </div>
      <p className="text-xs text-muted">
        {t("For {name}", { name: a.assignee.name })}
        {a.dueOn ? (
          <span className={a.overdue ? "font-semibold text-danger" : ""}>
            {" · "}
            {t(a.overdue ? "late, due {d}" : "due {d}", { d: dm(a.dueOn) })}
          </span>
        ) : null}
        {a.priority !== "medium" ? ` · ${t(PRIORITY_LABEL[a.priority])}` : ""}
        {" · "}
        {t("from {name}", { name: a.creator.name })}
      </p>
      {a.detail ? <p className="whitespace-pre-wrap">{a.detail}</p> : null}
      {a.status === "blocked" && a.blockedReason ? (
        <p className="rounded-ogc bg-amber-50 px-2 py-1 text-xs text-amber-ink">
          ⚠ {a.blockedReason}
        </p>
      ) : null}
      {a.decision ? <p className="text-xs text-muted">📌 {a.decision.title}</p> : null}
      {a.meeting ? <p className="text-xs text-muted">📅 {a.meeting.title}</p> : null}
      {a.canEdit ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
          <select
            className="rounded-ogc border border-border bg-surface px-2 py-1 text-xs"
            aria-label={t("Status")}
            disabled={busy}
            value={a.status}
            onChange={(e) => {
              const status = e.target.value as ChatActionStatus;
              if (status === "blocked") setWhy(a.blockedReason ?? "");
              else void patch({ status });
            }}
          >
            {CHAT_ACTION_STATUSES.map((x) => (
              <option key={x} value={x}>
                {t(STATUS_LABEL[x])}
              </option>
            ))}
          </select>
          <input
            type="date"
            aria-label={t("Due date")}
            className="rounded-ogc border border-border bg-surface px-2 py-1 text-xs"
            value={a.dueOn ?? ""}
            onChange={(e) => void patch({ dueOn: e.target.value || null })}
          />
          {a.status !== "done" ? (
            <Button
              className="ml-auto px-3 py-1 text-xs"
              disabled={busy}
              onClick={() => patch({ status: "done" })}
            >
              {t("Mark done")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {why !== null ? (
        <div className="flex gap-2">
          <input
            className={INPUT}
            autoFocus
            aria-label={t("What is it waiting for?")}
            placeholder={t("What is it waiting for?")}
            maxLength={500}
            value={why}
            onChange={(e) => setWhy(e.target.value)}
          />
          <Button
            className="shrink-0 px-3 py-1 text-xs"
            disabled={busy}
            onClick={async () => {
              if (await patch({ status: "blocked", blockedReason: why })) setWhy(null);
            }}
          >
            {t("Save")}
          </Button>
        </div>
      ) : null}
      {err ? <p className="text-xs text-danger">{err}</p> : null}
    </div>
  );
}

function DecisionView({
  d,
  th,
  onMake,
}: {
  d: ChatDecisionCard;
  th: Thread;
  onMake: (kind: RecordKind, preset: { decisionId?: string; linkTitle: string }) => void;
}) {
  const { t } = useI18n();
  const { act, err, busy } = useAct();
  return (
    <div className={`${CARD} ${d.status === "agreed" ? "border-emerald-300" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold">
          <span aria-hidden="true">📌 </span>
          {d.title}
        </p>
        <Chip
          tone={d.status === "agreed" ? "success" : d.status === "withdrawn" ? "muted" : "warn"}
        >
          {t(
            d.status === "agreed" ? "Agreed" : d.status === "withdrawn" ? "Withdrawn" : "Proposed",
          )}
        </Chip>
      </div>
      {d.decision ? <p className="whitespace-pre-wrap">{d.decision}</p> : null}
      {d.context ? (
        <p className="whitespace-pre-wrap text-xs text-muted">
          {t("Why")}: {d.context}
        </p>
      ) : null}
      <p className="text-xs text-muted">
        {d.status === "agreed"
          ? t("Agreed by {name}", { name: d.owner.name })
          : t("Waiting for {name} to agree", { name: d.owner.name })}
        {" · "}
        {t("from {name}", { name: d.creator.name })}
        {d.actions.total
          ? ` · ${t("{a} of {b} actions done", { a: d.actions.done, b: d.actions.total })}`
          : ""}
      </p>
      {d.meeting ? <p className="text-xs text-muted">📅 {d.meeting.title}</p> : null}
      <div className="flex flex-wrap gap-2 border-t border-border pt-2">
        {d.canAgree ? (
          <Button
            className="px-3 py-1 text-xs"
            disabled={busy}
            onClick={() => act(`/decisions/${d.id}`, { action: "agree" })}
          >
            {t("Agree")}
          </Button>
        ) : null}
        {d.canWithdraw ? (
          <Button
            variant="ghost"
            className="px-3 py-1 text-xs"
            disabled={busy}
            onClick={() => act(`/decisions/${d.id}`, { action: "withdraw" })}
          >
            {t("Withdraw")}
          </Button>
        ) : null}
        {d.status !== "withdrawn" && th.canPost ? (
          <button
            type="button"
            className="text-xs font-semibold text-brand hover:underline"
            onClick={() => onMake("action", { decisionId: d.id, linkTitle: d.title })}
          >
            + {t("An action for it")}
          </button>
        ) : null}
      </div>
      {err ? <p className="text-xs text-danger">{err}</p> : null}
    </div>
  );
}

function MeetingView({
  m,
  th,
  onMake,
}: {
  m: ChatMeetingCard;
  th: Thread;
  onMake: (kind: RecordKind, preset: { meetingId?: string; linkTitle: string }) => void;
}) {
  const { t, locale } = useI18n();
  const { act, err, busy } = useAct();
  const [who, setWho] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState(m.notes ?? "");
  const over = Date.parse(m.endsAt) < Date.now();
  const answer = (a: "yes" | "no" | "maybe") =>
    act(`/meetings/${m.id}`, { action: "rsvp", answer: a });
  const pick = (a: "yes" | "no" | "maybe", label: string, n: number) => (
    <button
      type="button"
      aria-pressed={m.mine === a}
      disabled={busy || over || m.cancelled}
      onClick={() => answer(a)}
      className={`rounded-full px-3 py-1 text-xs font-semibold ${
        m.mine === a ? "bg-brand text-white" : "bg-surface-2 text-fg hover:bg-brand-weak"
      } disabled:opacity-60`}
    >
      {t(label)} · {n}
    </button>
  );
  return (
    <div className={CARD}>
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold">
          <span aria-hidden="true">📅 </span>
          <span className={m.cancelled ? "line-through" : ""}>{m.title}</span>
        </p>
        {m.cancelled ? (
          <Chip tone="danger">{t("Cancelled")}</Chip>
        ) : over ? (
          <Chip tone="plain">{t("Over")}</Chip>
        ) : null}
      </div>
      <p className="font-medium">{whenText(m.startsAt, m.endsAt, locale)}</p>
      {m.location ? <p className="text-xs text-muted">📍 {m.location}</p> : null}
      {m.joinUrl && !m.cancelled ? (
        <a
          href={m.joinUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-block text-xs font-semibold text-brand hover:underline"
        >
          🔗 {t("Join online")}
        </a>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {pick("yes", "Going", m.counts.yes)}
        {pick("maybe", "Maybe", m.counts.maybe)}
        {pick("no", "Not going", m.counts.no)}
        <button
          type="button"
          className="text-xs text-muted hover:underline"
          onClick={() => setWho(!who)}
        >
          {t("{n} invited", { n: m.counts.invited })}
        </button>
      </div>
      {who ? (
        <ul className="space-y-0.5 text-xs text-muted">
          {m.answers.map((a, i) => (
            <li key={i}>
              {a.name} —{" "}
              {t(a.answer === "yes" ? "Going" : a.answer === "no" ? "Not going" : "Maybe")}
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? (
        <div className="space-y-2 border-t border-border pt-2">
          <textarea
            className={`${INPUT} min-h-28`}
            aria-label={t("Minutes")}
            maxLength={10000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              className="px-3 py-1 text-xs"
              disabled={busy}
              onClick={async () => {
                if (await act(`/meetings/${m.id}`, { action: "notes", notes })) setEditing(false);
              }}
            >
              {t("Save")}
            </Button>
            <button type="button" className="text-xs text-muted" onClick={() => setEditing(false)}>
              {t("Cancel")}
            </button>
          </div>
        </div>
      ) : m.notes ? (
        <div className="space-y-1 border-t border-border pt-2">
          <p className="text-xs font-semibold text-muted">{t("Minutes")}</p>
          <p className="whitespace-pre-wrap">{m.notes}</p>
          {m.notesBy ? <p className="text-[11px] text-muted">{m.notesBy}</p> : null}
        </div>
      ) : null}
      {m.actions.length || m.decisions.length ? (
        <ul className="space-y-0.5 border-t border-border pt-2 text-xs">
          {m.decisions.map((d) => (
            <li key={d.id}>
              📌 {d.title} · {t(d.status === "agreed" ? "Agreed" : "Proposed")}
            </li>
          ))}
          {m.actions.map((a) => (
            <li key={a.id}>
              ✅ {a.title} — {a.assignee} · {t(STATUS_LABEL[a.status])}
            </li>
          ))}
        </ul>
      ) : null}
      {(m.canEdit || m.canCancel) && !m.cancelled ? (
        <div className="flex flex-wrap gap-3 border-t border-border pt-2 text-xs">
          {m.canEdit && !editing ? (
            <button
              type="button"
              className="font-semibold text-brand hover:underline"
              onClick={() => setEditing(true)}
            >
              {t(m.notes ? "Edit the minutes" : "Write the minutes")}
            </button>
          ) : null}
          {m.canEdit && th.canPost ? (
            <>
              <button
                type="button"
                className="font-semibold text-brand hover:underline"
                onClick={() => onMake("action", { meetingId: m.id, linkTitle: m.title })}
              >
                + {t("Action item")}
              </button>
              <button
                type="button"
                className="font-semibold text-brand hover:underline"
                onClick={() => onMake("decision", { meetingId: m.id, linkTitle: m.title })}
              >
                + {t("Decision")}
              </button>
            </>
          ) : null}
          {m.canCancel && !over ? (
            <button
              type="button"
              className="ml-auto text-danger hover:underline"
              onClick={() =>
                window.confirm(t("Cancel this meeting for everyone?")) &&
                act(`/meetings/${m.id}`, { action: "cancel" })
              }
            >
              {t("Cancel this team meeting")}
            </button>
          ) : null}
        </div>
      ) : null}
      {err ? <p className="text-xs text-danger">{err}</p> : null}
    </div>
  );
}

function PollView({ p }: { p: ChatPollCard }) {
  const { t, locale } = useI18n();
  const { act, err, busy } = useAct();
  const [pick, setPick] = useState<number[]>(p.mine);
  const [changing, setChanging] = useState(false);
  const voting = !p.closed && (p.mine.length === 0 || changing);
  const max = Math.max(1, ...p.options.map((o) => o.votes ?? 0));
  return (
    <div className={CARD}>
      <p className="font-semibold">
        <span aria-hidden="true">📊 </span>
        {p.question}
      </p>
      <p className="text-xs text-muted">
        {[
          t(p.multi ? "Several choices" : "One choice"),
          p.anonymous ? t("Anonymous") : "",
          p.closed
            ? t("Closed")
            : p.closesAt
              ? t("Closes {when}", {
                  when: new Date(p.closesAt).toLocaleString(locale, {
                    timeZone: "Asia/Ho_Chi_Minh",
                    day: "numeric",
                    month: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                })
              : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {voting ? (
        <fieldset className="space-y-1.5">
          <legend className="sr-only">{p.question}</legend>
          {p.options.map((o, i) => (
            <label
              key={i}
              className="flex cursor-pointer items-center gap-2 rounded-ogc border border-border px-3 py-2 hover:bg-surface-2"
            >
              <input
                type={p.multi ? "checkbox" : "radio"}
                name={`poll-${p.id}`}
                checked={pick.includes(i)}
                onChange={(e) =>
                  setPick(
                    p.multi ? (e.target.checked ? [...pick, i] : pick.filter((x) => x !== i)) : [i],
                  )
                }
              />
              {o.text}
            </label>
          ))}
          <Button
            className="px-4 py-1 text-xs"
            disabled={!pick.length || busy}
            onClick={async () => {
              if (await act(`/polls/${p.id}`, { action: "vote", choices: pick }))
                setChanging(false);
            }}
          >
            {t("Vote")}
          </Button>
        </fieldset>
      ) : null}
      {p.showResults && !voting ? (
        <ul className="space-y-1.5">
          {p.options.map((o, i) => (
            <li key={i} className="space-y-0.5">
              <div className="flex justify-between gap-2 text-sm">
                <span className={p.mine.includes(i) ? "font-semibold" : ""}>
                  {p.mine.includes(i) ? "✓ " : ""}
                  {o.text}
                </span>
                <span className="text-muted">{o.votes}</span>
              </div>
              <div className="h-1.5 rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full bg-brand"
                  style={{ width: `${((o.votes ?? 0) / max) * 100}%` }}
                />
              </div>
              {o.voters && o.voters.length ? (
                <p className="text-[11px] text-muted">{o.voters.join(", ")}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!p.showResults && !voting ? (
        <p className="text-xs text-muted">{t("Results show after you vote.")}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-2 text-xs text-muted">
        <span>{t("{n} voted", { n: p.voted })}</span>
        {!p.closed && p.mine.length && !changing ? (
          <button
            type="button"
            className="font-semibold text-brand hover:underline"
            onClick={() => setChanging(true)}
          >
            {t("Change my vote")}
          </button>
        ) : null}
        {p.canClose ? (
          <button
            type="button"
            className="ml-auto hover:underline"
            onClick={() => act(`/polls/${p.id}`, { action: "close" })}
          >
            {t("Close the poll")}
          </button>
        ) : null}
      </div>
      {err ? <p className="text-xs text-danger">{err}</p> : null}
    </div>
  );
}

// ── the lists ───────────────────────────────────────────────────────────────────────────────
export function MyActionsList({ me, onOpen }: { me: string; onOpen: (threadId: string) => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [all, setAll] = useState(false);
  const [side, setSide] = useState<"mine" | "given">("mine");
  const q = useQuery({
    queryKey: ["chat", "actions", all],
    queryFn: () => platformApi.chatActions(s, all),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  const items = (q.data?.items ?? []).filter((a) =>
    side === "mine" ? a.assignee.pid === me : a.creator.pid === me && a.assignee.pid !== me,
  );
  return (
    <div className="space-y-2 p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(["mine", "given"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={side === k}
            onClick={() => setSide(k)}
            className={`rounded-full px-3 py-1 ${side === k ? "bg-brand-weak font-semibold text-brand-ink" : "bg-surface-2 text-muted"}`}
          >
            {t(k === "mine" ? "For me" : "I gave")}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-1 text-muted">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          {t("Show done")}
        </label>
      </div>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">{t("No actions.")}</p>
      ) : null}
      <ul className="space-y-2">
        {items.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              onClick={() => onOpen(a.threadId)}
              className="w-full rounded-ogc border border-border px-3 py-2 text-left hover:bg-surface-2"
            >
              <span className="flex items-start justify-between gap-2">
                <span
                  className={`text-sm font-semibold ${a.status === "done" ? "line-through" : ""}`}
                >
                  {a.title}
                </span>
                <Chip tone={STATUS_TONE[a.status]}>{t(STATUS_LABEL[a.status])}</Chip>
              </span>
              <span className="block text-xs text-muted">
                {side === "given" ? `${a.assignee.name} · ` : ""}
                {a.threadTitle}
                {a.dueOn ? (
                  <span className={a.overdue ? "font-semibold text-danger" : ""}>
                    {" · "}
                    {t(a.overdue ? "late, due {d}" : "due {d}", { d: dm(a.dueOn) })}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DecisionsList({ onOpen }: { onOpen: (threadId: string) => void }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["chat", "decisions"],
    queryFn: () => platformApi.chatDecisions(s),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  const items = q.data?.items ?? [];
  return (
    <div className="space-y-2 p-3">
      <p className="text-xs text-muted">{t("Decisions made in your conversations.")}</p>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">{t("No decisions yet.")}</p>
      ) : null}
      <ul className="space-y-2">
        {items.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => onOpen(d.threadId)}
              className="w-full rounded-ogc border border-border px-3 py-2 text-left hover:bg-surface-2"
            >
              <span className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold">📌 {d.title}</span>
                <Chip tone={d.status === "agreed" ? "success" : "warn"}>
                  {t(d.status === "agreed" ? "Agreed" : "Proposed")}
                </Chip>
              </span>
              <span className="block text-xs text-muted">
                {d.threadTitle} · {d.owner.name} ·{" "}
                {new Date(d.at).toLocaleDateString(locale, { timeZone: "Asia/Ho_Chi_Minh" })}
                {d.actions.total
                  ? ` · ${t("{a} of {b} actions done", { a: d.actions.done, b: d.actions.total })}`
                  : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** the schedule pages: meetings of the next two weeks (not declined) */
export function UpcomingMeetings() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ["chat", "meetings"],
    queryFn: () => platformApi.chatMeetings(s, 14),
    retry: false,
  });
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <section
      className="mb-5 rounded-ogc border border-border bg-surface p-4"
      aria-label={t("Upcoming meetings")}
    >
      <h2 className="mb-2 text-sm font-semibold">📅 {t("Upcoming meetings")}</h2>
      <ul className="divide-y divide-border">
        {items.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
            <span className="w-full font-medium sm:w-56">
              {whenText(m.startsAt, m.endsAt, locale)}
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left font-semibold hover:underline"
              onClick={() => nav(`/chat?t=${m.threadId}`)}
            >
              {m.title}
            </button>
            <span className="text-xs text-muted">
              {m.threadTitle}
              {m.location ? ` · ${m.location}` : ""}
              {m.mine === "maybe"
                ? ` · ${t("Maybe")}`
                : m.mine === null
                  ? ` · ${t("Not answered")}`
                  : ""}
            </span>
            {m.joinUrl ? (
              <a
                href={m.joinUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-semibold text-brand hover:underline"
              >
                {t("Join online")}
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
