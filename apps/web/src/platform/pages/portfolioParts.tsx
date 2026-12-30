/*
 * PF-1 (owner 30/12): the pieces of the Portfolio module shared by the school's feed
 * (PortfolioPage) and the Student Profile's tab: a post card (media, sharing, review, comments,
 * hearts), the composer (one or many students; photos, videos, voice notes, files, links), and the
 * chunked upload to the school's Shared Drive.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  PORTFOLIO_FILES,
  PORTFOLIO_MAX_FILES,
  PORTFOLIO_MAX_LINKS,
  portfolioKindOf,
  type PortfolioMedia,
  type PortfolioPost,
  type PortfolioStatus,
} from "@ogc/contracts";
import { Button } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import type { PlatformSession } from "../session";

export const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
export const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
export const mb = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;
const STATUS: Record<PortfolioStatus, [string, string]> = {
  draft: ["Draft", "bg-surface-2 text-muted"],
  pending: ["Waiting for review", "bg-amber-weak text-amber-ink"],
  returned: ["Returned for changes", "bg-danger-weak text-danger"],
  published: ["Published", "bg-success-weak text-success-ink"],
};
const ROLE: Record<string, string> = {
  staff: "School",
  teacher: "Teacher",
  learner: "Student",
  guardian: "Parent",
};
const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

// ── media ────────────────────────────────────────────────────────────────────────────────────
/** a short link to one file, kept about as long as it lives */
function useLink(fileId: string) {
  const s = useSignedIn();
  return useQuery({
    queryKey: ["portfolio-link", fileId],
    queryFn: () => platformApi.portfolioLink(s, fileId),
    staleTime: 20 * 60_000,
  });
}
function Photo({ id, name, big }: { id: string; name: string; big: boolean }) {
  const q = useLink(id);
  const box = big ? "aspect-[4/3]" : "aspect-square";
  if (!q.data) return <div className={`${box} animate-pulse rounded-ogc bg-surface-2`} />;
  return (
    <a href={q.data} target="_blank" rel="noreferrer">
      <img
        src={q.data}
        alt={name}
        loading="lazy"
        className={`${box} w-full rounded-ogc object-cover`}
      />
    </a>
  );
}
function Video({ id }: { id: string }) {
  const q = useLink(id);
  if (!q.data) return <div className="aspect-video animate-pulse rounded-ogc bg-surface-2" />;
  return <video src={q.data} controls preload="metadata" className="w-full rounded-ogc bg-black" />;
}
function Audio({ id, name }: { id: string; name: string }) {
  const { t } = useI18n();
  const q = useLink(id);
  return (
    <div className="flex items-center gap-2 rounded-ogc border border-border px-3 py-2">
      <span aria-hidden>🎙️</span>
      {q.data ? (
        <audio src={q.data} controls preload="none" className="h-8 min-w-0 flex-1" />
      ) : (
        <span className="flex-1 text-xs text-muted">{t("Loading")}</span>
      )}
      <span className="sr-only">{name}</span>
    </div>
  );
}
function FileRow({ m }: { m: PortfolioMedia }) {
  const { t } = useI18n();
  const s = useSignedIn();
  return (
    <button
      type="button"
      className="flex w-full items-center gap-2 rounded-ogc border border-border px-3 py-2 text-left text-sm hover:bg-surface-2"
      onClick={async () => {
        const url = await platformApi.portfolioLink(s, m.id);
        if (url) window.open(url, "_blank", "noopener");
      }}
    >
      <span aria-hidden>📄</span>
      <span className="min-w-0 flex-1 truncate">{m.name}</span>
      {m.size ? <span className="text-xs text-muted">{mb(m.size)}</span> : null}
      <span className="text-xs text-brand-ink">{t("Open")}</span>
    </button>
  );
}
export function MediaBlock({ media }: { media: PortfolioMedia[] }) {
  const ready = media.filter((m) => m.state === "ready");
  const photos = ready.filter((m) => m.kind === "photo");
  return (
    <div className="max-w-2xl space-y-2">
      {photos.length ? (
        <div className={`grid gap-1.5 ${photos.length === 1 ? "" : "grid-cols-2 sm:grid-cols-3"}`}>
          {photos.map((m) => (
            <Photo key={m.id} id={m.id} name={m.name} big={photos.length === 1} />
          ))}
        </div>
      ) : null}
      {ready
        .filter((m) => m.kind === "video")
        .map((m) => (
          <Video key={m.id} id={m.id} />
        ))}
      {ready
        .filter((m) => m.kind === "audio")
        .map((m) => (
          <Audio key={m.id} id={m.id} name={m.name} />
        ))}
      {ready
        .filter((m) => m.kind === "file")
        .map((m) => (
          <FileRow key={m.id} m={m} />
        ))}
      {ready
        .filter((m) => m.kind === "link")
        .map((m) => (
          <a
            key={m.id}
            href={m.url ?? "#"}
            target="_blank"
            rel="noreferrer noopener"
            className="flex items-center gap-2 rounded-ogc border border-border px-3 py-2 text-sm hover:bg-surface-2"
          >
            <span aria-hidden>🔗</span>
            <span className="min-w-0 flex-1 truncate text-brand-ink">{m.name}</span>
            <span className="truncate text-xs text-muted">
              {m.url ? new URL(m.url).hostname : ""}
            </span>
          </a>
        ))}
    </div>
  );
}

// ── the chunked upload ───────────────────────────────────────────────────────────────────────
export type Progress = { name: string; size: number; sent: number; error: string | null };
export async function uploadAll(
  s: PlatformSession,
  uploads: { id: string; name: string; size: number }[],
  files: File[],
  chunk: number,
  onProgress: (p: Progress[]) => void,
  stopped: string,
): Promise<boolean> {
  const prog: Progress[] = uploads.map((u) => ({
    name: u.name,
    size: u.size,
    sent: 0,
    error: null,
  }));
  onProgress([...prog]);
  for (let i = 0; i < uploads.length; i++) {
    const u = uploads[i]!;
    const f = files[i]!;
    let off = 0;
    let tries = 0;
    while (off < f.size) {
      const a = await platformApi
        .portfolioChunk(s, u.id, off, f.slice(off, off + chunk))
        .catch(() => null);
      if (a && a.ok) {
        off = a.done ? f.size : a.received;
        tries = 0;
      } else if (a && !a.ok && a.reason === "offset" && typeof a.received === "number") {
        off = a.received;
      } else if (tries++ < 3) {
        await new Promise((ok) => setTimeout(ok, 2000 * tries));
        continue;
      } else {
        prog[i] = { ...prog[i]!, error: stopped };
        onProgress([...prog]);
        break;
      }
      prog[i] = { ...prog[i]!, sent: off };
      onProgress([...prog]);
    }
  }
  return prog.every((p) => !p.error);
}
export function ProgressList({ progress }: { progress: Progress[] }) {
  if (!progress.length) return null;
  return (
    <ul className="space-y-1 text-xs">
      {progress.map((p, i) => (
        <li key={i}>
          <div className="flex justify-between gap-2">
            <span className="truncate">{p.name}</span>
            <span className={p.error ? "text-danger" : "text-muted"}>
              {p.error ?? `${Math.floor((p.sent / p.size) * 100)}%`}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-brand"
              style={{ width: `${(p.sent / p.size) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

// ── sharing ──────────────────────────────────────────────────────────────────────────────────
export function ShareToggles({
  students,
  families,
  onChange,
}: {
  students: boolean;
  families: boolean;
  onChange: (v: { students: boolean; families: boolean }) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2 text-sm">
      {(
        [
          ["students", "Share with the student", students],
          ["families", "Share with the family", families],
        ] as const
      ).map(([k, label, on]) => (
        <label
          key={k}
          className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 ${on ? "border-brand bg-brand-weak" : "border-border"}`}
        >
          <input
            type="checkbox"
            checked={on}
            onChange={(e) =>
              onChange({ students, families, [k]: e.target.checked } as {
                students: boolean;
                families: boolean;
              })
            }
          />
          {t(label)}
        </label>
      ))}
      {!students && !families ? (
        <span className="self-center text-xs text-muted">{t("Private: teachers only")}</span>
      ) : null}
    </div>
  );
}
function ShareChips({ p }: { p: PortfolioPost }) {
  const { t } = useI18n();
  if (!p.shareStudents && !p.shareFamilies)
    return (
      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">
        🔒 {t("Teachers only")}
      </span>
    );
  return (
    <>
      {p.shareStudents ? (
        <span className="rounded-full bg-brand-weak px-2 py-0.5 text-[11px] text-brand-ink">
          {t("Student")}
        </span>
      ) : null}
      {p.shareFamilies ? (
        <span className="rounded-full bg-success-weak px-2 py-0.5 text-[11px] text-success-ink">
          {t("Family")}
        </span>
      ) : null}
    </>
  );
}

// ── a post ───────────────────────────────────────────────────────────────────────────────────
export function PostCard({
  p,
  onChanged,
  feed = false,
  canStar = false,
}: {
  p: PortfolioPost;
  onChanged: () => Promise<unknown> | void;
  /** the school's feed: every student on the post, links to their profiles */
  feed?: boolean;
  /** the school or the student may pick it for the student's portfolio */
  canStar?: boolean;
}) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (body: object) => {
    const r = await platformApi.portfolioAct(s, p.id, body);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: t(r.reason) }));
    if (r.ok) await onChanged();
    return r.ok;
  };
  const uploading = p.media.some((m) => m.state !== "ready");
  const long = (p.body?.length ?? 0) > 400;
  // comments go to one student's thread: the student in view, or the only one on the post
  const thread = !feed || p.learners.length === 1;
  return (
    <li className="rounded-ogc-lg border border-border bg-surface p-3 sm:p-4">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-weak text-xs font-semibold text-brand-ink">
          {initials(p.author)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <span className="font-semibold">{p.author}</span>
            <span className="text-muted"> · {t(ROLE[p.authorRole] ?? p.authorRole)}</span>
          </p>
          <p className="text-xs text-muted">
            {new Date(`${p.onDate}T05:00:00Z`).toLocaleDateString(locale, {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
            {p.className ? ` · ${p.className}` : ""}
          </p>
        </div>
        {!feed && !canStar && p.starred ? <span className="text-amber-ink">★</span> : null}
        {!feed && canStar ? (
          <button
            type="button"
            aria-label={t(p.starred ? "Unstar" : "Star")}
            className={`text-lg leading-none ${p.starred ? "text-amber-ink" : "text-muted"}`}
            onClick={() =>
              void act({ action: p.starred ? "unstar" : "star", learnerId: p.learnerId })
            }
          >
            {p.starred ? "★" : "☆"}
          </button>
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {p.status !== "published" ? (
          <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS[p.status][1]}`}>
            {t(STATUS[p.status][0])}
          </span>
        ) : null}
        <ShareChips p={p} />
        {uploading ? (
          <span className="rounded-full bg-amber-weak px-2 py-0.5 text-[11px] text-amber-ink">
            {t("Uploading…")}
          </span>
        ) : null}
      </div>
      {editing ? (
        <EditForm p={p} act={act} onDone={() => setEditing(false)} />
      ) : (
        <>
          <h4 className="mt-2 font-semibold">{p.title}</h4>
          {p.body ? (
            <p className="mt-1 whitespace-pre-line break-words text-sm">
              {open || !long ? p.body : `${p.body.slice(0, 400).trimEnd()}… `}
              {long ? (
                <button
                  type="button"
                  className="text-brand-ink hover:underline"
                  onClick={() => setOpen(!open)}
                >
                  {t(open ? "Less" : "More")}
                </button>
              ) : null}
            </p>
          ) : null}
        </>
      )}
      {p.media.length ? (
        <div className="mt-2">
          <MediaBlock media={p.media} />
        </div>
      ) : null}
      {feed && p.learners.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {p.learners.map((l) => (
            <Link
              key={l.id}
              to={`/students/${encodeURIComponent(l.id)}?tab=portfolio`}
              className="rounded-full border border-border px-2 py-0.5 text-xs hover:bg-surface-2"
            >
              {l.name}
            </Link>
          ))}
        </div>
      ) : null}
      {p.review?.note && p.status !== "pending" ? (
        <p
          className={`mt-2 rounded-ogc px-3 py-2 text-xs ${p.status === "returned" ? "bg-danger-weak text-danger" : "bg-surface-2"}`}
        >
          <span className="font-semibold">{p.review.by}:</span> {p.review.note}
        </p>
      ) : null}
      {p.canReview ? <Review p={p} act={act} /> : null}

      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-2 text-xs text-muted">
        {p.status === "published" ? (
          <button
            type="button"
            aria-pressed={p.hearts.mine}
            disabled={!p.canComment || !thread}
            title={p.hearts.names.join(", ")}
            className={`flex items-center gap-1 ${p.hearts.mine ? "font-semibold text-danger" : ""} disabled:opacity-60`}
            onClick={async () => {
              const r = await platformApi.portfolioHeart(s, p.id, {
                learnerId: p.learnerId,
                on: !p.hearts.mine,
              });
              if (r.ok) await onChanged();
            }}
          >
            {p.hearts.mine ? "♥" : "♡"} {p.hearts.count || ""}
          </button>
        ) : null}
        {p.comments.length ? (
          <span>{t("{n} comments on this post", { n: p.comments.length })}</span>
        ) : null}
        <span className="ml-auto flex flex-wrap gap-3">
          {p.canEdit && p.status === "draft" && p.authorRole !== "learner" ? (
            <button
              type="button"
              className="font-semibold text-brand-ink underline"
              onClick={() => void act({ action: "publish" })}
            >
              {t("Publish")}
            </button>
          ) : null}
          {p.canEdit && p.authorRole === "learner" && ["draft", "returned"].includes(p.status) ? (
            <button
              type="button"
              className="font-semibold text-brand-ink underline"
              onClick={() => void act({ action: "submit" })}
            >
              {t("Send to my teacher")}
            </button>
          ) : null}
          {p.canEdit ? (
            <>
              <button type="button" className="underline" onClick={() => setEditing(true)}>
                {t("Edit")}
              </button>
              <button
                type="button"
                className="underline"
                onClick={() => {
                  if (window.confirm(t("Remove this post from the portfolio?")))
                    void act({ action: "hide" });
                }}
              >
                {t("Remove")}
              </button>
            </>
          ) : null}
        </span>
      </div>
      {p.comments.length ? (
        <ul className="mt-2 space-y-1.5">
          {p.comments.map((c) => (
            <li key={c.id} className="rounded-ogc bg-surface-2 px-3 py-1.5 text-sm">
              <span className="font-semibold">{c.author}</span>
              <span className="text-xs text-muted">
                {" "}
                · {t(ROLE[c.authorRole] ?? c.authorRole)} ·{" "}
                {new Date(c.at).toLocaleDateString(locale)}
              </span>
              {c.canHide ? (
                <button
                  type="button"
                  className="float-right text-xs text-muted underline"
                  onClick={async () => {
                    const r = await platformApi.portfolioHideComment(s, c.id);
                    if (r.ok) await onChanged();
                  }}
                >
                  {t("Hide")}
                </button>
              ) : null}
              <p className="whitespace-pre-line break-words">{c.body}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {p.canComment && thread ? (
        <div className="mt-2 flex gap-2">
          <input
            className={`${INPUT} min-w-0 flex-1 rounded-full px-3`}
            placeholder={t("Write a comment…")}
            aria-label={t("Write a comment…")}
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <Button
            variant="ghost"
            className="!px-3 !py-1"
            disabled={!comment.trim()}
            onClick={async () => {
              const r = await platformApi.portfolioComment(s, p.id, {
                learnerId: p.learnerId,
                body: comment.trim(),
              });
              setMsg(r.ok ? null : t("Could not save: {r}", { r: t(r.reason) }));
              if (r.ok) {
                setComment("");
                await onChanged();
              }
            }}
          >
            {t("Send")}
          </Button>
        </div>
      ) : null}
      {msg ? <p className="mt-1 text-xs text-danger">{msg}</p> : null}
    </li>
  );
}

function Review({ p, act }: { p: PortfolioPost; act: (b: object) => Promise<boolean> }) {
  const { t } = useI18n();
  const [share, setShare] = useState({ students: p.shareStudents, families: p.shareFamilies });
  const [note, setNote] = useState("");
  return (
    <div className="mt-3 space-y-2 rounded-ogc border border-amber bg-amber-weak p-3">
      <p className="text-xs font-semibold">{t("A student's post: publish it, or return it")}</p>
      <ShareToggles
        students={share.students}
        families={share.families}
        onChange={(v) => setShare(v)}
      />
      <textarea
        className={`${INPUT} w-full`}
        rows={2}
        maxLength={1000}
        placeholder={t("Feedback for the student (needed to return it)")}
        aria-label={t("Feedback for the student (needed to return it)")}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          className="!py-1.5"
          onClick={() =>
            void act({
              action: "approve",
              shareStudents: share.students,
              shareFamilies: share.families,
              ...(note.trim() ? { note: note.trim() } : {}),
            })
          }
        >
          {t("Publish")}
        </Button>
        <Button
          variant="ghost"
          className="!py-1.5"
          disabled={!note.trim()}
          onClick={() => void act({ action: "return", note: note.trim() })}
        >
          {t("Return for changes")}
        </Button>
      </div>
    </div>
  );
}

function EditForm({
  p,
  act,
  onDone,
}: {
  p: PortfolioPost;
  act: (b: object) => Promise<boolean>;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(p.title);
  const [body, setBody] = useState(p.body ?? "");
  const [onDate, setOnDate] = useState(p.onDate);
  const [share, setShare] = useState({ students: p.shareStudents, families: p.shareFamilies });
  return (
    <div className="mt-2 space-y-2 text-sm">
      <input
        className={`${INPUT} w-full`}
        aria-label={t("Post title")}
        maxLength={200}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className={`${INPUT} w-full`}
        rows={4}
        aria-label={t("Reflection or note")}
        maxLength={8000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <input
        className={INPUT}
        type="date"
        aria-label={t("Date")}
        max={vnToday()}
        value={onDate}
        onChange={(e) => setOnDate(e.target.value)}
      />
      <ShareToggles students={share.students} families={share.families} onChange={setShare} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={!title.trim()}
          onClick={async () => {
            const ok = await act({
              action: "edit",
              title: title.trim(),
              ...(body.trim() ? { body: body.trim() } : {}),
              onDate,
              shareStudents: share.students,
              shareFamilies: share.families,
            });
            if (ok) onDone();
          }}
        >
          {t("Save")}
        </Button>
      </div>
    </div>
  );
}

// ── the composer ─────────────────────────────────────────────────────────────────────────────
/** a voice note recorded in the browser (MediaRecorder), handed over as a file */
function VoiceRecorder({ onFile }: { onFile: (f: File) => void }) {
  const { t } = useI18n();
  const rec = useRef<MediaRecorder | null>(null);
  const [on, setOn] = useState(false);
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => setSecs((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [on]);
  if (typeof window === "undefined" || typeof window.MediaRecorder === "undefined") return null;
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((x) =>
        MediaRecorder.isTypeSupported(x),
      );
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && parts.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((x) => x.stop());
        const mime = (r.mimeType || "audio/webm").split(";")[0]!;
        const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
        const stamp = new Date().toISOString().slice(0, 16).replace(/\D/g, "");
        onFile(new File(parts, `voice-${stamp}.${ext}`, { type: mime }));
      };
      r.start();
      rec.current = r;
      setSecs(0);
      setOn(true);
    } catch {
      /* the microphone was refused */
    }
  };
  return on ? (
    <button
      type="button"
      className="rounded-full border border-danger bg-danger-weak px-3 py-1.5 text-sm text-danger"
      onClick={() => {
        rec.current?.stop();
        setOn(false);
      }}
    >
      ⏹ {t("Stop")} {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
    </button>
  ) : (
    <button
      type="button"
      className="rounded-full border border-border px-3 py-1.5 text-sm hover:bg-surface-2"
      onClick={() => void start()}
    >
      🎙️ {t("Voice note")}
    </button>
  );
}

function PickButton({
  icon,
  label,
  accept,
  capture,
  onFiles,
}: {
  icon: string;
  label: string;
  accept: string;
  capture?: "environment" | "user";
  onFiles: (f: File[]) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className="rounded-full border border-border px-3 py-1.5 text-sm hover:bg-surface-2"
        onClick={() => ref.current?.click()}
      >
        {icon} {label}
      </button>
      <input
        ref={ref}
        type="file"
        hidden
        multiple
        accept={accept}
        aria-label={label}
        {...(capture ? { capture } : {})}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </>
  );
}

export type ComposerTarget =
  | { kind: "learner"; learnerId: string; classes: { id: string; name: string }[] }
  | { kind: "class"; classes: { id: string; name: string }[] };

export function Composer({
  target,
  asLearner,
  storage,
  defaults,
  onDone,
}: {
  target: ComposerTarget;
  /** the student posting for themselves: drafts, or sent for review */
  asLearner: boolean;
  storage: boolean;
  defaults: { shareStudents: boolean; shareFamilies: boolean };
  onDone: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [classId, setClassId] = useState(
    target.kind === "class" && target.classes.length === 1 ? target.classes[0]!.id : "",
  );
  const roster = useQuery({
    queryKey: ["portfolio-class", classId],
    queryFn: () => platformApi.portfolioClass(s, classId),
    enabled: target.kind === "class" && !!classId,
  });
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [onDate, setOnDate] = useState(vnToday());
  const [share, setShare] = useState({
    students: defaults.shareStudents,
    families: defaults.shareFamilies,
  });
  const [shareTouched, setShareTouched] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState<{ url: string; label: string }[]>([]);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  // a class's own defaults, until the author changes the sharing
  useEffect(() => {
    if (roster.data && !shareTouched)
      setShare({
        students: roster.data.defaults.shareStudents,
        families: roster.data.defaults.shareFamilies,
      });
  }, [roster.data, shareTouched]);
  const learnerIds = target.kind === "learner" ? [target.learnerId] : picked;
  const bad = files.find((f) => {
    const k = portfolioKindOf(f.type);
    return !k || f.size > PORTFOLIO_FILES[k].maxBytes;
  });
  const add = (fs: File[]) => setFiles([...files, ...fs].slice(0, PORTFOLIO_MAX_FILES));
  const ready = !!title.trim() && learnerIds.length > 0 && !busy && !bad;
  const send = async (status: "draft" | "publish" | "submit") => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await platformApi.portfolioPost(s, {
        learnerIds,
        title: title.trim(),
        ...(body.trim() ? { body: body.trim() } : {}),
        onDate,
        ...(classId ? { classId } : {}),
        shareStudents: share.students,
        shareFamilies: share.families,
        status,
        ...(files.length
          ? { files: files.map((f) => ({ name: f.name, mime: f.type, size: f.size })) }
          : {}),
        ...(links.length
          ? { links: links.map((l) => ({ url: l.url, ...(l.label ? { label: l.label } : {}) })) }
          : {}),
      });
      if (!r.ok) {
        setMsg(t("Could not save: {r}", { r: t(r.reason) }));
        return;
      }
      const ok = await uploadAll(s, r.uploads, files, r.chunk, setProgress, t("Upload stopped"));
      if (ok) onDone();
    } finally {
      setBusy(false);
    }
  };
  const students = roster.data?.students ?? [];
  return (
    <div className="space-y-3 rounded-ogc-lg border border-border bg-surface p-3 sm:p-4">
      {target.kind === "class" ? (
        <div className="space-y-2">
          <select
            className={`${INPUT} w-full`}
            aria-label={t("Class")}
            value={classId}
            onChange={(e) => {
              setClassId(e.target.value);
              setPicked([]);
            }}
          >
            <option value="">{t("Choose a class…")}</option>
            {target.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {students.length ? (
            <div>
              <div className="mb-1 flex items-center gap-3 text-xs">
                <span className="text-muted">
                  {t("{n} of {m} students", { n: picked.length, m: students.length })}
                </span>
                <button
                  type="button"
                  className="text-brand-ink underline"
                  onClick={() => setPicked(students.map((x) => x.id))}
                >
                  {t("Whole class")}
                </button>
                <button type="button" className="underline" onClick={() => setPicked([])}>
                  {t("None")}
                </button>
              </div>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {students.map((x) => {
                  const on = picked.includes(x.id);
                  return (
                    <button
                      key={x.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setPicked(on ? picked.filter((y) => y !== x.id) : [...picked, x.id])
                      }
                      className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-brand bg-brand text-white" : "border-border bg-surface hover:bg-surface-2"}`}
                    >
                      {x.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <input
        className={`${INPUT} w-full`}
        aria-label={t("Post title")}
        placeholder={t("Post title")}
        maxLength={200}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className={`${INPUT} w-full`}
        rows={asLearner ? 5 : 3}
        aria-label={t("Reflection or note")}
        placeholder={t(
          asLearner
            ? "What did you do? What did you learn? What next?"
            : "What happened, what it shows about the learning",
        )}
        maxLength={8000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        {storage ? (
          <>
            <PickButton
              icon="📷"
              label={t("Photo")}
              accept={PORTFOLIO_FILES.photo.mimes.join(",")}
              capture="environment"
              onFiles={add}
            />
            <PickButton
              icon="🎬"
              label={t("Video")}
              accept={PORTFOLIO_FILES.video.mimes.join(",")}
              capture="environment"
              onFiles={add}
            />
            <VoiceRecorder onFile={(f) => add([f])} />
            <PickButton
              icon="📎"
              label={t("File")}
              accept={[...PORTFOLIO_FILES.file.mimes, ...PORTFOLIO_FILES.photo.mimes].join(",")}
              onFiles={add}
            />
          </>
        ) : (
          <span className="text-xs text-muted">
            {t("Photos, videos and files need the school's Shared Drive, not set up yet.")}
          </span>
        )}
      </div>
      {files.length ? (
        <ul className="space-y-1 text-xs">
          {files.map((f, i) => {
            const k = portfolioKindOf(f.type);
            const no = !k || f.size > PORTFOLIO_FILES[k].maxBytes;
            return (
              <li key={i} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className={no ? "text-danger" : "text-muted"}>
                  {no ? t("not allowed") : mb(f.size)}
                </span>
                <button
                  type="button"
                  aria-label={t("Remove {f}", { f: f.name })}
                  className="text-muted"
                  onClick={() => setFiles(files.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <input
          className={`${INPUT} min-w-0 flex-1`}
          aria-label={t("Link (Google Drive, OneDrive, a web page)")}
          placeholder={t("Link (Google Drive, OneDrive, a web page)")}
          maxLength={1000}
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
        <Button
          variant="ghost"
          className="!px-3 !py-1"
          disabled={!/^https:\/\/\S+$/.test(link.trim()) || links.length >= PORTFOLIO_MAX_LINKS}
          onClick={() => {
            setLinks([...links, { url: link.trim(), label: "" }]);
            setLink("");
          }}
        >
          {t("Add")}
        </Button>
      </div>
      {links.length ? (
        <ul className="space-y-1 text-xs">
          {links.map((l, i) => (
            <li key={i} className="flex items-center gap-2">
              <span aria-hidden>🔗</span>
              <span className="min-w-0 flex-1 truncate">{l.url}</span>
              <button
                type="button"
                className="text-muted"
                aria-label={t("Remove {f}", { f: l.url })}
                onClick={() => setLinks(links.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={INPUT}
          type="date"
          aria-label={t("Date")}
          max={vnToday()}
          value={onDate}
          onChange={(e) => setOnDate(e.target.value)}
        />
        {target.kind === "learner" && target.classes.length ? (
          <select
            className={`${INPUT} min-w-0 flex-1`}
            aria-label={t("Class")}
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
          >
            <option value="">{t("No class tag")}</option>
            {target.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <ShareToggles
        students={share.students}
        families={share.families}
        onChange={(v) => {
          setShare(v);
          setShareTouched(true);
        }}
      />
      {asLearner ? (
        <p className="text-xs text-muted">
          {t("Your teacher reads your post before your family sees it.")}
        </p>
      ) : null}
      <ProgressList progress={progress} />
      {msg ? <p className="text-sm text-danger">{msg}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onDone}>
          {t("Cancel")}
        </Button>
        <Button variant="ghost" disabled={!ready} onClick={() => void send("draft")}>
          {t("Save draft")}
        </Button>
        <Button disabled={!ready} onClick={() => void send(asLearner ? "submit" : "publish")}>
          {busy ? t("Uploading…") : t(asLearner ? "Send to my teacher" : "Post")}
        </Button>
      </div>
    </div>
  );
}
