// LQ-1 (owner 23/12, OGC-ADR-078): the class answers on their devices.
//  - AskBoard: the projector (the question; after "results": chart, fastest, who was right)
//  - AnswerPad: a learner's device, or the class device answering for one learner
//  - AskControls: the teacher's remote (ask from the slide, quick questions, close / results)
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { LiveAsk, LiveMine, LiveTally } from "@ogc/contracts";
import { Button } from "../../ui";
import { VietQr } from "../../ui/VietQr";
import { useT } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import type { AskDraft } from "./slides";
import { LiveIcon } from "./icons";

const SHAPES = ["▲", "◆", "●", "■", "★", "✚"];
const LETTERS = "ABCDEF";
/** One tone per option, the same on the projector and the devices. */
export function OptionTile({
  i,
  label,
  big,
  dim,
  right,
}: {
  i: number;
  label: string;
  big?: boolean;
  dim?: boolean;
  right?: boolean;
}) {
  return (
    <div
      data-tone={i % 5}
      className={`ogc-tone ogc-tone-solid flex items-center gap-3 rounded-2xl px-4 ${big ? "py-[2.2vh] text-[clamp(1.2rem,2.8vw,2.6rem)]" : "py-3 text-lg"} font-semibold transition ${dim ? "opacity-35" : ""} ${right ? "ring-4 ring-success ring-offset-2" : ""}`}
    >
      <span aria-hidden="true" className="text-[0.8em]">
        {SHAPES[i]}
      </span>
      <span className="min-w-0 flex-1 break-words">{label}</span>
      {right ? <span aria-hidden="true">✔</span> : null}
    </div>
  );
}

export function joinUrl(id: string): string {
  return `${window.location.origin}/live/${id}/join`;
}

/** The projector's view of the question. */
export function AskBoard({
  id,
  ask,
  tally,
}: {
  id: string;
  ask: LiveAsk;
  tally: LiveTally | null | undefined;
}) {
  const t = useT();
  const answered = tally?.askId === ask.id ? tally.answered : 0;
  const total = tally?.total ?? 0;
  const max = Math.max(1, ...(tally?.counts ?? [0]));
  return (
    <div className="flex h-full flex-col gap-[2vh] px-[4vw] py-[3vh]">
      <div className="flex items-start gap-[2vw]">
        {ask.image ? (
          <img
            src={ask.image}
            alt=""
            className="max-h-[28vh] max-w-[30vw] rounded-2xl object-contain"
          />
        ) : null}
        <h2 className="min-w-0 flex-1 font-brand text-[clamp(1.6rem,4vw,3.6rem)] font-bold leading-tight">
          {ask.prompt || t("Answer on your device")}
        </h2>
        {ask.open ? (
          <div className="flex shrink-0 flex-col items-center gap-1 text-center">
            <VietQr
              payload={joinUrl(id)}
              label={t("Join the class")}
              className="h-[18vh] w-[18vh]"
            />
            <span className="text-xs text-muted">{t("Scan to answer")}</span>
          </div>
        ) : null}
      </div>
      {ask.kind === "choice" ? (
        ask.show && tally ? (
          <div className="grid flex-1 content-center gap-[1.5vh]">
            {ask.options.map((o, i) => (
              <div key={i} className="flex items-center gap-3">
                <div className="w-[34%] shrink-0">
                  <OptionTile
                    i={i}
                    label={o}
                    big
                    right={ask.correct === i}
                    dim={ask.correct !== null && ask.correct !== i}
                  />
                </div>
                <div className="h-[5vh] flex-1 overflow-hidden rounded-full bg-surface-2">
                  <div
                    data-tone={i % 5}
                    className="ogc-tone ogc-tone-solid h-full rounded-full transition-all duration-700"
                    style={{ width: `${((tally.counts[i] ?? 0) / max) * 100}%` }}
                  />
                </div>
                <span className="w-[4vw] text-right font-brand text-[clamp(1.2rem,2.6vw,2.4rem)] font-bold tabular-nums">
                  {tally.counts[i] ?? 0}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid flex-1 content-center gap-[1.5vh] md:grid-cols-2">
            {ask.options.map((o, i) => (
              <OptionTile key={i} i={i} label={o} big />
            ))}
          </div>
        )
      ) : ask.show && tally ? (
        <div className="flex flex-1 flex-wrap content-center justify-center gap-3">
          {tally.texts.map((x) => (
            <span
              key={x.text}
              className={`rounded-full border px-5 py-2 text-[clamp(1rem,2.2vw,2rem)] font-semibold ${x.correct === true ? "border-success bg-success-weak" : x.correct === false ? "border-border bg-surface text-muted" : "border-border bg-surface"}`}
            >
              {x.text}
              {x.count > 1 ? <span className="ml-2 text-muted">×{x.count}</span> : null}
            </span>
          ))}
          {ask.answers.length ? (
            <p className="w-full text-center text-[clamp(1rem,2vw,1.8rem)]">
              ✔ <span className="font-bold">{ask.answers.join(" / ")}</span>
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[clamp(1.4rem,3vw,2.8rem)] text-muted">
          ⌨️ {t("Type your answer on your device")}
        </div>
      )}
      <footer className="flex flex-wrap items-center gap-3">
        <span className="rounded-full bg-surface px-4 py-1.5 text-[clamp(0.9rem,1.6vw,1.4rem)] font-semibold shadow-sm">
          🙋 {t("{n}/{total} answered", { n: answered, total })}
        </span>
        {!ask.open && !ask.show ? (
          <span className="rounded-full bg-surface-2 px-4 py-1.5 text-sm text-muted">
            {t("Answers closed")}
          </span>
        ) : null}
        {ask.show && tally && (ask.correct !== null || ask.answers.length) ? (
          <>
            <span className="rounded-full bg-success-weak px-4 py-1.5 text-[clamp(0.9rem,1.6vw,1.4rem)] font-semibold">
              ✔ {t("{n} right", { n: tally.correctCount })}
            </span>
            <span className="flex-1" />
            {tally.fastest.slice(0, 3).map((f, i) => (
              <span
                key={f.learnerId}
                className="rounded-full bg-amber px-4 py-1.5 text-[clamp(0.9rem,1.6vw,1.4rem)] font-bold text-white shadow"
              >
                {["🥇", "🥈", "🥉"][i]} {f.name} · {f.seconds}s
              </span>
            ))}
          </>
        ) : null}
      </footer>
      {ask.show && tally && tally.fastest.length > 3 ? (
        <p className="text-center text-[clamp(0.9rem,1.5vw,1.3rem)] text-muted">
          ⭐{" "}
          {tally.fastest
            .slice(3)
            .map((f) => f.name)
            .join(", ")}
        </p>
      ) : null}
    </div>
  );
}

/** A learner's answer screen (their device, or the class device for one learner). */
export function AnswerPad({
  ask,
  mine,
  onAnswer,
  busy,
}: {
  ask: LiveAsk | null | undefined;
  mine: LiveMine | null | undefined;
  onAnswer: (a: { choice?: number; text?: string }) => void;
  busy?: boolean;
}) {
  const t = useT();
  const [text, setText] = useState("");
  if (!ask)
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <span className="text-6xl" aria-hidden="true">
          👀
        </span>
        <p className="text-lg font-semibold">{t("Look at the board")}</p>
        <p className="text-sm text-muted">
          {t("A question will appear here when your teacher asks one.")}
        </p>
      </div>
    );
  const done = mine?.askId === ask.id ? mine : null;
  if (done) {
    const verdict = ask.show ? done.correct : null;
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center">
        <span className="text-6xl" aria-hidden="true">
          {verdict === true ? "🎉" : verdict === false ? "💪" : "✅"}
        </span>
        <p className="text-xl font-bold">
          {verdict === true
            ? t("Right! +1 ⭐")
            : verdict === false
              ? t("Not this time — keep going!")
              : t("Answer sent")}
        </p>
        <p className="text-sm text-muted">
          {t("Your answer")}: {done.choice !== null ? ask.options[done.choice] : done.text}
        </p>
        {verdict === false && ask.kind === "choice" && ask.correct !== null ? (
          <p className="text-sm">✔ {ask.options[ask.correct]}</p>
        ) : null}
        {verdict === false && ask.kind === "text" && ask.answers.length ? (
          <p className="text-sm">✔ {ask.answers.join(" / ")}</p>
        ) : null}
      </div>
    );
  }
  if (!ask.open)
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center">
        <span className="text-6xl" aria-hidden="true">
          ⏹
        </span>
        <p className="text-lg font-semibold">{t("Answers closed")}</p>
      </div>
    );
  return (
    <div className="space-y-4">
      {ask.image ? (
        <img src={ask.image} alt="" className="mx-auto max-h-40 rounded-2xl object-contain" />
      ) : null}
      <p className="text-center text-xl font-bold">{ask.prompt}</p>
      {ask.kind === "choice" ? (
        <div className="grid gap-3">
          {ask.options.map((o, i) => (
            <button
              key={i}
              type="button"
              disabled={busy}
              onClick={() => onAnswer({ choice: i })}
              className="text-left active:scale-[0.98]"
              aria-label={`${LETTERS[i]}. ${o}`}
            >
              <OptionTile i={i} label={o} />
            </button>
          ))}
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) onAnswer({ text: text.trim() });
          }}
        >
          <input
            aria-label={t("Your answer")}
            className="w-full rounded-2xl border border-border bg-surface px-4 py-4 text-center text-2xl"
            value={text}
            maxLength={200}
            autoComplete="off"
            autoCapitalize="off"
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" className="w-full !py-4 text-lg" disabled={busy || !text.trim()}>
            {t("Send")}
          </Button>
        </form>
      )}
    </div>
  );
}

const QUICK: { label: string; draft: () => AskDraft }[] = [
  {
    label: "A / B / C / D",
    draft: () => ({
      kind: "choice",
      prompt: "",
      options: ["A", "B", "C", "D"],
      correct: null,
      answers: [],
      image: null,
    }),
  },
  {
    label: "True / False",
    draft: () => ({
      kind: "choice",
      prompt: "",
      options: ["True", "False"],
      correct: null,
      answers: [],
      image: null,
    }),
  },
  {
    label: "How do you feel?",
    draft: () => ({
      kind: "choice",
      prompt: "How do you feel about this lesson?",
      options: ["😀", "🙂", "😐", "😕"],
      correct: null,
      answers: [],
      image: null,
    }),
  },
  {
    label: "Short answer",
    draft: () => ({
      kind: "text",
      prompt: "",
      options: [],
      correct: null,
      answers: [],
      image: null,
    }),
  },
];

/** The remote's "Ask" tool. */
export function AskControls({
  id,
  ask,
  tally,
  fromSlide,
  roster,
}: {
  id: string;
  ask: LiveAsk | null | undefined;
  tally: LiveTally | null | undefined;
  fromSlide: AskDraft | null;
  roster: { id: string; name: string }[];
}) {
  const t = useT();
  const s = useSignedIn();
  const [draft, setDraft] = useState<AskDraft | null>(null);
  const [accepted, setAccepted] = useState("");
  const send = (body: Parameters<typeof platformApi.liveAsk>[2]) =>
    void platformApi.liveAsk(s, id, body);
  const open = (d: AskDraft) => {
    send({ action: "open", ...d });
    setDraft(null);
    setAccepted("");
  };
  if (ask) {
    const n = tally?.askId === ask.id ? tally.answered : 0;
    const waiting = roster.filter((r) => !(tally?.done ?? []).includes(r.id));
    const status = ask.show
      ? { label: "Showing the results", cls: "bg-brand-weak text-brand-ink", icon: "chart" }
      : ask.open
        ? { label: "Taking answers", cls: "bg-success-weak text-success-ink", icon: "unlock" }
        : { label: "Answers closed", cls: "bg-surface-2 text-muted", icon: "lock" };
    return (
      <div className="space-y-3">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 font-semibold">
            {ask.prompt || t(ask.kind === "text" ? "Short answer" : "Quick question")}
          </p>
          <span
            role="status"
            className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${status.cls}`}
          >
            {ask.open && !ask.show ? (
              <span className="h-2 w-2 animate-pulse rounded-full bg-success" aria-hidden="true" />
            ) : (
              <LiveIcon name={status.icon} className="h-3.5 w-3.5" />
            )}
            {t(status.label)}
          </span>
        </div>
        <div className="h-3 overflow-hidden rounded-full bg-surface-2">
          <div
            data-tone={0}
            className="ogc-tone ogc-tone-solid h-full rounded-full"
            style={{ width: `${(n / Math.max(1, roster.length)) * 100}%` }}
          />
        </div>
        <p className="text-sm">
          {t("{n}/{total} answered", { n, total: roster.length })}
          {tally && (ask.correct !== null || ask.answers.length)
            ? ` · ✔ ${t("{n} right", { n: tally.correctCount })}`
            : ""}
        </p>
        {waiting.length ? (
          <div className="space-y-1">
            <p className="text-xs text-muted">{t("Still to answer")}:</p>
            <div className="flex flex-wrap gap-1.5">
              {waiting.map((w) => (
                <span
                  key={w.id}
                  className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs"
                >
                  {w.name}
                </span>
              ))}
            </div>
          </div>
        ) : roster.length ? (
          <p className="text-xs font-semibold text-success-ink">✔ {t("Everyone has answered")}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {ask.open ? (
            <>
              <Button variant="ghost" onClick={() => send({ action: "close" })}>
                <LiveIcon name="lock" className="mr-1.5 inline h-4 w-4 align-[-2px]" />
                {t("Close answers")}
              </Button>
              <Button onClick={() => send({ action: "show", show: true })}>
                <LiveIcon name="chart" className="mr-1.5 inline h-4 w-4 align-[-2px]" />
                {t("Close and show results")}
              </Button>
            </>
          ) : ask.show ? (
            <Button variant="ghost" onClick={() => send({ action: "show", show: false })}>
              {t("Hide results")}
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => send({ action: "reopen" })}>
                <LiveIcon name="unlock" className="mr-1.5 inline h-4 w-4 align-[-2px]" />
                {t("Reopen answers")}
              </Button>
              <Button onClick={() => send({ action: "show", show: true })}>
                <LiveIcon name="chart" className="mr-1.5 inline h-4 w-4 align-[-2px]" />
                {t("Show results")}
              </Button>
            </>
          )}
          <Button variant="ghost" onClick={() => send({ action: "clear" })}>
            <LiveIcon name="back" className="mr-1.5 inline h-4 w-4 align-[-2px]" />
            {t("Back to the slide")}
          </Button>
        </div>
        <p className="text-xs text-muted">{t("A right answer gives the learner 1 ⭐ (XP).")}</p>
      </div>
    );
  }
  if (draft) {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          open({
            ...draft,
            answers:
              draft.kind === "text"
                ? accepted
                    .split("/")
                    .map((x) => x.trim())
                    .filter(Boolean)
                : [],
          });
        }}
      >
        <label className="block text-sm">
          <span className="text-xs text-muted">
            {t("Question (optional — you can just say it)")}
          </span>
          <input
            className="mt-1 w-full rounded-ogc border border-border bg-surface px-3 py-2"
            maxLength={300}
            value={draft.prompt}
            onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
          />
        </label>
        {draft.kind === "choice" ? (
          <div className="space-y-1">
            <span className="text-xs text-muted">
              {t("Tap the right answer (or none for a poll)")}
            </span>
            <div className="flex flex-wrap gap-2">
              {draft.options.map((o, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={draft.correct === i}
                  onClick={() => setDraft({ ...draft, correct: draft.correct === i ? null : i })}
                  className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${draft.correct === i ? "border-success bg-success-weak" : "border-border bg-surface"}`}
                >
                  {t(o)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <label className="block text-sm">
            <span className="text-xs text-muted">
              {t("Accepted answers, separated by / (empty = not scored)")}
            </span>
            <input
              className="mt-1 w-full rounded-ogc border border-border bg-surface px-3 py-2"
              maxLength={400}
              value={accepted}
              onChange={(e) => setAccepted(e.target.value)}
            />
          </label>
        )}
        <div className="flex gap-2">
          <Button type="submit">
            <LiveIcon name="ask" className="mr-1.5 inline h-4 w-4 align-[-2px]" />
            {t("Ask the class")}
          </Button>
          <Button variant="ghost" onClick={() => setDraft(null)}>
            {t("Cancel")}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="space-y-3">
      {fromSlide ? (
        <Button className="w-full !py-3" onClick={() => open(fromSlide)}>
          <LiveIcon name="ask" className="mr-1.5 inline h-5 w-5 align-[-4px]" />
          {t("Ask this slide's question")}
        </Button>
      ) : (
        <p className="text-xs text-muted">
          {t("This slide has no question — use a quick question.")}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {QUICK.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => {
              const d = q.draft();
              setDraft({
                ...d,
                prompt: d.prompt ? t(d.prompt) : "",
                options: d.options.map((o) => (o === "True" || o === "False" ? t(o) : o)),
              });
            }}
            className="rounded-ogc border border-border bg-surface px-3 py-2.5 text-sm font-semibold hover:bg-surface-2"
          >
            {t(q.label)}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted">
        {t("Learners answer on their phone (scan the QR on the board) or on the class device.")}
      </p>
    </div>
  );
}

/** The learner's home: a class running live now → one tap to join. */
export function LiveNowBanner() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["my-live", s.principalId],
    queryFn: () => platformApi.myLive(s),
    refetchInterval: 20_000,
    enabled: s.role === "learner",
  });
  const live = q.data ?? [];
  if (!live.length) return null;
  return (
    <div className="space-y-2">
      {live.map((c) => (
        <Link
          key={c.id}
          to={`/live/${c.id}/join`}
          className="flex items-center gap-3 rounded-ogc-lg border border-danger bg-danger-weak px-4 py-3 shadow-sm hover:opacity-90"
        >
          <span className="relative flex h-3 w-3" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-60" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-danger" />
          </span>
          <span className="flex-1 font-semibold">
            {t("{name} is live now", { name: c.className })}
          </span>
          <span className="rounded-full bg-danger px-3 py-1 text-sm font-semibold text-white">
            {t("Join")}
          </span>
        </Link>
      ))}
    </div>
  );
}
