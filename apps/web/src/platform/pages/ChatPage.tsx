/*
 * CH-1 (owner 02/01/2027, design claude/OGC_Chat_thiet_ke.md): staff chat — the list of
 * conversations (one-to-one, groups, channels), a conversation with its messages and
 * announcements, a composer, new chat / new channel, the announcement builder, read confirmation.
 * The long poll (GET /v1/chat/pulse) keeps it current. Staff and teachers only.
 * CH-1b: photos and files (📎, paste or drop; sent in chunks to the school's Shared Drive, read by
 * a short signed link), the daily e-mail summary switch.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CHAT_FILES,
  CHAT_LIMITS,
  chatKindOf,
  type ChatAudience,
  type ChatBlock,
  type ChatFile,
  type ChatList,
  type ChatMessage,
  type ChatPerson,
  type ChatThreadSummary,
  type ChatThreadView,
} from "@ogc/contracts";
import { Button, Chip, EmptyState, ErrorState, Spinner, useNarrow } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { uploadAll, type Progress } from "./portfolioParts";
import { CHAT_UNREAD_EVENT } from "../chatEvents";

const TZ = "Asia/Ho_Chi_Minh";
const INPUT = "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm";
const hm = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });

const REASON: Record<string, string> = {
  not_allowed: "You may not do this.",
  not_found: "Not found — it may have been removed.",
  invalid: "Please check what you wrote.",
  unknown_person: "Someone chosen is not a member of staff.",
  no_readers: "Choose who reads this channel.",
  no_posters: "Choose at least one person who posts.",
  owner_stays: "The group's owner cannot leave it.",
  too_late: "Messages can be edited within 24 hours.",
  deleted: "This message was deleted.",
  not_staff: "Only staff and teachers use chat.",
  not_a_channel: "Only channels have these settings.",
  file_not_allowed:
    "This kind of file cannot be sent (photos, videos, audio, PDF and Office files).",
  no_storage: "Files are not set up for this school yet.",
  storage_unreachable: "Google Drive did not answer. Try again.",
};
const sizeOf = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;

/** https links in plain text become links; the rest stays text (never HTML) */
function Linked({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a
            key={i}
            href={p}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-brand underline"
          >
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

const initials = (name: string) =>
  name
    .replace(/\(.*?\)/g, "")
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "?";
const HUES = [
  "bg-brand",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-rose-500",
  "bg-violet-500",
  "bg-sky-500",
];
const hue = (s: string) => HUES[[...s].reduce((n, ch) => n + ch.charCodeAt(0), 0) % HUES.length]!;

function Avatar({ t }: { t: Pick<ChatThreadSummary, "kind" | "title"> }) {
  if (t.kind === "channel")
    return (
      <span
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-weak text-lg"
        aria-hidden="true"
      >
        📣
      </span>
    );
  return (
    <span
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold text-white ${t.kind === "group" ? "bg-slate-500" : hue(t.title)}`}
      aria-hidden="true"
    >
      {t.kind === "group" ? "👥" : initials(t.title)}
    </span>
  );
}

function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-0 sm:p-4">
      <button
        type="button"
        aria-label={t("Close")}
        className="absolute inset-0 bg-black/30"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        className={`relative flex max-h-full w-full flex-col overflow-hidden bg-surface shadow-xl sm:max-h-[90vh] sm:rounded-ogc ${wide ? "h-full sm:h-[90vh] sm:max-w-5xl" : "sm:max-w-lg"}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="rounded-full px-2 text-xl leading-none text-muted hover:bg-surface-2"
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

/** pick staff by name (search as you type) */
function PeoplePicker({
  value,
  onChange,
  max,
  label,
}: {
  value: ChatPerson[];
  onChange: (v: ChatPerson[]) => void;
  max?: number;
  label: string;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [q, setQ] = useState("");
  const found = useQuery({
    queryKey: ["chat", "people", q],
    queryFn: () => platformApi.chatPeople(s, q),
  });
  const chosen = new Set(value.map((p) => p.pid));
  return (
    <div className="space-y-2">
      <input
        className={INPUT}
        aria-label={t(label)}
        placeholder={t("Type a name…")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {value.length ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((p) => (
            <button
              key={p.pid}
              type="button"
              className="rounded-full bg-brand-weak px-3 py-1 text-xs font-medium"
              onClick={() => onChange(value.filter((x) => x.pid !== p.pid))}
              aria-label={`${t("Remove")} ${p.name}`}
            >
              {p.name} ×
            </button>
          ))}
        </div>
      ) : null}
      <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-ogc border border-border">
        {(found.data ?? [])
          .filter((p) => !chosen.has(p.pid))
          .map((p) => (
            <li key={p.pid}>
              <button
                type="button"
                disabled={!!max && value.length >= max}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2 disabled:opacity-50"
                onClick={() => onChange([...value, p])}
              >
                <span
                  className={`grid h-7 w-7 place-items-center rounded-full text-xs font-semibold text-white ${hue(p.name)}`}
                >
                  {initials(p.name)}
                </span>
                <span className="flex-1">{p.name}</span>
                <span className="text-xs text-muted">
                  {t(p.role === "teacher" ? "Teacher" : "Staff")}
                </span>
              </button>
            </li>
          ))}
        {found.data && found.data.length === 0 ? (
          <li className="px-3 py-2 text-sm text-muted">{t("Nobody found.")}</li>
        ) : null}
      </ul>
    </div>
  );
}

export function ChatPage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const narrow = useNarrow();
  const [params, setParams] = useSearchParams();
  const open = params.get("t");
  const setOpen = (id: string | null) => setParams(id ? { t: id } : {}, { replace: false });
  const list = useQuery({ queryKey: ["chat", "list"], queryFn: () => platformApi.chat(s) });

  // CH-1b: the menu's count follows the list
  const unread = list.data?.unread;
  useEffect(() => {
    if (unread !== undefined)
      window.dispatchEvent(new CustomEvent(CHAT_UNREAD_EVENT, { detail: unread }));
  }, [unread]);

  // the long poll: a change anywhere in the school's chat refetches what is shown
  const pulse = list.data?.pulse;
  useEffect(() => {
    if (pulse === undefined) return;
    let stop = false;
    let after = pulse;
    (async () => {
      while (!stop) {
        try {
          const r = await platformApi.chatPulse(s, after);
          if (stop) return;
          if (r.pulse !== after) {
            after = r.pulse;
            await qc.invalidateQueries({ queryKey: ["chat"] });
          }
        } catch {
          await new Promise((res) => setTimeout(res, 5000));
        }
      }
    })();
    return () => {
      stop = true;
    };
    // restart only when the pulse source changes (first load)
  }, [pulse === undefined]);

  if (list.isLoading) return <Spinner label="Loading" />;
  if (list.isError || !list.data)
    return <ErrorState message="Could not load." onRetry={() => list.refetch()} />;
  const v = list.data;
  const showList = !narrow || !open;
  const showThread = !narrow || !!open;
  return (
    <section className="space-y-3">
      <h1 className="text-2xl font-bold tracking-tight">{t("Chat")}</h1>
      <div className="grid h-[calc(100dvh-11rem)] min-h-[520px] grid-cols-1 gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        {showList ? <ThreadList v={v} open={open} onOpen={setOpen} /> : null}
        {showThread ? (
          open ? (
            <ThreadPane
              key={open}
              id={open}
              list={v}
              onBack={() => setOpen(null)}
              onGone={() => setOpen(null)}
            />
          ) : (
            <div className="hidden place-items-center rounded-ogc border border-border bg-surface lg:grid">
              <EmptyState title="Choose a conversation" hint="Or start a new chat." />
            </div>
          )
        ) : null}
      </div>
    </section>
  );
}

function ThreadList({
  v,
  open,
  onOpen,
}: {
  v: ChatList;
  open: string | null;
  onOpen: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"all" | "channels">("all");
  const [q, setQ] = useState("");
  const [making, setMaking] = useState<"chat" | "channel" | null>(null);
  const hits = useQuery({
    queryKey: ["chat", "search", q.trim()],
    queryFn: () => platformApi.chatSearch(s, q.trim()),
    enabled: q.trim().length >= 2,
  });
  const today = day(new Date().toISOString());
  const shown = v.threads.filter((x) => (tab === "all" ? true : x.kind === "channel"));
  const needsDefaults =
    v.canMakeChannel && !v.threads.some((x) => x.kind === "channel" && x.audience?.all);
  return (
    <div className="flex min-h-0 min-w-0 flex-col rounded-ogc border border-border bg-surface">
      <div className="space-y-3 border-b border-border p-3">
        <div className="flex flex-wrap items-center gap-2">
          {(["all", "channels"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={tab === k}
              onClick={() => setTab(k)}
              className={`rounded-full px-4 py-1.5 text-sm ${tab === k ? "bg-brand font-semibold text-white" : "bg-surface-2 text-muted"}`}
            >
              {t(k === "all" ? "Chats" : "Channels")}
              {k === "all" && v.unread ? ` · ${v.unread}` : ""}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            className={INPUT}
            aria-label={t("Search messages")}
            placeholder={t("Search messages")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Button className="shrink-0 px-4 py-2" onClick={() => setMaking("chat")}>
            {t("New chat")}
          </Button>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={v.digest}
            onChange={async (e) => {
              await platformApi.chatWrite(s, "/digest", { on: e.target.checked });
              await qc.invalidateQueries({ queryKey: ["chat"] });
            }}
          />
          ✉ {t("E-mail me a summary of unread messages (at most once a day)")}
        </label>
        {v.canMakeChannel ? (
          <div className="flex flex-wrap gap-3 text-xs">
            <button
              type="button"
              className="font-semibold text-brand hover:underline"
              onClick={() => setMaking("channel")}
            >
              + {t("New channel")}
            </button>
            {needsDefaults ? (
              <button
                type="button"
                className="font-semibold text-brand hover:underline"
                onClick={async () => {
                  await platformApi.chatWrite(s, "/defaults", {});
                  await qc.invalidateQueries({ queryKey: ["chat"] });
                }}
              >
                + {t("Create the default channels")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {q.trim().length >= 2 ? (
          <ul className="divide-y divide-border">
            {(hits.data ?? []).map((h) => (
              <li key={h.messageId}>
                <button
                  type="button"
                  onClick={() => onOpen(h.threadId)}
                  className="w-full px-4 py-3 text-left hover:bg-surface-2"
                >
                  <p className="text-sm font-semibold">{h.threadTitle}</p>
                  <p className="text-xs text-muted">
                    {h.authorName} · {new Date(h.at).toLocaleDateString(locale, { timeZone: TZ })}
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm">{h.snippet}</p>
                </button>
              </li>
            ))}
            {hits.data && hits.data.length === 0 ? (
              <li className="px-4 py-6 text-center text-sm text-muted">
                {t("No messages found.")}
              </li>
            ) : null}
          </ul>
        ) : shown.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">
            {t("No conversations yet. Start a new chat.")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  onClick={() => onOpen(x.id)}
                  aria-current={open === x.id ? "true" : undefined}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 ${open === x.id ? "bg-brand-weak" : ""}`}
                >
                  <Avatar t={x} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`truncate ${x.unread ? "font-bold" : "font-semibold"}`}>
                        {x.title}
                      </span>
                      {x.lastAt ? (
                        <span className="shrink-0 text-xs text-muted">
                          {day(x.lastAt) === today
                            ? hm(x.lastAt)
                            : new Date(x.lastAt).toLocaleDateString(locale, {
                                timeZone: TZ,
                                day: "2-digit",
                                month: "2-digit",
                              })}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm text-muted">
                        {x.last
                          ? `${x.last.announcement ? "📣 " : ""}${x.kind !== "direct" ? `${x.last.author}: ` : ""}${x.last.preview === "📎" ? `📎 ${t("Photo or file")}` : x.last.preview || t("Message deleted")}`
                          : x.kind === "channel"
                            ? t("{n} readers", { n: x.readers })
                            : t("No messages yet")}
                      </span>
                      {x.unread ? (
                        <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand px-1.5 text-xs font-semibold text-white">
                          {x.unread > 99 ? "99+" : x.unread}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {making === "chat" ? (
        <NewChat
          onClose={() => setMaking(null)}
          onOpened={(id) => {
            setMaking(null);
            onOpen(id);
          }}
        />
      ) : null}
      {making === "channel" ? (
        <ChannelForm
          v={v}
          onClose={() => setMaking(null)}
          onSaved={(id) => {
            setMaking(null);
            if (id) onOpen(id);
          }}
        />
      ) : null}
    </div>
  );
}

function NewChat({ onClose, onOpened }: { onClose: () => void; onOpened: (id: string) => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [who, setWho] = useState<ChatPerson[]>([]);
  const [title, setTitle] = useState("");
  const [err, setErr] = useState("");
  const group = who.length > 1;
  const go = async () => {
    setErr("");
    const r = await platformApi.chatWrite(
      s,
      "/threads",
      group
        ? { kind: "group", title: title.trim(), members: who.map((p) => p.pid) }
        : { kind: "direct", with: who[0]!.pid },
    );
    if (!r.ok) return setErr(t(REASON[r.reason] ?? "Could not save."));
    await qc.invalidateQueries({ queryKey: ["chat"] });
    onOpened(r.id!);
  };
  return (
    <Modal title={t("New chat")} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-muted">
          {t("Choose one person for a private chat, or several for a group.")}
        </p>
        <PeoplePicker value={who} onChange={setWho} max={49} label="People" />
        {group ? (
          <label className="flex flex-col gap-1">
            {t("Group name")}
            <input
              className={INPUT}
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        ) : null}
        {err ? (
          <p role="alert" className="text-danger">
            {err}
          </p>
        ) : null}
        <Button disabled={!who.length || (group && !title.trim())} onClick={go}>
          {t(group ? "Create the group" : "Start the chat")}
        </Button>
      </div>
    </Modal>
  );
}

/** a channel: name, who reads (audience and chosen people), who posts */
function ChannelForm({
  v,
  thread,
  onClose,
  onSaved,
}: {
  v: ChatList;
  thread?: ChatThreadView["thread"];
  onClose: () => void;
  onSaved: (id?: string) => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [title, setTitle] = useState(thread?.title ?? "");
  const [about, setAbout] = useState(thread?.about ?? "");
  const [aud, setAud] = useState<ChatAudience>(
    thread?.audience ?? { all: false, programmes: [], roles: [] },
  );
  const [members, setMembers] = useState<ChatPerson[]>(
    (thread?.members ?? [])
      .filter((m) => m.role === "member")
      .map((m) => ({ pid: m.pid, name: m.name, role: "staff" as const })),
  );
  const [posters, setPosters] = useState<ChatPerson[]>(
    (thread?.members ?? [])
      .filter((m) => m.role === "poster")
      .map((m) => ({ pid: m.pid, name: m.name, role: "staff" as const })),
  );
  const [policy, setPolicy] = useState<"all" | "posters">(thread?.postPolicy ?? "posters");
  const [err, setErr] = useState("");
  const toggle = (k: "programmes" | "roles", id: string) =>
    setAud({ ...aud, [k]: aud[k].includes(id) ? aud[k].filter((x) => x !== id) : [...aud[k], id] });
  const save = async () => {
    setErr("");
    const before = new Set(
      (thread?.members ?? []).filter((m) => m.role === "member").map((m) => m.pid),
    );
    const now = new Set(members.map((m) => m.pid));
    const r = thread
      ? await platformApi.chatWrite(s, `/threads/${thread.id}`, {
          title: title.trim(),
          about: about.trim() || null,
          audience: aud,
          add: [...now].filter((p) => !before.has(p)),
          remove: [...before].filter((p) => !now.has(p)),
          posters: posters.map((p) => p.pid),
          postPolicy: policy,
        })
      : await platformApi.chatWrite(s, "/threads", {
          kind: "channel",
          title: title.trim(),
          about: about.trim() || null,
          audience: aud,
          members: members.map((p) => p.pid),
          posters: posters.map((p) => p.pid),
          postPolicy: policy,
        });
    if (!r.ok) return setErr(t(REASON[r.reason] ?? "Could not save."));
    await qc.invalidateQueries({ queryKey: ["chat"] });
    onSaved(r.id);
  };
  return (
    <Modal title={t(thread ? "Channel settings" : "New channel")} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <label className="flex flex-col gap-1">
          {t("Channel name")}
          <input
            className={INPUT}
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("What is it for (optional)")}
          <input
            className={INPUT}
            maxLength={300}
            value={about}
            onChange={(e) => setAbout(e.target.value)}
          />
        </label>
        <fieldset className="space-y-2">
          <legend className="font-medium">{t("Who reads it")}</legend>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={aud.all}
              onChange={(e) => setAud({ ...aud, all: e.target.checked })}
            />
            {t("Everyone on the staff")}
          </label>
          {!aud.all && v.programmes.length ? (
            <div>
              <p className="mb-1 text-xs text-muted">{t("Teachers of a programme this year")}</p>
              <div className="flex flex-wrap gap-2">
                {v.programmes.map((p) => (
                  <label
                    key={p.id}
                    className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1"
                  >
                    <input
                      type="checkbox"
                      checked={aud.programmes.includes(p.id)}
                      onChange={() => toggle("programmes", p.id)}
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          {!aud.all ? (
            <div>
              <p className="mb-1 text-xs text-muted">{t("Staff with a department role")}</p>
              <div className="flex flex-wrap gap-2">
                {v.roles.map((r) => (
                  <label
                    key={r.key}
                    className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1"
                  >
                    <input
                      type="checkbox"
                      checked={aud.roles.includes(r.key)}
                      onChange={() => toggle("roles", r.key)}
                    />
                    {t(r.label)}
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          {!aud.all ? (
            <div>
              <p className="mb-1 text-xs text-muted">{t("And these people")}</p>
              <PeoplePicker value={members} onChange={setMembers} label="Readers" />
            </div>
          ) : null}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="font-medium">{t("Who posts")}</legend>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="policy"
              checked={policy === "posters"}
              onChange={() => setPolicy("posters")}
            />
            {t("Only the people chosen (announcements)")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="policy"
              checked={policy === "all"}
              onChange={() => setPolicy("all")}
            />
            {t("Everyone who reads it")}
          </label>
          <PeoplePicker value={posters} onChange={setPosters} max={10} label="Posters" />
        </fieldset>
        {err ? (
          <p role="alert" className="text-danger">
            {err}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!title.trim()} onClick={save}>
            {t(thread ? "Save" : "Create the channel")}
          </Button>
          {thread ? (
            <Button
              variant="ghost"
              onClick={async () => {
                await platformApi.chatWrite(s, `/threads/${thread.id}`, {
                  archive: !thread.archived,
                });
                await qc.invalidateQueries({ queryKey: ["chat"] });
                onSaved();
              }}
            >
              {t(thread.archived ? "Reopen the channel" : "Archive the channel")}
            </Button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function GroupSettings({ th, onClose }: { th: ChatThreadView["thread"]; onClose: () => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [title, setTitle] = useState(th.title);
  const [add, setAdd] = useState<ChatPerson[]>([]);
  const [err, setErr] = useState("");
  const act = async (body: object) => {
    setErr("");
    const r = await platformApi.chatWrite(s, `/threads/${th.id}`, body);
    if (!r.ok) setErr(t(REASON[r.reason] ?? "Could not save."));
    await qc.invalidateQueries({ queryKey: ["chat"] });
    return r.ok;
  };
  return (
    <Modal title={t("Group settings")} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <label className="flex flex-col gap-1">
          {t("Group name")}
          <div className="flex gap-2">
            <input
              className={INPUT}
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Button
              className="shrink-0 px-4"
              disabled={!title.trim() || title === th.title}
              onClick={() => act({ title: title.trim() })}
            >
              {t("Save")}
            </Button>
          </div>
        </label>
        <div>
          <p className="mb-1 font-medium">{t("Members ({n})", { n: th.members.length })}</p>
          <ul className="divide-y divide-border rounded-ogc border border-border">
            {th.members.map((m) => (
              <li key={m.pid} className="flex items-center justify-between px-3 py-2">
                <span>
                  {m.name}
                  {m.role === "owner" ? (
                    <span className="ml-2 text-xs text-muted">{t("owner")}</span>
                  ) : null}
                </span>
                {m.role !== "owner" ? (
                  <button
                    type="button"
                    className="text-xs text-danger hover:underline"
                    onClick={() => act({ remove: [m.pid] })}
                  >
                    {t("Remove")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-2">
          <p className="font-medium">{t("Add people")}</p>
          <PeoplePicker value={add} onChange={setAdd} label="People" />
          <Button
            disabled={!add.length}
            onClick={async () => {
              if (await act({ add: add.map((p) => p.pid) })) setAdd([]);
            }}
          >
            {t("Add {n} people", { n: add.length })}
          </Button>
        </div>
        {err ? (
          <p role="alert" className="text-danger">
            {err}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

// ── a conversation ──────────────────────────────────────────────────────────────────────────
function ThreadPane({
  id,
  list,
  onBack,
  onGone,
}: {
  id: string;
  list: ChatList;
  onBack: () => void;
  onGone: () => void;
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const narrow = useNarrow();
  const q = useQuery({
    queryKey: ["chat", "thread", id],
    queryFn: () => platformApi.chatThread(s, id),
  });
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [moreOlder, setMoreOlder] = useState<boolean | null>(null);
  const [settings, setSettings] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const [confirms, setConfirms] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const v = q.data;
  const lastSeq = v?.messages.at(-1)?.seq ?? 0;
  // mark read, and keep the newest in view
  useEffect(() => {
    if (!v) return;
    end.current?.scrollIntoView?.({ block: "end" });
    if (lastSeq > v.thread.lastReadSeq)
      void platformApi
        .chatRead(s, id, lastSeq)
        .then(() => qc.invalidateQueries({ queryKey: ["chat", "list"] }))
        .catch(() => {});
  }, [id, lastSeq, v, s, qc]);
  if (q.isLoading)
    return (
      <div className="rounded-ogc border border-border bg-surface">
        <Spinner label="Loading" />
      </div>
    );
  if (q.isError || !v)
    return (
      <div className="rounded-ogc border border-border bg-surface p-6 text-sm">
        <p>{t("This conversation is not available.")}</p>
        <Button variant="ghost" className="mt-3" onClick={onGone}>
          {t("Back")}
        </Button>
      </div>
    );
  const th = v.thread;
  const msgs = [...older, ...v.messages];
  const hasMore = moreOlder ?? v.hasMore;
  const posters = th.members
    .filter((m) => m.role === "poster" || m.role === "owner")
    .map((m) => m.name);
  const sub =
    th.kind === "channel"
      ? `${t("{n} readers", { n: th.readers })}${th.postPolicy === "posters" && posters.length ? ` · ${t("posting")}: ${posters.join(", ")}` : ""}`
      : th.kind === "group"
        ? th.members.map((m) => m.name).join(", ")
        : t("Private chat");
  let lastDay = "";
  return (
    <div className="flex min-h-0 min-w-0 flex-col rounded-ogc border border-border bg-surface">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        {narrow ? (
          <button
            type="button"
            aria-label={t("Back")}
            onClick={onBack}
            className="rounded-full px-2 text-xl text-muted"
          >
            ‹
          </button>
        ) : null}
        <Avatar t={th} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">
            {th.title}
            {th.archived ? (
              <span className="ml-2 text-xs font-normal text-muted">({t("archived")})</span>
            ) : null}
          </p>
          <p className="truncate text-xs text-muted">{sub}</p>
        </div>
        {th.kind === "channel" && th.canPost ? (
          <Button
            className="shrink-0 px-4 py-1.5"
            aria-label={t("New announcement")}
            onClick={() => setAnnouncing(true)}
          >
            ✨{narrow ? "" : ` ${t("New announcement")}`}
          </Button>
        ) : null}
        {th.canManage ? (
          <button
            type="button"
            className="shrink-0 rounded-full px-3 py-1.5 text-sm text-muted hover:bg-surface-2"
            onClick={() => setSettings(true)}
          >
            ⚙ <span className="sr-only">{t("Settings")}</span>
          </button>
        ) : th.kind === "group" ? (
          <button
            type="button"
            className="shrink-0 text-xs text-muted hover:underline"
            onClick={async () => {
              const r = await platformApi.chatWrite(s, `/threads/${id}/leave`, {});
              await qc.invalidateQueries({ queryKey: ["chat"] });
              if (r.ok) onGone();
            }}
          >
            {t("Leave")}
          </button>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-surface-2/40 px-3 py-4 sm:px-5">
        {hasMore ? (
          <div className="text-center">
            <button
              type="button"
              className="text-xs font-semibold text-brand hover:underline"
              onClick={async () => {
                const r = await platformApi.chatThread(s, id, msgs[0]?.seq);
                setOlder([...r.messages, ...older]);
                setMoreOlder(r.hasMore);
              }}
            >
              {t("Older messages")}
            </button>
          </div>
        ) : null}
        {msgs.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">{t("No messages yet")}</p>
        ) : null}
        {msgs.map((m) => {
          const d = day(m.at);
          const sep = d !== lastDay;
          lastDay = d;
          return (
            <div key={m.id}>
              {sep ? (
                <p className="my-3 text-center text-xs text-muted">
                  {new Date(m.at).toLocaleDateString(locale, {
                    timeZone: TZ,
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                  })}
                </p>
              ) : null}
              <Message m={m} th={th} onConfirms={() => setConfirms(m.id)} />
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {th.canPost ? (
        <Composer id={id} files={list.files} />
      ) : (
        <p className="border-t border-border px-4 py-3 text-center text-xs text-muted">
          {t(
            th.archived
              ? "This channel is archived."
              : "Only the chosen people post in this channel.",
          )}
        </p>
      )}
      {settings ? (
        th.kind === "channel" ? (
          <ChannelForm
            v={list}
            thread={th}
            onClose={() => setSettings(false)}
            onSaved={() => setSettings(false)}
          />
        ) : (
          <GroupSettings th={th} onClose={() => setSettings(false)} />
        )
      ) : null}
      {announcing ? (
        <AnnouncementBuilder
          id={id}
          title={th.title}
          readers={th.readers}
          onClose={() => setAnnouncing(false)}
        />
      ) : null}
      {confirms ? <ConfirmList id={confirms} onClose={() => setConfirms(null)} /> : null}
    </div>
  );
}

function Blocks({ blocks }: { blocks: ChatBlock[] }) {
  const { t } = useI18n();
  const TONE = {
    info: "border-sky-300 bg-sky-50",
    important: "border-amber-300 bg-amber-weak",
    date: "border-violet-300 bg-violet-50",
  } as const;
  return (
    <div className="space-y-3">
      {blocks.map((b, i) =>
        b.type === "heading" ? (
          <h3 key={i} className="text-lg font-bold">
            {b.text}
          </h3>
        ) : b.type === "text" ? (
          <p key={i} className="whitespace-pre-wrap">
            <Linked text={b.text} />
          </p>
        ) : b.type === "callout" ? (
          <div key={i} className={`rounded-ogc border-l-4 p-3 ${TONE[b.tone]}`}>
            {b.title ? <p className="font-semibold">{b.title}</p> : null}
            <p className="whitespace-pre-wrap">
              <Linked text={b.text} />
            </p>
          </div>
        ) : b.type === "button" ? (
          <a
            key={i}
            href={b.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white"
          >
            {b.label}
          </a>
        ) : (
          <hr key={i} className="border-border" aria-label={t("Divider")} />
        ),
      )}
    </div>
  );
}

function Message({
  m,
  th,
  onConfirms,
}: {
  m: ChatMessage;
  th: ChatThreadView["thread"];
  onConfirms: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.body);
  const [err, setErr] = useState("");
  const act = async (path: string, body: object) => {
    setErr("");
    const r = await platformApi.chatWrite(s, path, body);
    if (!r.ok) setErr(t(REASON[r.reason] ?? "Could not save."));
    await qc.invalidateQueries({ queryKey: ["chat"] });
    return r.ok;
  };
  const canEdit =
    m.mine && m.kind === "text" && !m.deleted && Date.now() - Date.parse(m.at) < 24 * 3_600_000;
  const canDelete = !m.deleted && (m.mine || th.canManage);
  const tools =
    canEdit || canDelete ? (
      <span className="invisible flex gap-2 text-xs group-hover:visible group-focus-within:visible">
        {canEdit ? (
          <button
            type="button"
            className="text-muted hover:underline"
            onClick={() => setEditing(true)}
          >
            {t("Edit")}
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className="text-danger hover:underline"
            onClick={() => act(`/messages/${m.id}`, { action: "delete" })}
          >
            {t("Delete")}
          </button>
        ) : null}
      </span>
    ) : null;
  if (m.kind === "announcement" && !m.deleted)
    return (
      <div className="group mx-auto max-w-2xl space-y-3 rounded-ogc border border-border bg-surface p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <span>
            📣 {m.authorName} · {hm(m.at)}
          </span>
          {tools}
        </div>
        <Blocks blocks={m.blocks ?? []} />
        {m.confirm ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-sm">
            {m.mine ? null : m.confirmed ? (
              <Chip tone="success" icon="check">
                {t("You confirmed you read this")}
              </Chip>
            ) : (
              <Button className="px-4 py-1.5" onClick={() => act(`/messages/${m.id}/confirm`, {})}>
                {t("I have read this")}
              </Button>
            )}
            {m.confirmedCount !== null ? (
              <button
                type="button"
                className="text-xs font-semibold text-brand hover:underline"
                onClick={onConfirms}
              >
                {t("{a} of {b} confirmed", { a: m.confirmedCount, b: Math.max(0, th.readers - 1) })}
              </button>
            ) : null}
          </div>
        ) : null}
        {err ? <p className="text-xs text-danger">{err}</p> : null}
      </div>
    );
  return (
    <div className={`group flex ${m.mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] space-y-1 sm:max-w-[70%]`}>
        {!m.mine && th.kind !== "direct" ? (
          <p className="px-1 text-xs font-semibold text-muted">{m.authorName}</p>
        ) : null}
        {editing ? (
          <div className="space-y-2">
            <textarea
              className={`${INPUT} min-h-20`}
              maxLength={4000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="flex gap-2">
              <Button
                className="px-4 py-1"
                disabled={!text.trim()}
                onClick={async () => {
                  if (await act(`/messages/${m.id}`, { action: "edit", body: text }))
                    setEditing(false);
                }}
              >
                {t("Save")}
              </Button>
              <button
                type="button"
                className="text-xs text-muted"
                onClick={() => setEditing(false)}
              >
                {t("Cancel")}
              </button>
            </div>
          </div>
        ) : (
          <div
            hidden={!m.deleted && !m.body}
            className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm ${
              m.deleted
                ? "border border-dashed border-border italic text-muted"
                : m.mine
                  ? "bg-brand text-white [&_a]:text-white"
                  : "bg-surface shadow-sm"
            }`}
          >
            {m.deleted ? t("Message deleted") : <Linked text={m.body} />}
          </div>
        )}
        {!editing && !m.deleted && m.files.length ? <Files files={m.files} mine={m.mine} /> : null}
        <p
          className={`flex items-center gap-2 px-1 text-[11px] text-muted ${m.mine ? "justify-end" : ""}`}
        >
          {hm(m.at)}
          {m.editedAt && !m.deleted ? ` · ${t("edited")}` : ""}
          {tools}
        </p>
        {err ? <p className="text-xs text-danger">{err}</p> : null}
      </div>
    </div>
  );
}

function Files({ files, mine }: { files: ChatFile[]; mine: boolean }) {
  const photos = files.filter((f) => f.kind === "photo");
  const others = files.filter((f) => f.kind !== "photo");
  return (
    <div className={`space-y-1.5 ${mine ? "flex flex-col items-end" : ""}`}>
      {photos.length ? (
        <div className={`grid gap-1.5 ${photos.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
          {photos.map((f) => (
            <Photo key={f.id} f={f} />
          ))}
        </div>
      ) : null}
      {others.map((f) => (
        <FileChip key={f.id} f={f} />
      ))}
    </div>
  );
}
function useFileLink(f: ChatFile) {
  const s = useSignedIn();
  return useQuery({
    queryKey: ["chatfile", f.id],
    queryFn: () => platformApi.chatFileLink(s, f.id),
    enabled: f.state === "ready",
    staleTime: 20 * 60_000,
  });
}
function Uploading({ f }: { f: ChatFile }) {
  const { t } = useI18n();
  return (
    <span className="text-xs text-muted">
      {t("Uploading…")} {Math.floor((f.received / f.size) * 100)}%
    </span>
  );
}
function Photo({ f }: { f: ChatFile }) {
  const link = useFileLink(f);
  const [full, setFull] = useState(false);
  if (f.state !== "ready" || !link.data)
    return (
      <div className="grid h-40 w-48 place-items-center rounded-2xl bg-surface-2">
        {f.state !== "ready" ? <Uploading f={f} /> : <Spinner label="Loading" />}
      </div>
    );
  const thumb = link.data.replace("/v1/public/portfolio/chat/", "/v1/public/portfolio/chatthumb/");
  return (
    <a href={link.data} target="_blank" rel="noreferrer" title={f.name}>
      <img
        src={full ? link.data : thumb}
        alt={f.name}
        loading="lazy"
        onError={() => setFull(true)}
        className="max-h-64 w-full max-w-xs rounded-2xl border border-border object-cover"
      />
    </a>
  );
}
function FileChip({ f }: { f: ChatFile }) {
  const link = useFileLink(f);
  const icon = f.kind === "video" ? "🎬" : f.kind === "audio" ? "🎧" : "📄";
  const inner = (
    <>
      <span aria-hidden="true" className="text-lg">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-semibold">{f.name}</span>
        <span className="block text-xs text-muted">
          {f.state === "ready" ? sizeOf(f.size) : <Uploading f={f} />}
        </span>
      </span>
    </>
  );
  const cls =
    "flex max-w-xs items-center gap-2 rounded-2xl border border-border bg-surface px-3 py-2 text-left text-sm shadow-sm";
  return f.state === "ready" && link.data ? (
    <a href={link.data} target="_blank" rel="noreferrer" className={`${cls} hover:bg-surface-2`}>
      {inner}
    </a>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

function Composer({ id, files: canAttach }: { id: string; files: boolean }) {
  const { t } = useI18n();
  const narrow = useNarrow();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<File[]>([]);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const add = (list: File[]) => {
    setErr("");
    const ok: File[] = [];
    for (const f of list) {
      const kind = chatKindOf(f.type || "application/octet-stream");
      if (!kind) {
        setErr(`${f.name}: ${t(REASON.file_not_allowed!)}`);
        continue;
      }
      if (f.size > CHAT_FILES[kind].maxBytes) {
        setErr(
          t("{name} is too big (up to {mb} MB).", {
            name: f.name,
            mb: CHAT_FILES[kind].maxBytes / 1024 / 1024,
          }),
        );
        continue;
      }
      ok.push(f);
    }
    setPicked((p) => [...p, ...ok].slice(0, CHAT_LIMITS.files));
  };
  const send = async () => {
    const body = text.trim();
    if ((!body && !picked.length) || busy) return;
    setBusy(true);
    setErr("");
    try {
      const files = picked;
      const r = await platformApi.chatWrite(s, `/threads/${id}/messages`, {
        ...(body ? { body } : {}),
        ...(files.length
          ? { files: files.map((f) => ({ name: f.name, mime: f.type, size: f.size })) }
          : {}),
      });
      if (!r.ok) {
        setErr(t(REASON[r.reason] ?? "Could not send."));
        return;
      }
      setText("");
      setPicked([]);
      await qc.invalidateQueries({ queryKey: ["chat"] });
      if (r.uploads?.length) {
        const done = await uploadAll(
          s,
          r.uploads,
          files,
          r.chunk!,
          setProgress,
          t("Stopped — try again"),
          platformApi.chatChunk,
        );
        if (done) setProgress([]);
        await qc.invalidateQueries({ queryKey: ["chat"] });
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="border-t border-border p-3"
      onDragOver={(e) => {
        if (canAttach && e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!canAttach || !e.dataTransfer.files.length) return;
        e.preventDefault();
        add([...e.dataTransfer.files]);
      }}
    >
      {err ? (
        <p role="alert" className="mb-2 text-xs text-danger">
          {err}
        </p>
      ) : null}
      {progress.length ? (
        <ul className="mb-2 space-y-1 text-xs">
          {progress.map((p, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span className="truncate">{p.name}</span>
              <span className={p.error ? "text-danger" : "text-muted"}>
                {p.error ?? `${Math.floor((p.sent / p.size) * 100)}%`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {picked.length ? (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label={t("Files to send")}>
          {picked.map((f, i) => (
            <li
              key={`${f.name}-${i}`}
              className="flex max-w-[14rem] items-center gap-1 rounded-full bg-surface-2 py-1 pl-3 pr-1 text-xs"
            >
              <span className="truncate">{f.name}</span>
              <span className="shrink-0 text-muted">· {sizeOf(f.size)}</span>
              <button
                type="button"
                aria-label={t("Remove {name}", { name: f.name })}
                className="rounded-full px-1.5 text-muted hover:bg-surface hover:text-danger"
                onClick={() => setPicked(picked.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-end gap-2">
        {canAttach ? (
          <>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              data-testid="chat-files"
              onChange={(e) => {
                add([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              title={t("Attach photos or files")}
              aria-label={t("Attach photos or files")}
              disabled={picked.length >= CHAT_LIMITS.files}
              onClick={() => input.current?.click()}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border text-lg text-muted hover:bg-surface-2 disabled:opacity-40"
            >
              📎
            </button>
          </>
        ) : null}
        <textarea
          className={`${INPUT} max-h-40 min-h-[2.75rem] resize-none`}
          rows={1}
          maxLength={4000}
          aria-label={t("Message")}
          placeholder={t(
            narrow
              ? "Write a message…"
              : "Write a message… (Enter to send, Shift+Enter for a new line)",
          )}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const fs = [...e.clipboardData.files];
            if (canAttach && fs.length) {
              e.preventDefault();
              add(fs);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <Button
          className="shrink-0 px-5"
          disabled={(!text.trim() && !picked.length) || busy}
          onClick={send}
        >
          {t("Send")}
        </Button>
      </div>
    </div>
  );
}

function ConfirmList({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["chat", "confirms", id],
    queryFn: () => platformApi.chatConfirms(s, id),
  });
  return (
    <Modal title={t("Read confirmations")} onClose={onClose}>
      {q.isLoading ? (
        <Spinner label="Loading" />
      ) : q.data ? (
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <p className="mb-2 font-semibold">
              {t("Confirmed ({n})", { n: q.data.confirmed.length })}
            </p>
            <ul className="space-y-1">
              {q.data.confirmed.map((c) => (
                <li key={c.name + c.at} className="flex justify-between gap-2">
                  <span>{c.name}</span>
                  <span className="text-xs text-muted">
                    {new Date(c.at).toLocaleString(locale, {
                      timeZone: TZ,
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-2 font-semibold">{t("Not yet ({n})", { n: q.data.pending.length })}</p>
            <ul className="space-y-1 text-muted">
              {q.data.pending.map((p, i) => (
                <li key={p.name + i}>{p.name}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted">{t("Not available.")}</p>
      )}
    </Modal>
  );
}

// ── the announcement builder ────────────────────────────────────────────────────────────────
type Draft = ChatBlock & { key: string };
let keySeq = 0;
const k = () => `b${++keySeq}`;
const PALETTE: { type: ChatBlock["type"]; label: string; icon: string }[] = [
  { type: "heading", label: "Heading", icon: "🔤" },
  { type: "text", label: "Text", icon: "¶" },
  { type: "callout", label: "Highlight box", icon: "💡" },
  { type: "button", label: "Button", icon: "🔘" },
  { type: "divider", label: "Divider", icon: "➖" },
];
const blank = (type: ChatBlock["type"]): Draft =>
  type === "heading"
    ? { key: k(), type, text: "" }
    : type === "text"
      ? { key: k(), type, text: "" }
      : type === "callout"
        ? { key: k(), type, tone: "info", title: "", text: "" }
        : type === "button"
          ? { key: k(), type, label: "", url: "https://" }
          : { key: k(), type: "divider" };
/** templates written by OGC */
/** the template line that asks readers to confirm; removed when confirmation is turned off */
const CONFIRM_LINE = "Vui lòng xác nhận đã đọc.";
const TEMPLATES: { name: string; blocks: () => Draft[] }[] = [
  {
    name: "General notice",
    blocks: () => [
      { key: k(), type: "heading", text: "Thông báo" },
      { key: k(), type: "text", text: "Kính gửi quý thầy cô,\n\n[Nội dung thông báo]" },
      { key: k(), type: "callout", tone: "important", title: "Lưu ý", text: "[Điều cần nhớ]" },
    ],
  },
  {
    name: "Task with a deadline",
    blocks: () => [
      { key: k(), type: "heading", text: "[Việc cần làm]" },
      { key: k(), type: "text", text: "[Mô tả ngắn: làm gì, cho ai]" },
      {
        key: k(),
        type: "callout",
        tone: "date",
        title: "Hạn hoàn thành",
        text: "[Thứ …, ngày …/…, … giờ]",
      },
      { key: k(), type: "button", label: "Mở biểu mẫu", url: "https://" },
    ],
  },
  {
    name: "Meeting or event",
    blocks: () => [
      { key: k(), type: "heading", text: "[Tên cuộc họp / sự kiện]" },
      {
        key: k(),
        type: "callout",
        tone: "date",
        title: "[Thứ …, ngày …/…]",
        text: "[Giờ] · [Địa điểm]",
      },
      { key: k(), type: "text", text: "Nội dung:\n- [Mục 1]\n- [Mục 2]" },
      { key: k(), type: "divider" },
      { key: k(), type: "text", text: CONFIRM_LINE },
    ],
  },
];
const strip = (d: Draft[]): ChatBlock[] => d.map(({ key: _k, ...b }) => b as ChatBlock);
/** template text still in square brackets, e.g. "[Giờ]" */
const PLACEHOLDER = /\[[^\]\n]{1,80}\]/;
const hasPlaceholder = (b: Draft) =>
  ["text" in b ? b.text : "", "title" in b ? b.title : "", "label" in b ? b.label : ""].some((x) =>
    PLACEHOLDER.test(x),
  );
const filled = (b: Draft) =>
  b.type === "heading" || b.type === "text"
    ? !!b.text.trim()
    : b.type === "callout"
      ? !!b.text.trim()
      : b.type === "button"
        ? !!b.label.trim() && /^https:\/\/[^\s]+\.[^\s]+/.test(b.url)
        : true;
const blockOk = (b: Draft) => filled(b) && !hasPlaceholder(b);

function AnnouncementBuilder({
  id,
  title,
  readers,
  onClose,
}: {
  id: string;
  title: string;
  readers: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [blocks, setBlocks] = useState<Draft[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = blocks.length > 0 && blocks.every(blockOk);
  const set = (i: number, b: Draft) => setBlocks(blocks.map((x, j) => (j === i ? b : x)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const n = [...blocks];
    [n[i], n[j]] = [n[j]!, n[i]!];
    setBlocks(n);
  };
  const post = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await platformApi.chatWrite(s, `/threads/${id}/messages`, {
        announcement: { blocks: strip(blocks), confirm },
      });
      if (!r.ok) return setErr(t(REASON[r.reason] ?? "Could not send."));
      await qc.invalidateQueries({ queryKey: ["chat"] });
      onClose();
    } catch {
      setErr(t(REASON.invalid!));
    } finally {
      setBusy(false);
    }
  };
  const palette = useMemo(() => PALETTE, []);
  return (
    <Modal
      wide
      onClose={onClose}
      title={
        <span>
          ✨ {t("New announcement")}
          <span className="ml-2 text-sm font-normal text-muted">
            📣 {title} · {t("{n} readers", { n: readers })}
          </span>
        </span>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
        <aside className="space-y-4">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
              {t("Blocks")}
            </p>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              {palette.map((p) => (
                <button
                  key={p.type}
                  type="button"
                  onClick={() => setBlocks([...blocks, blank(p.type)])}
                  className="flex items-center gap-2 rounded-ogc border border-border bg-surface px-3 py-2 text-left text-sm hover:bg-surface-2"
                >
                  <span aria-hidden="true">{p.icon}</span>
                  {t(p.label)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
              {t("Templates")}
            </p>
            <div className="grid gap-2">
              {TEMPLATES.map((tp) => (
                <button
                  key={tp.name}
                  type="button"
                  onClick={() => {
                    setBlocks(tp.blocks());
                    setConfirm(true);
                  }}
                  className="rounded-ogc border border-dashed border-border px-3 py-2 text-left text-sm hover:bg-surface-2"
                >
                  {t(tp.name)}
                </button>
              ))}
            </div>
          </div>
        </aside>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-end gap-3 text-sm">
            <label className="mr-auto flex items-center gap-2">
              <input
                type="checkbox"
                checked={confirm}
                onChange={(e) => {
                  setConfirm(e.target.checked);
                  if (!e.target.checked)
                    setBlocks(
                      blocks.filter((b) => !(b.type === "text" && b.text.trim() === CONFIRM_LINE)),
                    );
                }}
              />
              {t("Require read confirmation")}
            </label>
            <Button
              variant="ghost"
              className="px-4 py-1.5"
              disabled={!blocks.length}
              onClick={() => setPreview(!preview)}
            >
              {t(preview ? "Edit" : "Preview")}
            </Button>
            <Button className="px-5 py-1.5" disabled={!ok || busy} onClick={post}>
              {t("Post")}
            </Button>
          </div>
          {err ? (
            <p role="alert" className="text-sm text-danger">
              {err}
            </p>
          ) : null}
          {blocks.length && !ok ? (
            <p className="text-xs text-amber-ink">
              {t(
                blocks.some(hasPlaceholder)
                  ? "Replace the template text in [square brackets] in the blocks marked in orange."
                  : "Fill in or remove the blocks marked in orange (a button needs a https link).",
              )}
            </p>
          ) : null}
          {preview ? (
            <div className="mx-auto max-w-2xl rounded-ogc border border-border bg-surface p-4 shadow-sm">
              <Blocks blocks={strip(blocks)} />
              {confirm ? (
                <div className="mt-3 border-t border-border pt-3">
                  <Button className="px-4 py-1.5" disabled>
                    {t("I have read this")}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : blocks.length === 0 ? (
            <div className="grid min-h-40 place-items-center rounded-ogc border-2 border-dashed border-border p-6 text-center text-sm text-muted">
              {t("Start from a template, or add blocks.")}
            </div>
          ) : (
            <ol className="space-y-3">
              {blocks.map((b, i) => (
                <li
                  key={b.key}
                  className={`rounded-ogc border bg-surface p-3 ${blockOk(b) ? "border-border" : "border-amber-400"}`}
                >
                  <div className="mb-2 flex items-center gap-2 text-xs text-muted">
                    <span className="font-semibold">
                      {t(PALETTE.find((p) => p.type === b.type)!.label)}
                    </span>
                    <span className="ml-auto flex gap-1">
                      <button
                        type="button"
                        aria-label={t("Move up")}
                        className="rounded px-1.5 hover:bg-surface-2"
                        onClick={() => move(i, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={t("Move down")}
                        className="rounded px-1.5 hover:bg-surface-2"
                        onClick={() => move(i, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label={t("Remove")}
                        className="rounded px-1.5 text-danger hover:bg-surface-2"
                        onClick={() => setBlocks(blocks.filter((_, j) => j !== i))}
                      >
                        ×
                      </button>
                    </span>
                  </div>
                  <BlockEditor b={b} onChange={(x) => set(i, x)} />
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </Modal>
  );
}

function BlockEditor({ b, onChange }: { b: Draft; onChange: (b: Draft) => void }) {
  const { t } = useI18n();
  if (b.type === "heading")
    return (
      <input
        className={`${INPUT} text-base font-semibold`}
        aria-label={t("Heading")}
        maxLength={200}
        value={b.text}
        onChange={(e) => onChange({ ...b, text: e.target.value })}
      />
    );
  if (b.type === "text")
    return (
      <textarea
        className={`${INPUT} min-h-24`}
        aria-label={t("Text")}
        maxLength={4000}
        value={b.text}
        onChange={(e) => onChange({ ...b, text: e.target.value })}
      />
    );
  if (b.type === "callout")
    return (
      <div className="space-y-2">
        <div className="flex gap-2">
          {(["info", "important", "date"] as const).map((tone) => (
            <button
              key={tone}
              type="button"
              aria-pressed={b.tone === tone}
              onClick={() => onChange({ ...b, tone })}
              className={`rounded-full px-3 py-1 text-xs ${b.tone === tone ? "bg-brand text-white" : "bg-surface-2 text-muted"}`}
            >
              {t(
                tone === "info"
                  ? "Information"
                  : tone === "important"
                    ? "Important"
                    : "Date and time",
              )}
            </button>
          ))}
        </div>
        <input
          className={INPUT}
          aria-label={t("Box title")}
          placeholder={t("Box title (optional)")}
          maxLength={200}
          value={b.title}
          onChange={(e) => onChange({ ...b, title: e.target.value })}
        />
        <textarea
          className={`${INPUT} min-h-16`}
          aria-label={t("Box text")}
          maxLength={2000}
          value={b.text}
          onChange={(e) => onChange({ ...b, text: e.target.value })}
        />
      </div>
    );
  if (b.type === "button")
    return (
      <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
        <input
          className={INPUT}
          aria-label={t("Button text")}
          placeholder={t("Button text")}
          maxLength={60}
          value={b.label}
          onChange={(e) => onChange({ ...b, label: e.target.value })}
        />
        <input
          className={INPUT}
          aria-label={t("Link (https)")}
          placeholder="https://…"
          maxLength={500}
          value={b.url}
          onChange={(e) => onChange({ ...b, url: e.target.value })}
        />
      </div>
    );
  return <hr className="border-border" />;
}
