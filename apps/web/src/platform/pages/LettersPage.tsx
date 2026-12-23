/*
 * L-1 (owner 21/12): letters of encouragement ("My letters", as in EduOS).
 *  - Learners read their letters (and never reply); unread ones show a pink envelope.
 *  - Teachers write to learners of their classes, guardians to their children, staff to anyone;
 *    a guardian also reads the letters sent to their child; staff may hide a letter; a sender may
 *    withdraw their own.
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LETTER_STICKERS, type Letter, type LettersView } from "@ogc/contracts";
import { Button, Chip, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { formatCenterDateTime } from "../../lib/centerTime";
import { useI18n, useT } from "../../i18n";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { Avatar } from "../avatars";
import { useChildren } from "../children";

const ROLE: Record<Letter["fromRole"], string> = {
  teacher: "Your teacher",
  guardian: "From home",
  staff: "Your center",
};
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

function Envelope({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 40 32" className="h-9 w-11 shrink-0" aria-hidden="true">
      <rect
        x="2"
        y="6"
        width="36"
        height="24"
        rx="4"
        fill={open ? "#eef2ff" : "#ffe1ec"}
        stroke={open ? "#c5d0ff" : "#ff8fb1"}
        strokeWidth="1.5"
      />
      <path
        d={open ? "M3 8l17 12 17-12" : "M3 8l17 11 17-11"}
        fill="none"
        stroke={open ? "#9aa8e0" : "#e5457a"}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {!open ? (
        <path
          d="M20 2v10M16 8l4 4 4-4"
          stroke="#e5457a"
          strokeWidth="2"
          fill="none"
          strokeLinecap="round"
        />
      ) : null}
    </svg>
  );
}

function LetterModal({ l, onClose }: { l: Letter; onClose: () => void }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Letter from {name}", { name: l.fromName })}
        onClick={(e) => e.stopPropagation()}
        className="ogc-learn-card w-full max-w-lg space-y-4 rounded-t-[1.75rem] bg-[#fffdf6] p-6 sm:rounded-[1.75rem] dark:bg-surface"
      >
        <div className="flex items-start gap-3">
          {l.sticker ? (
            <span className="text-5xl leading-none">{l.sticker}</span>
          ) : (
            <Envelope open />
          )}
          <Avatar session={s} id={l.fromId} name={l.fromName} size={44} />
          <div className="min-w-0 flex-1">
            <p className="font-brand text-lg font-bold">{l.fromName}</p>
            <p className="text-xs text-muted">
              {t(ROLE[l.fromRole])} · {formatCenterDateTime(l.at, locale)}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("Close")} className="ogc-iconbtn">
            ✕
          </button>
        </div>
        <p className="whitespace-pre-line font-brand text-xl leading-relaxed">{l.body}</p>
      </div>
    </div>
  );
}

/** A learner's letters (also on their home, compact). */
export function MyLetters({ compact = false }: { compact?: boolean }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["my-letters", s.principalId],
    queryFn: () => platformApi.myLetters(s),
  });
  const [open, setOpen] = useState<Letter | null>(null);
  const read = useMutation({
    mutationFn: (id: string) => platformApi.readLetter(s, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-letters"] }),
  });
  const list = q.data ?? [];
  if (compact && !list.length) return null;
  const shown = compact ? list.slice(0, 3) : list;
  return (
    <section aria-label={t("My letters")} className="space-y-2">
      <h2
        className={`flex items-center gap-2 font-brand font-bold ${compact ? "text-xl" : "text-base"}`}
      >
        {compact ? <>📬 {t("My letters")}</> : <span className="sr-only">{t("My letters")}</span>}
        {list.some((l) => !l.read) ? (
          <Chip tone="danger">{t("{n} new", { n: list.filter((l) => !l.read).length })}</Chip>
        ) : null}
      </h2>
      {shown.length ? (
        <div className="ogc-learn-card space-y-2 rounded-[1.5rem] bg-[#fffdf6] p-3 dark:bg-surface">
          {shown.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => {
                setOpen(l);
                if (!l.read) read.mutate(l.id);
              }}
              className={`flex w-full items-center gap-3 rounded-2xl border-2 bg-surface px-3 py-2.5 text-left transition hover:shadow-sm ${l.read ? "border-border" : "border-[#ff8fb1]"}`}
            >
              <Envelope open={l.read} />
              <Avatar session={s} id={l.fromId} name={l.fromName} size={32} />
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${l.read ? "font-medium" : "font-bold"}`}>
                  {l.fromName}
                </span>
                <span className="block truncate text-xs text-muted">
                  {t(ROLE[l.fromRole])} · {formatCenterDateTime(l.at, locale)}
                </span>
              </span>
              {l.sticker ? <span className="text-2xl">{l.sticker}</span> : null}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">{t("No letters yet.")}</p>
      )}
      {open ? <LetterModal l={open} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

// quick starters by who writes: a parent does not sign as "cô/thầy"
const STARTERS: Record<"teacher" | "guardian" | "staff", string[]> = {
  teacher: [
    "Con học rất chăm, cô/thầy rất vui!",
    "Bài hôm nay con làm tốt lắm. Cố gắng tiếp nhé!",
    "Con tiến bộ nhiều lắm!",
    "Đừng nản nhé — mỗi ngày một chút là giỏi rồi.",
  ],
  guardian: [
    "Bố mẹ tự hào về con!",
    "Hôm nay con học giỏi lắm, cố lên nhé!",
    "Cả nhà yêu con nhiều!",
    "Đừng nản nhé — mỗi ngày một chút là giỏi rồi.",
  ],
  staff: [
    "Chúc mừng con đã hoàn thành khoá học!",
    "Trung tâm rất tự hào về con!",
    "Con học rất chăm, cố gắng tiếp nhé!",
  ],
};
const SIGNS: Record<"teacher" | "guardian" | "staff", string[]> = {
  teacher: [],
  guardian: ["Bố", "Mẹ", "Ông", "Bà"],
  staff: [],
};
const SIGN_KEY = "ogc.letters.sign";

function Compose({ v }: { v: LettersView }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  // S-1: "Send encouragement" on a learner card opens this page with ?learner=
  // GU-2: a parent writes to the child chosen in the header unless the link names one
  const { active } = useChildren(s);
  const asked = params.get("learner") ?? (s.role === "guardian" ? active || null : null);
  const [picked, setPicked] = useState<Set<string>>(
    () =>
      new Set(
        v.recipients.length === 1
          ? [v.recipients[0]!.learnerId]
          : asked && v.recipients.some((r) => r.learnerId === asked)
            ? [asked]
            : [],
      ),
  );
  const [find, setFind] = useState("");
  const [body, setBody] = useState("");
  const [sticker, setSticker] = useState<string | null>("⭐");
  const role = s.role === "teacher" || s.role === "guardian" ? s.role : "staff";
  const [sign, setSign] = useState(() => {
    try {
      return localStorage.getItem(SIGN_KEY) ?? v.myName;
    } catch {
      return v.myName;
    }
  });
  const send = useMutation({
    mutationFn: () => {
      try {
        localStorage.setItem(SIGN_KEY, sign.trim());
      } catch {
        /* per-viewer convenience only */
      }
      return platformApi.sendLetter(s, [...picked], body, sticker, sign.trim());
    },
    onSuccess: (r) => {
      if (r.ok) {
        setBody("");
        if (v.recipients.length > 1) setPicked(new Set());
      }
      void qc.invalidateQueries({ queryKey: ["letters"] });
    },
  });
  const shown = useMemo(
    () =>
      v.recipients.filter((r) =>
        plain(`${r.name} ${r.classes.join(" ")}`).includes(plain(find.trim())),
      ),
    [v, find],
  );
  return (
    <div className="ogc-learn-card space-y-4 rounded-[1.75rem] bg-surface p-5">
      <h2 className="font-brand text-lg font-bold">✉️ {t("Write a letter")}</h2>
      {v.recipients.length > 1 ? (
        <div className="space-y-2">
          <input
            aria-label={t("Find a learner or class")}
            placeholder={t("Find a learner or class")}
            className="w-full rounded-full border border-border bg-surface px-4 py-2 text-sm"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          <ul
            aria-label={t("Learners to choose")}
            className="grid max-h-52 gap-1.5 overflow-y-auto sm:grid-cols-2"
          >
            {shown.map((r) => (
              <li key={r.learnerId}>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={picked.has(r.learnerId)}
                    onChange={(e) =>
                      setPicked((p) => {
                        const n = new Set(p);
                        if (e.target.checked) n.add(r.learnerId);
                        else n.delete(r.learnerId);
                        return n;
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {r.classes.join(", ")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {shown.length > 1 ? (
            <button
              type="button"
              className="text-xs font-medium text-brand hover:underline"
              onClick={() => setPicked(new Set(shown.map((r) => r.learnerId)))}
            >
              {t("Choose all shown ({n})", { n: shown.length })}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm">{t("To {name}", { name: v.recipients[0]?.name ?? "" })}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {STARTERS[role].map((x) => (
          <button
            key={x}
            type="button"
            onClick={() => setBody(x)}
            className="rounded-full bg-surface-2 px-3 py-1 text-xs hover:bg-brand-weak"
          >
            {x}
          </button>
        ))}
      </div>
      <textarea
        aria-label={t("Your letter")}
        rows={4}
        maxLength={500}
        placeholder={t("A few warm words…")}
        className="w-full rounded-2xl border border-border bg-[#fffdf6] px-4 py-3 font-brand text-base dark:bg-surface"
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted">{t("Sticker")}</span>
        {LETTER_STICKERS.map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={sticker === x}
            onClick={() => setSticker(sticker === x ? null : x)}
            className={`flex h-9 w-9 items-center justify-center rounded-xl text-xl ${sticker === x ? "bg-amber-weak ring-2 ring-amber" : "bg-surface-2"}`}
          >
            {x}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-2 text-xs text-muted">
          {t("Signed")}
          <input
            maxLength={40}
            className="w-44 rounded-full border border-border bg-surface px-3 py-1.5 font-brand text-sm text-ink"
            value={sign}
            onChange={(e) => setSign(e.target.value)}
          />
        </label>
        {SIGNS[role].map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={sign === x}
            onClick={() => setSign(x)}
            className={`rounded-full px-3 py-1 text-xs ${sign === x ? "bg-brand-weak font-semibold" : "bg-surface-2"}`}
          >
            {x}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          className="!bg-success !px-6 font-brand"
          disabled={!picked.size || !body.trim() || send.isPending}
          onClick={() => send.mutate()}
        >
          {picked.size > 1 ? t("Send to {n} learners", { n: picked.size }) : t("Send")}
        </Button>
        <span className="text-xs text-muted">{t("{n}/500", { n: body.length })}</span>
        {send.data ? (
          <span
            role="status"
            className={`text-sm ${send.data.ok ? "text-success-ink" : "text-danger"}`}
          >
            {send.data.ok ? t("Sent! 💌") : (send.data.detail ?? t("Could not send."))}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        {t(
          "Learners read letters; they cannot reply. Parents also see the letters sent to their child.",
        )}
      </p>
    </div>
  );
}

function Sent({ v }: { v: LettersView }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const hide = useMutation({
    mutationFn: (id: string) => platformApi.hideLetter(s, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["letters"] }),
  });
  if (!v.letters.length) return null;
  return (
    <div className="space-y-2">
      <h2 className="font-brand text-lg font-bold">{t("Letters")}</h2>
      <ul className="space-y-2">
        {v.letters.map((l) => (
          <li
            key={l.id}
            className={`rounded-2xl border border-border bg-surface p-3 text-sm ${l.hidden ? "opacity-60" : ""}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {l.sticker ? <span className="text-xl">{l.sticker}</span> : null}
              <Avatar session={s} id={l.fromId} name={l.fromName} size={24} />
              <span className="font-semibold">{l.fromName}</span>
              <span className="text-muted">→ {l.learnerName}</span>
              <span className="text-xs text-muted">· {formatCenterDateTime(l.at, locale)}</span>
              {l.read ? <Chip tone="success">{t("Read")}</Chip> : <Chip>{t("Not read yet")}</Chip>}
              {l.hidden ? <Chip tone="muted">{t("Hidden")}</Chip> : null}
              <span className="flex-1" />
              {!l.hidden && (v.canHide || l.mine) ? (
                <button
                  type="button"
                  className="text-xs font-medium text-danger hover:underline"
                  onClick={() => hide.mutate(l.id)}
                >
                  {t(l.mine ? "Withdraw" : "Hide")}
                </button>
              ) : null}
            </div>
            <p className="mt-1 whitespace-pre-line">{l.body}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LettersPage() {
  const s = useSignedIn();
  const learner = s.role === "learner";
  const q = useQuery({
    queryKey: ["letters", s.principalId],
    queryFn: () => platformApi.letters(s),
    enabled: !learner,
  });
  if (learner)
    return (
      <section className="ogc-learn-sky space-y-5 rounded-[2rem] p-4 sm:p-6">
        <PageHeader
          title="My letters"
          subtitle="Words of encouragement from your teachers and your family."
        />
        <MyLetters />
      </section>
    );
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError)
    return <ErrorState message="Could not load the letters." onRetry={() => q.refetch()} />;
  const v = q.data!;
  return (
    <section className="space-y-5">
      <PageHeader
        title="Letters"
        subtitle="Send a few warm words to a learner — they see it on their home."
      />
      {v.canSend ? <Compose v={v} /> : <EmptyState title="No learner to write to." />}
      <Sent v={v} />
    </section>
  );
}
