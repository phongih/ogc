/*
 * CH-1 (owner 02/01/2027, design claude/OGC_Chat_thiet_ke.md): staff chat — one-to-one, groups and
 * channels, plain messages and block announcements with "I have read this". Staff and teachers
 * only; learners and parents have no chat.
 */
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
} as const;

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
}

export interface ChatMessage {
  id: string;
  seq: number;
  authorPid: string;
  authorName: string;
  mine: boolean;
  kind: "text" | "announcement";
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
