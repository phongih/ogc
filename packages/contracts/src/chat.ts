/*
 * CH-1 (owner 02/01/2027, design claude/OGC_Chat_thiet_ke.md): staff chat — one-to-one, groups and
 * channels, plain messages and block announcements with "I have read this". Staff and teachers
 * only; learners and parents have no chat.
 */
import { PORTFOLIO_FILES, portfolioKindOf } from "./portfolio.js";

export type ChatKind = "direct" | "group" | "channel";

/** who reads a channel (kept in sync): the whole school, programmes' teachers, department roles */
export interface ChatAudience {
  all: boolean;
  programmes: string[];
  roles: string[];
}

/** an announcement's blocks: checked by the server, kept as JSON, never HTML */
export type ChatBlock =
  | { type: "heading"; text: string }
  | { type: "text"; text: string }
  | { type: "callout"; tone: "info" | "important" | "date"; title: string; text: string }
  | { type: "button"; label: string; url: string }
  | { type: "divider" };

export const CHAT_LIMITS = {
  body: 4000,
  blocks: 40,
  groupMembers: 50,
  posters: 10,
  editHours: 24,
  /** CH-1b: files on one message */
  files: 10,
} as const;

/** CH-1b: what may be attached, and how big (the Portfolio's list: photos, videos, audio, files) */
export const CHAT_FILES = PORTFOLIO_FILES;
export const chatKindOf = portfolioKindOf;
/** bytes per upload chunk (a multiple of 256 KiB, Drive's rule) */
export const CHAT_CHUNK = 4 * 1024 * 1024;

export interface ChatFile {
  id: string;
  kind: "photo" | "video" | "audio" | "file";
  name: string;
  mime: string;
  size: number;
  state: "uploading" | "ready";
  received: number;
}

/** the answer to a post: the message, and the files the browser now sends in chunks */
export interface ChatPosted {
  ok: true;
  id: string;
  seq: number;
  uploads: { id: string; name: string; size: number }[];
  chunk: number;
}

export interface ChatThreadSummary {
  id: string;
  kind: ChatKind;
  /** a one-to-one chat: the other person's name */
  title: string;
  about: string | null;
  audience: ChatAudience | null;
  postPolicy: "all" | "posters";
  /** members who can read (left ones not counted) */
  readers: number;
  canPost: boolean;
  /** rename, members, posters, delete others' messages */
  canManage: boolean;
  unread: number;
  lastAt: string | null;
  last: { author: string; preview: string; announcement: boolean } | null;
  archived: boolean;
}

export interface ChatList {
  me: { pid: string; name: string };
  threads: ChatThreadSummary[];
  unread: number;
  /** may open channels (the school's administrators) */
  canMakeChannel: boolean;
  programmes: { id: string; name: string }[];
  roles: { key: string; label: string }[];
  pulse: number;
  /** CH-1b: photos and files can be attached (the school's Shared Drive is set up) */
  files: boolean;
  /** CH-1b: the caller gets the daily e-mail of unread messages */
  digest: boolean;
}

export interface ChatMessage {
  id: string;
  seq: number;
  authorPid: string;
  authorName: string;
  mine: boolean;
  kind: "text" | "announcement" | ChatRecordKind;
  body: string;
  blocks: ChatBlock[] | null;
  /** asks readers to confirm they read it */
  confirm: boolean;
  /** the caller confirmed */
  confirmed: boolean;
  /** for the author and the channel's managers: how many confirmed */
  confirmedCount: number | null;
  at: string;
  editedAt: string | null;
  deleted: boolean;
  /** CH-1b: attached photos and files (none once deleted) */
  files: ChatFile[];
  /** CH-2: the record's current state, for /action, /decision, /meeting, /poll messages */
  record: ChatRecord | null;
}

// ── CH-2: records made in a conversation ───────────────────────────────────────────────────
export type ChatRecordKind = "action" | "decision" | "meeting" | "poll";
export const CHAT_ACTION_STATUSES = [
  "not_started",
  "in_progress",
  "blocked",
  "done",
  "cancelled",
] as const;
export type ChatActionStatus = (typeof CHAT_ACTION_STATUSES)[number];
export const CHAT_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type ChatPriority = (typeof CHAT_PRIORITIES)[number];
export interface ChatWho {
  pid: string;
  name: string;
}
export interface ChatRef {
  id: string;
  title: string;
}
export interface ChatActionCard {
  kind: "action";
  id: string;
  title: string;
  detail: string | null;
  assignee: ChatWho;
  creator: ChatWho;
  dueOn: string | null;
  priority: ChatPriority;
  status: ChatActionStatus;
  blockedReason: string | null;
  overdue: boolean;
  /** the creator or the assignee */
  canEdit: boolean;
  decision: ChatRef | null;
  meeting: ChatRef | null;
}
export interface ChatDecisionCard {
  kind: "decision";
  id: string;
  title: string;
  decision: string | null;
  context: string | null;
  owner: ChatWho;
  creator: ChatWho;
  status: "proposed" | "agreed" | "withdrawn";
  agreedAt: string | null;
  canAgree: boolean;
  canWithdraw: boolean;
  actions: { total: number; done: number };
  meeting: ChatRef | null;
}
export interface ChatMeetingCard {
  kind: "meeting";
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  location: string | null;
  joinUrl: string | null;
  cancelled: boolean;
  /** the caller's answer */
  mine: "yes" | "no" | "maybe" | null;
  counts: { yes: number; no: number; maybe: number; invited: number };
  answers: { name: string; answer: "yes" | "no" | "maybe" }[];
  notes: string | null;
  notesBy: string | null;
  notesAt: string | null;
  /** minutes: the creator, the conversation's managers, anyone who answered yes */
  canEdit: boolean;
  /** cancel: the creator and the conversation's managers */
  canCancel: boolean;
  actions: { id: string; title: string; status: ChatActionStatus; assignee: string }[];
  decisions: { id: string; title: string; status: ChatDecisionCard["status"] }[];
}
export interface ChatPollCard {
  kind: "poll";
  id: string;
  question: string;
  /** votes and voters are null while results are hidden; voters null when anonymous */
  options: { text: string; votes: number | null; voters: string[] | null }[];
  multi: boolean;
  anonymous: boolean;
  hideResults: boolean;
  closesAt: string | null;
  closed: boolean;
  /** the caller's choices (indexes) */
  mine: number[];
  /** how many voted (always shown) */
  voted: number;
  showResults: boolean;
  canClose: boolean;
}
export type ChatRecord = ChatActionCard | ChatDecisionCard | ChatMeetingCard | ChatPollCard;

/** where a record was made, for the lists (my actions, decisions, meetings) */
export interface ChatWhere {
  threadId: string;
  threadTitle: string;
  messageId: string;
}
export interface ChatMyActions {
  items: (ChatActionCard & ChatWhere)[];
}
export interface ChatDecisionList {
  items: (ChatDecisionCard & ChatWhere & { at: string })[];
}
export interface ChatMeetingList {
  items: (Pick<
    ChatMeetingCard,
    "id" | "title" | "startsAt" | "endsAt" | "location" | "joinUrl" | "mine" | "counts"
  > &
    ChatWhere)[];
}

export interface ChatThreadView {
  thread: ChatThreadSummary & {
    /** one-to-one and groups: everyone; channels: who posts (and chosen readers) */
    members: { pid: string; name: string; role: "owner" | "poster" | "member" }[];
    lastReadSeq: number;
  };
  messages: ChatMessage[];
  hasMore: boolean;
}

export interface ChatPerson {
  pid: string;
  name: string;
  role: "staff" | "teacher";
}

export interface ChatConfirmList {
  confirmed: { name: string; at: string }[];
  pending: { name: string }[];
}

export interface ChatSearchHit {
  threadId: string;
  threadTitle: string;
  messageId: string;
  seq: number;
  authorName: string;
  at: string;
  snippet: string;
}

/** the plain text of an announcement (search, previews) */
export function chatBlocksText(blocks: ChatBlock[]): string {
  return blocks
    .map((b) =>
      b.type === "heading" || b.type === "text"
        ? b.text
        : b.type === "callout"
          ? [b.title, b.text].filter(Boolean).join("\n")
          : b.type === "button"
            ? `${b.label}: ${b.url}`
            : "",
    )
    .filter(Boolean)
    .join("\n\n");
}
