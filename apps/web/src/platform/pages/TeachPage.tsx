// TM-1 (owner 23/12, OGC-ADR-077): Teaching Mode. /teach picks the class and lesson;
// /live/:id/screen is the projector (full screen, no app chrome); /live/:id/remote is the
// teacher's phone. Both follow one state through a long poll.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DisplayRole, LivePulse, LiveState, LiveTally, LiveView } from "@ogc/contracts";
import { Button, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { VietQr } from "../../ui/VietQr";
import { useI18n, useT } from "../../i18n";
import { formatCenterDateTime } from "../../lib/centerTime";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { Avatar } from "../avatars";
import { askFromSlide, liveSlides, teacherNote } from "../live/slides";
import { AnswerPad, AskBoard, AskControls, joinUrl } from "../live/ask";
import { LiveIcon } from "../live/icons";
import { chime, saveSoundPref, soundPref, tick, timerSound, unlockSound } from "../live/sound";
import { SlideView } from "../live/SlideView";
import { MarkSheet } from "./AttendancePage";

// ── the shared live state ──────────────────────────────────────────────────────────────────
/** Follow a live lesson by long poll from `from` (null = not yet loaded). */
export function usePulse(id: string, from: number | null, on: (p: LivePulse) => void): boolean {
  const s = useSignedIn();
  const cb = useRef(on);
  cb.current = on;
  // TM-4: a dropped network is retried quietly; the screens say "reconnecting" meanwhile
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (from === null) return;
    let live = true;
    let version = from;
    (async () => {
      while (live) {
        try {
          const p = await platformApi.livePulse(s, id, version);
          if (!live) return;
          setOffline(false);
          if (p.version > version || p.ended) {
            version = p.version;
            cb.current(p);
          }
          if (p.ended) return;
        } catch {
          if (live) setOffline(true);
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [from, id, s]);
  return offline;
}

function useLive(id: string) {
  const s = useSignedIn();
  const base = useQuery({
    queryKey: ["live", id],
    queryFn: () => platformApi.live(s, id),
    staleTime: Infinity,
  });
  const [state, setState] = useState<LiveState | null>(null);
  const [stars, setStars] = useState<Record<string, number>>({});
  const [ended, setEnded] = useState(false);
  const [tally, setTally] = useState<LiveTally | null>(null);
  useEffect(() => {
    if (!base.data) return;
    setState(base.data.state);
    setStars(base.data.stars);
    setEnded(!!base.data.endedAt);
  }, [base.data]);
  // the first pulse comes at once (after=-1): it carries the tally
  const offline = usePulse(id, base.data ? -1 : null, (p) => {
    setState(p.state);
    setStars(p.stars);
    setTally(p.tally ?? null);
    if (p.ended) setEnded(true);
  });
  const send = useCallback(
    (patch: Partial<LiveState>) => {
      setState((x) => (x ? { ...x, ...patch } : x)); // at once on this screen
      void platformApi.liveState(s, id, patch);
    },
    [id, s],
  );
  return { base, view: base.data ?? null, state, stars, ended, send, tally, offline };
}

function leftOf(timer: LiveState["timer"], now: number): number | null {
  if (!timer) return null;
  if (timer.pausedLeft !== null) return timer.pausedLeft;
  if (!timer.endsAt) return null;
  return Math.max(0, Math.round((Date.parse(timer.endsAt) - now) / 1000));
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
function useNow(ms = 500) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

// ── /teach ─────────────────────────────────────────────────────────────────────────────────
export function TeachPage() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["live-classes"], queryFn: () => platformApi.liveClasses(s) });
  const [lesson, setLesson] = useState<Record<string, number>>({});
  const start = useMutation({
    mutationFn: (x: { classId: string; lesson?: number }) =>
      platformApi.startLive(s, x.classId, x.lesson),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["live-classes"] });
      if (r.ok) nav(`/live/${r.id}`);
    },
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load your classes." onRetry={() => void q.refetch()} />;
  return (
    <section className="space-y-5">
      <PageHeader
        title="Teaching mode"
        subtitle={t(
          "Teach a lesson in class: the projector shows the slide, your phone is the remote.",
        )}
      />
      {!q.data.length ? <EmptyState title="No class to teach yet" /> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {q.data.map((c, i) => {
          const pick = lesson[c.classId] ?? c.last?.lesson ?? 0;
          return (
            <article
              key={c.classId}
              data-tone={i % 4}
              className="ogc-tone overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
            >
              <header className="ogc-tone-head relative isolate flex items-center gap-3 p-4">
                <span
                  className="ogc-tone-solid inline-flex h-11 w-11 items-center justify-center rounded-xl text-xl"
                  aria-hidden="true"
                >
                  🎓
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold">{c.className}</p>
                  <p className="truncate text-xs text-muted">
                    {c.centerName} · {t("{n} learners", { n: c.learners })}
                    {c.session
                      ? ` · ${t("today")} ${formatCenterDateTime(c.session.at, locale)}`
                      : ""}
                  </p>
                </div>
                {c.open ? (
                  <span className="rounded-full bg-danger px-2.5 py-0.5 text-xs font-semibold text-white">
                    ● {t("Live")}
                  </span>
                ) : null}
              </header>
              <div className="space-y-3 p-4 pt-3 text-sm">
                {c.course ? (
                  <>
                    <p>
                      📘 <span className="font-semibold">{c.course.title}</span>
                    </p>
                    <label className="block">
                      <span className="text-xs text-muted">{t("Lesson")}</span>
                      <select
                        className="mt-1 w-full rounded-ogc border border-border bg-surface px-3 py-2"
                        value={pick}
                        onChange={(e) =>
                          setLesson((x) => ({ ...x, [c.classId]: Number(e.target.value) }))
                        }
                        disabled={!!c.open}
                      >
                        {c.course.lessons.map((l, n) => (
                          <option key={l.id} value={n}>
                            {n + 1}. {l.title}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <p className="text-muted">
                    {t("No course linked to this class — the class tools still work.")}
                  </p>
                )}
                {c.last ? (
                  <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs">
                    ⏮{" "}
                    {t("Last time: {lesson}, slide {n}", {
                      lesson: c.last.lessonTitle || "—",
                      n: c.last.slide + 1,
                    })}
                    {c.last.notes ? (
                      <span className="block text-muted">“{c.last.notes}”</span>
                    ) : null}
                  </p>
                ) : null}
                <Button
                  disabled={start.isPending}
                  onClick={() =>
                    c.open
                      ? nav(`/live/${c.open}`)
                      : start.mutate({ classId: c.classId, ...(c.course ? { lesson: pick } : {}) })
                  }
                >
                  {t(c.open ? "Continue the live lesson" : "Start teaching")}
                </Button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

// ── /live/:id — choose this device's role ──────────────────────────────────────────────────
export function LiveLaunchPage() {
  const t = useT();
  const id = useParams().id ?? "";
  const { view } = useLive(id);
  const remote = `${window.location.origin}/live/${id}/remote`;
  if (!view) return <Spinner label="Loading" />;
  return (
    <section className="space-y-5">
      <PageHeader title={view.className} subtitle={view.course?.title ?? t("Teaching mode")} />
      <div className="grid gap-4 md:grid-cols-2">
        <Link
          to={`/live/${id}/screen`}
          className="flex flex-col items-center gap-3 rounded-ogc-lg border border-border bg-surface p-6 text-center shadow-sm hover:bg-surface-2"
        >
          <span className="text-5xl">📽️</span>
          <span className="text-lg font-semibold">{t("This is the projector")}</span>
          <span className="text-sm text-muted">
            {t(
              "Full screen for the class (F). No phone? Move the mouse for the controls, or use the keyboard: ← → slides, R answer, B hide screen, Q join QR.",
            )}
          </span>
        </Link>
        <div className="flex flex-col items-center gap-3 rounded-ogc-lg border border-border bg-surface p-6 text-center shadow-sm">
          <span className="text-lg font-semibold">📱 {t("Your phone is the remote")}</span>
          <VietQr
            payload={remote}
            label={t("Open the remote on your phone")}
            className="h-44 w-44"
          />
          <span className="text-sm text-muted">
            {t("Scan with your phone (signed in with your account), or open the remote here.")}
          </span>
          <Link
            to={`/live/${id}/remote`}
            className="rounded-full border border-border px-4 py-1.5 text-sm font-semibold hover:bg-surface-2"
          >
            {t("Open the remote here")}
          </Link>
        </div>
        <Link
          to={`/live/${id}/device`}
          className="flex items-center gap-4 rounded-ogc-lg border border-border bg-surface p-5 shadow-sm hover:bg-surface-2 md:col-span-2"
        >
          <span className="text-4xl">📲</span>
          <span>
            <span className="block font-semibold">{t("This is the class device")}</span>
            <span className="block text-sm text-muted">
              {t(
                "A shared tablet: learners tap their name and answer. Learners with their own account scan the QR on the board instead.",
              )}
            </span>
          </span>
        </Link>
      </div>
    </section>
  );
}

// ── /live/:id/screen — the projector ───────────────────────────────────────────────────────
export function LiveScreenPage() {
  const id = useParams().id ?? "";
  const { view, state, ended, tally, send, stars, offline } = useLive(id);
  if (!view || !state) return <Spinner label="Loading" />;
  return (
    <LiveStage
      id={id}
      view={view}
      state={state}
      ended={ended}
      tally={tally}
      send={send}
      stars={stars}
      offline={offline}
    />
  );
}

/**
 * What a screen of the live lesson shows. The projector passes `send` (it may be driven from the
 * computer); a paired screen (TM-3) passes none, and a `role` other than the slides.
 */
export function LiveStage({
  id,
  view,
  state,
  ended,
  tally,
  send,
  role = "slides",
  label,
  stars,
  offline = false,
}: {
  stars?: Record<string, number>;
  /** TM-4: the screen lost the server for a moment and is retrying */
  offline?: boolean;
  id: string;
  view: Pick<LiveView, "className" | "lessons" | "roster">;
  state: LiveState;
  ended: boolean;
  tally: LiveTally | null | undefined;
  send?: (patch: Partial<LiveState>) => void;
  role?: DisplayRole;
  label?: string;
}) {
  const t = useT();
  const now = useNow(250);
  const drive = send ?? (() => undefined);
  // TM-4: the timer's sound — on by default on the projector, off on other screens until tapped
  const [sound, setSound] = useState(() => soundPref(!!send));
  const prevLeft = useRef<number | null>(null);
  const leftNow = leftOf(state.timer, now);
  useEffect(() => {
    const what = timerSound(prevLeft.current, leftNow);
    prevLeft.current = leftNow;
    if (!sound || !what) return;
    if (what === "tick") tick();
    else chime();
  }, [leftNow, sound]);
  const box = useRef<HTMLDivElement>(null);
  const [spin, setSpin] = useState<string | null>(null);
  // TM-1b: the projector can be driven from the computer itself — keyboard, presenter clicker
  // (it sends PageDown/PageUp/arrows/B) or the mouse bar — when the phone is not at hand.
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const k = e.key;
    if ((k === " " || k === "Enter") && e.target instanceof HTMLButtonElement) return;
    if (k.toLowerCase() === "f") {
      void box.current?.requestFullscreen?.().catch(() => undefined);
      return;
    }
    if (!send || ended) return;
    const n = liveSlides(view.lessons[state.lesson]).length;
    const go = (to: number) => send({ slide: Math.max(0, Math.min(n - 1, to)), reveal: false });
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(k)) go(state.slide + 1);
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) go(state.slide - 1);
    else if (k.toLowerCase() === "r") send({ reveal: !state.reveal });
    else if (k.toLowerCase() === "b" || k === ".") send({ blank: !state.blank });
    else if (k.toLowerCase() === "q") send({ join: !state.join });
    else if (k === "Escape" && (state.pick || state.join)) send({ pick: null, join: false });
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
  // the name picker: run through names, land on the pick. Keyed by the pick's time: every
  // pulse brings a new state object, and the spin must not restart or freeze on it.
  const pickAt = state?.pick?.at ?? null;
  const names = useMemo(() => view?.roster.map((r) => r.name) ?? [], [view]);
  useEffect(() => {
    if (!pickAt) return;
    if (Date.now() - Date.parse(pickAt) > 8000) return;
    let i = 0;
    const tick = setInterval(() => {
      setSpin(names[i++ % Math.max(1, names.length)] ?? null);
      if (i > 14) {
        clearInterval(tick);
        setSpin(null);
      }
    }, 90);
    return () => {
      clearInterval(tick);
      setSpin(null);
    };
  }, [pickAt, names]);
  const lesson = view.lessons[state.lesson];
  const slides = liveSlides(lesson);
  const slide = slides[Math.min(state.slide, slides.length - 1)]!;
  const left = leftOf(state.timer, now);
  const pickShown = state.pick && now - Date.parse(state.pick.at) < 15000;
  const cheerShown = state.cheer && now - Date.parse(state.cheer.at) < 5000;
  return (
    <div ref={box} className="fixed inset-0 z-[200] flex flex-col bg-bg text-fg">
      <header className="flex items-center gap-3 border-b border-border bg-surface px-[2vw] py-2 text-sm">
        <span className="font-semibold">{view.className}</span>
        {label ? (
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs">{label}</span>
        ) : null}
        <span className="truncate text-muted">{lesson?.title ?? ""}</span>
        <span className="flex-1" />
        {offline ? (
          <span
            role="status"
            className="rounded-full bg-amber-weak px-3 py-1 text-xs font-semibold text-amber-ink"
          >
            {t("Reconnecting…")}
          </span>
        ) : null}
        <button
          type="button"
          aria-pressed={sound}
          aria-label={t(sound ? "Sound on" : "Sound off")}
          className="rounded-full border border-border px-2.5 py-1 text-xs hover:bg-surface-2"
          onClick={() => {
            unlockSound();
            setSound(!sound);
            saveSoundPref(!sound);
          }}
        >
          {sound ? "🔊" : "🔇"}
        </button>
        <span className="text-muted">
          {Math.min(state.slide, slides.length - 1) + 1}/{slides.length}
        </span>
        <button
          type="button"
          className="rounded-full border border-border px-3 py-1 text-xs hover:bg-surface-2"
          onClick={() => void box.current?.requestFullscreen?.().catch(() => undefined)}
        >
          ⛶ {t("Full screen")}
        </button>
      </header>
      <main className="relative min-h-0 flex-1 overflow-hidden">
        {ended ? (
          <div className="flex h-full flex-col items-center justify-center gap-8">
            <p className="text-[clamp(1.5rem,4vw,3rem)] font-brand font-bold">
              {t("Lesson ended — thank you!")} 👋
            </p>
            {send ? (
              // the teacher's own projector: back to OGC (other screens wait for a new code)
              <div className="flex flex-wrap justify-center gap-3">
                <Link
                  to="/teach"
                  onClick={leaveFullscreen}
                  className="rounded-full bg-brand px-6 py-3 font-semibold text-brand-fg shadow-lg hover:brightness-105"
                >
                  {t("Back to Teaching mode")}
                </Link>
                <Link
                  to="/"
                  onClick={leaveFullscreen}
                  className="rounded-full border border-border bg-surface px-6 py-3 font-semibold hover:bg-surface-2"
                >
                  {t("OGC home")}
                </Link>
              </div>
            ) : null}
          </div>
        ) : state.blank ? (
          <div className="flex h-full items-center justify-center text-[clamp(1.5rem,5vw,4rem)] font-brand font-bold text-muted">
            {view.className}
          </div>
        ) : role === "board" ? (
          <BoardStage view={view} stars={stars ?? {}} left={left} />
        ) : role === "answers" ? (
          state.ask ? (
            <AskBoard id={id} ask={state.ask} tally={tally} />
          ) : (
            <JoinStage id={id} />
          )
        ) : state.ask ? (
          <AskBoard id={id} ask={state.ask} tally={tally} />
        ) : (
          <SlideView slide={slide} reveal={state.reveal} className="mx-auto max-w-[92vw]" />
        )}
        {state.join && !ended && role !== "answers" ? (
          <div
            className="absolute inset-0 flex items-center justify-center bg-black/40"
            onClick={() => drive({ join: false })}
          >
            <div className="flex flex-col items-center gap-4 rounded-[2rem] bg-surface px-[5vw] py-[4vh] text-center shadow-2xl">
              <p className="font-brand text-[clamp(1.6rem,4vw,3.4rem)] font-bold">
                📱 {t("Join the class")}
              </p>
              <VietQr
                payload={joinUrl(id)}
                label={t("Join the class")}
                className="h-[46vh] w-[46vh]"
              />
              <p className="text-[clamp(1rem,1.8vw,1.5rem)] text-muted">
                {t("Scan with your phone and sign in with your own account.")}
              </p>
            </div>
          </div>
        ) : null}
        {left !== null && role !== "board" ? (
          <div
            className={`absolute right-[2vw] top-[2vh] rounded-3xl px-6 py-3 font-brand text-[clamp(2rem,6vw,5rem)] font-bold tabular-nums shadow-xl ${
              left <= 10 ? "bg-danger text-white" : "bg-surface"
            }`}
            aria-label={t("Timer")}
          >
            {left === 0 ? "⏰" : mmss(left)}
          </div>
        ) : null}
        {state.pick && (spin || pickShown) ? (
          <div
            className="absolute inset-0 flex items-center justify-center bg-black/40"
            onClick={() => drive({ pick: null })}
          >
            <div className="flex flex-col items-center gap-4 rounded-[2rem] bg-surface px-[6vw] py-[5vh] shadow-2xl">
              {!spin && state.pick ? (
                <span
                  className="flex h-36 w-36 items-center justify-center rounded-full bg-brand-weak font-brand text-6xl font-bold text-brand-ink"
                  aria-hidden="true"
                >
                  {state.pick.name.trim().charAt(0).toUpperCase()}
                </span>
              ) : (
                <span className="text-7xl">🎲</span>
              )}
              <p className="font-brand text-[clamp(2.4rem,7vw,6rem)] font-bold">
                {spin ?? state.pick?.name}
              </p>
            </div>
          </div>
        ) : null}
        {!ended && send && "id" in view ? (
          <ScreenControls
            id={id}
            view={view as LiveView}
            state={state}
            slides={slides.length}
            send={send}
          />
        ) : null}
        {cheerShown && state.cheer ? (
          <div className="absolute bottom-[4vh] left-1/2 -translate-x-1/2 rounded-full bg-amber px-8 py-4 text-center font-brand text-[clamp(1.4rem,3.5vw,3rem)] font-bold text-white shadow-2xl">
            {"⭐".repeat(state.cheer.points)} {state.cheer.names.join(", ")}
          </div>
        ) : null}
      </main>
    </div>
  );
}

const ROLE_LABEL: Record<DisplayRole, { label: string; hint: string }> = {
  slides: { label: "Slides", hint: "What the projector shows" },
  board: {
    label: "Stars & timer",
    hint: "The stars of the lesson, the timer and the picked name, big",
  },
  answers: {
    label: "QR & answers",
    hint: "The join QR, then the class's answers to each question",
  },
};

/** TM-3: pair another screen with its 6-digit code, and see / remove the screens paired. */
function ScreensTool({ id }: { id: string }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["live-displays", id],
    queryFn: () => platformApi.liveDisplays(s, id),
  });
  const [code, setCode] = useState("");
  const [role, setRole] = useState<DisplayRole>("slides");
  const [label, setLabel] = useState("");
  const pair = useMutation({
    mutationFn: () => platformApi.pairDisplay(s, id, code.replace(/\D/g, ""), role, label),
    onSuccess: (r) => {
      if (r.ok) {
        setCode("");
        setLabel("");
      }
      void qc.invalidateQueries({ queryKey: ["live-displays", id] });
    },
  });
  const remove = useMutation({
    mutationFn: (did: string) => platformApi.removeDisplay(s, id, did),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["live-displays", id] }),
  });
  const origin = typeof window !== "undefined" ? window.location.host : "app.ogc.eduos.vn";
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {t(
          "On the other screen (a TV, a computer, a parent's laptop), open {url} — it shows a 6-digit code.",
          {
            url: `${origin}/display`,
          },
        )}
      </p>
      <form
        className="space-y-3 rounded-ogc-lg border border-border bg-surface p-3"
        onSubmit={(e) => {
          e.preventDefault();
          pair.mutate();
        }}
      >
        <input
          aria-label={t("Pairing code")}
          inputMode="numeric"
          placeholder="123 456"
          maxLength={7}
          className="w-full rounded-2xl border border-border bg-surface px-4 py-3 text-center font-brand text-3xl tracking-[0.3em] tabular-nums"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <div className="grid gap-2">
          {(Object.keys(ROLE_LABEL) as DisplayRole[]).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={role === r}
              onClick={() => setRole(r)}
              className={`rounded-2xl border px-3 py-2 text-left text-sm ${role === r ? "border-brand bg-brand-weak" : "border-border bg-surface"}`}
            >
              <span className="block font-semibold">{t(ROLE_LABEL[r].label)}</span>
              <span className="block text-xs text-muted">{t(ROLE_LABEL[r].hint)}</span>
            </button>
          ))}
        </div>
        <input
          aria-label={t("Name of this screen (optional)")}
          placeholder={t("Name of this screen (optional)")}
          maxLength={40}
          className="w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <Button
          type="submit"
          className="w-full"
          disabled={pair.isPending || code.replace(/\D/g, "").length !== 6}
        >
          {t("Connect the screen")}
        </Button>
        {pair.data && !pair.data.ok ? (
          <p role="alert" className="text-sm text-danger">
            {t(
              pair.data.reason === "wrong_code"
                ? "This code is wrong or has expired."
                : pair.data.reason,
            )}
          </p>
        ) : null}
        {pair.data?.ok ? <p className="text-sm text-success-ink">✔ {t("Connected")}</p> : null}
      </form>
      <div className="space-y-2">
        <p className="text-sm font-semibold">{t("Screens following this lesson")}</p>
        {!list.data?.length ? (
          <p className="text-xs text-muted">{t("Only this phone and the projector so far.")}</p>
        ) : (
          list.data.map((d, i) => (
            <div
              key={d.id}
              className="flex items-center gap-2 rounded-2xl border border-border bg-surface px-3 py-2 text-sm"
            >
              <LiveIcon name="screen" className="h-4 w-4" />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-semibold">{d.label || t("Screen {n}", { n: i + 1 })}</span>
                <span className="text-muted"> · {t(ROLE_LABEL[d.role].label)}</span>
              </span>
              <button
                type="button"
                className="rounded-full px-2 py-1 text-xs font-semibold text-danger hover:bg-danger-weak"
                onClick={() => remove.mutate(d.id)}
              >
                {t("Remove")}
              </button>
            </div>
          ))
        )}
        <p className="text-xs text-muted">
          {t(
            "Screens stop following when the lesson ends. A screen shows what the projector shows, learners' names included — pair only screens you trust.",
          )}
        </p>
      </div>
    </div>
  );
}

function leaveFullscreen() {
  if (typeof document !== "undefined" && document.fullscreenElement)
    void document.exitFullscreen?.().catch(() => undefined);
}

/** TM-3 board: the stars of the lesson, biggest first (the timer and the name come on top). */
function BoardStage({
  view,
  stars,
  left,
}: {
  view: Pick<LiveView, "roster">;
  stars: Record<string, number>;
  left: number | null;
}) {
  const t = useT();
  const rows = view.roster
    .map((r) => ({ ...r, n: stars[r.id] ?? 0 }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const top = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="flex h-full flex-col px-[4vw] py-[3vh]">
      <div className="flex items-center gap-4">
        <h2 className="flex-1 font-brand text-[clamp(1.6rem,3.5vw,3rem)] font-bold">
          ⭐ {t("Stars this lesson")}
        </h2>
        {left !== null ? (
          <span
            className={`rounded-3xl px-6 py-2 font-brand text-[clamp(2rem,6vw,5rem)] font-bold tabular-nums shadow-xl ${left <= 10 ? "bg-danger text-white" : "bg-surface"}`}
            aria-label={t("Timer")}
          >
            {left === 0 ? "⏰" : mmss(left)}
          </span>
        ) : null}
      </div>
      <ol className="mt-[2vh] grid flex-1 content-start gap-[1.2vh] md:grid-cols-2">
        {rows.map((r, i) => (
          <li
            key={r.id}
            className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-[1.2vh] shadow-sm"
          >
            <span className="w-8 text-center font-brand text-[clamp(1rem,2vw,1.8rem)] font-bold text-muted">
              {i < 3 && r.n ? ["🥇", "🥈", "🥉"][i] : i + 1}
            </span>
            <span className="min-w-0 flex-1 truncate font-brand text-[clamp(1.1rem,2.4vw,2.2rem)] font-bold">
              {r.name}
            </span>
            <span className="h-3 w-[22%] overflow-hidden rounded-full bg-surface-2">
              <span
                className="block h-full rounded-full bg-amber"
                style={{ width: `${(r.n / top) * 100}%` }}
              />
            </span>
            <span className="w-16 text-right font-brand text-[clamp(1.1rem,2.4vw,2.2rem)] font-bold tabular-nums">
              {r.n}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** TM-3 answers screen with no question open: the join QR, big. */
function JoinStage({ id }: { id: string }) {
  const t = useT();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <p className="font-brand text-[clamp(1.6rem,4vw,3.4rem)] font-bold">
        📱 {t("Join the class")}
      </p>
      <VietQr payload={joinUrl(id)} label={t("Join the class")} className="h-[50vh] w-[50vh]" />
      <p className="text-[clamp(1rem,1.8vw,1.5rem)] text-muted">
        {t("Questions appear here when your teacher asks one.")}
      </p>
    </div>
  );
}

/** TM-1b: a bar at the bottom of the projector for the mouse; it shows when the mouse moves. */
function ScreenControls({
  id,
  view,
  state,
  slides,
  send,
}: {
  id: string;
  view: LiveView;
  state: LiveState;
  slides: number;
  send: (patch: Partial<LiveState>) => void;
}) {
  const t = useT();
  const s = useSignedIn();
  const [shown, setShown] = useState(true);
  const [hover, setHover] = useState(false);
  const [menu, setMenu] = useState<"timer" | null>(null);
  const picked = useRef<string[]>([]);
  const idle = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const wake = () => {
      setShown(true);
      clearTimeout(idle.current);
      idle.current = setTimeout(() => setShown(false), 3000);
    };
    wake();
    window.addEventListener("mousemove", wake);
    return () => {
      window.removeEventListener("mousemove", wake);
      clearTimeout(idle.current);
    };
  }, []);
  const cur = Math.min(state.slide, slides - 1);
  const go = (to: number) => send({ slide: Math.max(0, Math.min(slides - 1, to)), reveal: false });
  const ask = state.ask;
  const slideAsk = askFromSlide(liveSlides(view.lessons[state.lesson])[cur]!);
  const askApi = (body: Parameters<typeof platformApi.liveAsk>[2]) =>
    void platformApi.liveAsk(s, id, body);
  const pick = () => {
    const pool = view.roster.filter((r) => !picked.current.includes(r.id));
    const from = pool.length ? pool : view.roster;
    const who = from[Math.floor(Math.random() * from.length)];
    if (!who) return;
    picked.current = pool.length ? [...picked.current, who.id] : [who.id];
    send({ pick: { learnerId: who.id, name: who.name, at: new Date().toISOString() } });
  };
  const timer = (sec: number) => {
    send({
      timer: {
        seconds: sec,
        endsAt: new Date(Date.now() + sec * 1000).toISOString(),
        pausedLeft: null,
      },
    });
    setMenu(null);
  };
  const visible = shown || hover || menu !== null;
  const btn = (on?: boolean) =>
    `rounded-full px-3 py-2 text-sm font-semibold whitespace-nowrap ${on ? "bg-brand text-brand-fg" : "hover:bg-surface-2"}`;
  return (
    <div
      role="toolbar"
      aria-label={t("Lesson controls")}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={`absolute bottom-[2vh] left-1/2 z-10 flex w-max max-w-[96vw] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-full border border-border bg-surface/95 px-2 py-1.5 shadow-2xl backdrop-blur transition-opacity duration-300 ${visible ? "opacity-100" : "pointer-events-none opacity-0"}`}
    >
      <button
        type="button"
        className={btn()}
        disabled={cur === 0}
        onClick={() => go(cur - 1)}
        aria-label={t("Back")}
      >
        <LiveIcon name="prev" />
      </button>
      <span className="px-1 text-sm tabular-nums text-muted">
        {cur + 1}/{slides}
      </span>
      <button
        type="button"
        className={btn()}
        disabled={cur >= slides - 1}
        onClick={() => go(cur + 1)}
        aria-label={t("Next")}
      >
        <LiveIcon name="next" />
      </button>
      <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
      {!ask ? (
        <>
          <button
            type="button"
            className={btn(state.reveal)}
            aria-pressed={state.reveal}
            onClick={() => send({ reveal: !state.reveal })}
          >
            {t(state.reveal ? "Hide answer" : "Show answer")}
          </button>
          {slideAsk ? (
            <button
              type="button"
              className={btn()}
              onClick={() => askApi({ action: "open", ...slideAsk })}
            >
              <LiveIcon name="ask" className="mr-1 inline h-4 w-4 align-[-3px]" />
              {t("Ask the class")}
            </button>
          ) : null}
        </>
      ) : (
        <>
          {ask.open ? (
            <button type="button" className={btn()} onClick={() => askApi({ action: "close" })}>
              <LiveIcon name="lock" className="mr-1 inline h-4 w-4 align-[-3px]" />
              {t("Close answers")}
            </button>
          ) : null}
          <button
            type="button"
            className={btn(ask.show)}
            aria-pressed={ask.show}
            onClick={() => askApi({ action: "show", show: !ask.show })}
          >
            {t(ask.show ? "Hide results" : "Show results")}
          </button>
          <button type="button" className={btn()} onClick={() => askApi({ action: "clear" })}>
            <LiveIcon name="back" className="mr-1 inline h-4 w-4 align-[-3px]" />
            {t("Back to the slide")}
          </button>
        </>
      )}
      <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
      <button type="button" className={btn()} onClick={pick} disabled={!view.roster.length}>
        <LiveIcon name="dice" className="mr-1 inline h-4 w-4 align-[-3px]" />
        {t("Pick")}
      </button>
      <span className="relative">
        <button
          type="button"
          className={btn(!!state.timer)}
          aria-expanded={menu === "timer"}
          onClick={() => setMenu(menu ? null : "timer")}
        >
          <LiveIcon name="timer" className="mr-1 inline h-4 w-4 align-[-3px]" />
          {t("Timer")}
        </button>
        {menu === "timer" ? (
          <span className="absolute bottom-full left-1/2 mb-2 flex -translate-x-1/2 gap-1 rounded-full border border-border bg-surface p-1 shadow-xl">
            {[30, 60, 120, 180, 300, 600].map((sec) => (
              <button key={sec} type="button" className={btn()} onClick={() => timer(sec)}>
                {sec < 60 ? `${sec}s` : `${sec / 60}′`}
              </button>
            ))}
            {state.timer ? (
              <button
                type="button"
                className={btn()}
                onClick={() => {
                  send({ timer: null });
                  setMenu(null);
                }}
              >
                ✕
              </button>
            ) : null}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        className={btn(!!state.join)}
        aria-pressed={!!state.join}
        onClick={() => send({ join: !state.join })}
      >
        <LiveIcon name="qr" className="mr-1 inline h-4 w-4 align-[-3px]" />
        QR
      </button>
      <button
        type="button"
        className={btn(state.blank)}
        aria-pressed={state.blank}
        onClick={() => send({ blank: !state.blank })}
      >
        {t(state.blank ? "Show screen" : "Hide screen")}
      </button>
      <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />
      <button
        type="button"
        className={btn()}
        title={t("Stars, attendance, quick questions and ending the lesson")}
        onClick={() =>
          window.open(`/live/${id}/remote`, `ogc-remote-${id}`, "popup,width=440,height=860") ??
          window.location.assign(`/live/${id}/remote`)
        }
      >
        <LiveIcon name="tools" className="mr-1 inline h-4 w-4 align-[-3px]" />
        {t("All tools")}
      </button>
    </div>
  );
}

// ── /live/:id/remote — the teacher's phone ─────────────────────────────────────────────────
const TOOLS = [
  { id: "ask", label: "Ask", icon: "ask" },
  { id: "stars", label: "Stars", icon: "star" },
  { id: "pick", label: "Pick", icon: "dice" },
  { id: "timer", label: "Timer", icon: "timer" },
  { id: "attendance", label: "Attendance", icon: "attendance" },
  { id: "screens", label: "Screens", icon: "screen" },
] as const;
type Tool = (typeof TOOLS)[number]["id"];

export function LiveRemotePage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const nav = useNavigate();
  const qc = useQueryClient();
  const id = useParams().id ?? "";
  const { view, state, stars, ended, send, tally, offline } = useLive(id);
  const now = useNow(500);
  const [tool, setTool] = useState<Tool>("ask");
  const [sel, setSel] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [ending, setEnding] = useState(false);
  const [keyShown, setKeyShown] = useState(false);
  useEffect(() => {
    if (!keyShown) return;
    const h = setTimeout(() => setKeyShown(false), 6000);
    return () => clearTimeout(h);
  }, [keyShown]);
  const lessonSlides = useMemo(
    () => (view && state ? liveSlides(view.lessons[state.lesson]) : []),
    [view, state],
  );
  if (!view || !state) return <Spinner label="Loading" />;
  if (ended)
    return (
      <section className="space-y-4">
        <PageHeader title={view.className} subtitle={t("This lesson has ended.")} />
        <Link to="/teach" className="text-brand hover:underline">
          ← {t("Teaching mode")}
        </Link>
      </section>
    );
  const n = lessonSlides.length;
  const cur = Math.min(state.slide, n - 1);
  const slide = lessonSlides[cur]!;
  const note = teacherNote(slide);
  const go = (to: number) => send({ slide: Math.max(0, Math.min(n - 1, to)), reveal: false });
  const left = leftOf(state.timer, now);
  const award = async (points: number) => {
    if (!sel.length) return;
    await platformApi.liveStars(s, id, sel, points);
    setSel([]);
  };
  const pickOne = () => {
    const pool = view.roster.filter((r) => !picked.includes(r.id));
    const from = pool.length ? pool : view.roster;
    const who = from[Math.floor(Math.random() * from.length)];
    if (!who) return;
    setPicked((p) => (pool.length ? [...p, who.id] : [who.id]));
    send({ pick: { learnerId: who.id, name: who.name, at: new Date().toISOString() } });
  };
  return (
    <section className="mx-auto w-full max-w-[640px] space-y-4">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 truncate font-semibold">
            {view.className}
            <span className="rounded-full bg-danger px-2 py-0.5 text-[11px] font-semibold text-white">
              ● {t("Live")}
            </span>
            {offline ? (
              <span
                role="status"
                className="rounded-full bg-amber-weak px-2 py-0.5 text-[11px] font-semibold text-amber-ink"
              >
                {t("Reconnecting…")}
              </span>
            ) : null}
          </p>
          <p className="truncate text-xs text-muted">{view.course?.title ?? t("Teaching mode")}</p>
        </div>
        <button
          type="button"
          onClick={() => setEnding(true)}
          className="flex items-center gap-1.5 rounded-full border border-danger px-3 py-1.5 text-sm font-semibold text-danger hover:bg-danger-weak"
        >
          <LiveIcon name="flag" className="h-4 w-4" />
          {t("End")}
        </button>
      </div>
      {ending ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("End the lesson")}
          className="fixed inset-0 z-[300] flex items-end justify-center bg-black/40 p-3 sm:items-center"
          onClick={(e) => e.target === e.currentTarget && setEnding(false)}
        >
          <div className="w-full max-w-[520px] space-y-3 rounded-ogc-lg bg-surface p-4 shadow-2xl">
            <p className="text-lg font-semibold">{t("End the lesson?")}</p>
            <p className="text-sm text-muted">
              {t("The board shows the goodbye screen and learners can no longer answer.")}
            </p>
            <label className="block text-sm">
              <span className="text-xs text-muted">
                {t("Notes for next time (what was covered, homework…)")}
              </span>
              <textarea
                className="mt-1 w-full rounded-ogc border border-border bg-surface px-3 py-2"
                rows={4}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <p className="text-xs text-muted">
              {t("Next time the lesson opens where you stopped.")}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEnding(false)}>
                {t("Keep teaching")}
              </Button>
              <Button
                className="!bg-danger !text-white"
                onClick={async () => {
                  await platformApi.endLive(s, id, notes);
                  void qc.invalidateQueries({ queryKey: ["live-classes"] });
                  nav("/teach");
                }}
              >
                {t("End the lesson")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {view.lessons.length > 1 ? (
        <select
          aria-label={t("Lesson")}
          className="w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm"
          value={state.lesson}
          onChange={(e) => send({ lesson: Number(e.target.value), slide: 0, reveal: false })}
        >
          {view.lessons.map((l, i) => (
            <option key={l.id} value={i}>
              {i + 1}. {l.title}
            </option>
          ))}
        </select>
      ) : null}
      <div className="overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm">
        <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted">
          <span>{t("Slide {n} of {total}", { n: cur + 1, total: n })}</span>
          {state.blank ? (
            <span className="font-semibold text-danger">{t("Screen hidden")}</span>
          ) : null}
        </div>
        <div className="aspect-video overflow-hidden">
          <SlideView slide={slide} reveal={state.reveal} compact />
        </div>
        {note ? (
          <button
            type="button"
            aria-pressed={keyShown}
            onClick={() => setKeyShown((x) => !x)}
            className="flex w-full items-center gap-2 border-t border-border bg-success-weak px-3 py-2 text-left text-xs"
          >
            <LiveIcon name="key" className="h-4 w-4" />
            {keyShown ? (
              <span className="flex-1">{note}</span>
            ) : (
              <span className="flex-1 text-muted">
                {t("Tap to see the answer (only on your phone)")}
              </span>
            )}
            <LiveIcon name={keyShown ? "eyeOff" : "eye"} className="h-4 w-4 text-muted" />
          </button>
        ) : null}
      </div>
      <div className="grid grid-cols-[3.25rem_1fr_1fr_5.5rem] gap-2">
        <button
          type="button"
          aria-label={t("Back")}
          disabled={cur === 0}
          onClick={() => go(cur - 1)}
          className="flex items-center justify-center rounded-2xl border border-border bg-surface disabled:opacity-40"
        >
          <LiveIcon name="prev" className="h-6 w-6" />
        </button>
        <button
          type="button"
          aria-pressed={state.reveal}
          onClick={() => send({ reveal: !state.reveal })}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-2xl border px-2 py-2 text-xs font-semibold ${state.reveal ? "border-success bg-success-weak" : "border-border bg-surface"}`}
        >
          <LiveIcon name={state.reveal ? "eyeOff" : "eye"} />
          {t(state.reveal ? "Hide answer" : "Show answer")}
        </button>
        <button
          type="button"
          aria-pressed={state.blank}
          onClick={() => send({ blank: !state.blank })}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-2xl border px-2 py-2 text-xs font-semibold ${state.blank ? "border-danger bg-danger-weak text-danger" : "border-border bg-surface"}`}
        >
          <LiveIcon name={state.blank ? "screen" : "screenOff"} />
          {t(state.blank ? "Show screen" : "Hide screen")}
        </button>
        <button
          type="button"
          disabled={cur >= n - 1}
          onClick={() => go(cur + 1)}
          className="flex items-center justify-center gap-1 rounded-2xl bg-brand py-3 text-base font-semibold text-brand-fg disabled:opacity-40"
        >
          {t("Next")}
          <LiveIcon name="next" className="h-5 w-5" />
        </button>
      </div>

      <div
        role="tablist"
        className="grid grid-cols-6 gap-0.5 rounded-2xl border border-border bg-surface p-1"
      >
        {TOOLS.map((x) => (
          <button
            key={x.id}
            role="tab"
            type="button"
            aria-selected={tool === x.id}
            onClick={() => setTool(x.id)}
            className={`flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-xs ${tool === x.id ? "bg-brand-weak font-semibold text-brand-ink" : "text-muted"}`}
          >
            <LiveIcon name={x.icon} />
            {t(x.label)}
          </button>
        ))}
      </div>

      {tool === "stars" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {view.roster.map((r) => {
              const on = sel.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSel((x) => (on ? x.filter((y) => y !== r.id) : [...x, r.id]))}
                  className={`flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm ${on ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface"}`}
                >
                  <Avatar session={s} id={r.id} name={r.name} size={26} />
                  {r.name}
                  {stars[r.id] ? <span className="text-amber-ink">⭐{stars[r.id]}</span> : null}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="text-xs font-semibold text-brand hover:underline"
              onClick={() =>
                setSel(sel.length === view.roster.length ? [] : view.roster.map((r) => r.id))
              }
            >
              {t(sel.length === view.roster.length ? "Clear" : "Whole class")}
            </button>
            <span className="flex-1" />
            {[1, 2, 3].map((p) => (
              <Button
                key={p}
                variant={p === 1 ? "primary" : "ghost"}
                disabled={!sel.length}
                onClick={() => void award(p)}
              >
                +{p} ⭐
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted">{t("Each star is XP for the learner (Class star).")}</p>
        </div>
      ) : null}

      {tool === "ask" ? (
        <div className="space-y-3">
          <AskControls
            id={id}
            ask={state.ask}
            tally={tally}
            fromSlide={askFromSlide(slide)}
            roster={view.roster}
          />
          <button
            type="button"
            aria-pressed={!!state.join}
            onClick={() => send({ join: !state.join })}
            className={`flex w-full items-center justify-center gap-2 rounded-full border px-3 py-2 text-sm font-semibold ${state.join ? "border-brand bg-brand-weak" : "border-border bg-surface"}`}
          >
            <LiveIcon name="qr" className="h-4 w-4" />
            {t(state.join ? "Hide the join QR" : "Show the join QR on the board")}
          </button>
        </div>
      ) : null}

      {tool === "pick" ? (
        <div className="space-y-3 text-center">
          <Button className="!px-8 !py-4 text-lg" onClick={pickOne} disabled={!view.roster.length}>
            🎲 {t("Pick a learner")}
          </Button>
          {state.pick ? (
            <p className="text-sm">{t("On screen: {name}", { name: state.pick.name })}</p>
          ) : null}
          <p className="text-xs text-muted">
            {t("Nobody is picked twice until everyone has had a turn.")}
          </p>
          {state.pick ? (
            <button
              type="button"
              className="text-xs text-muted hover:underline"
              onClick={() => send({ pick: null })}
            >
              {t("Hide the name")}
            </button>
          ) : null}
        </div>
      ) : null}

      {tool === "timer" ? (
        <div className="space-y-3 text-center">
          <p className="font-brand text-5xl font-bold tabular-nums">
            {left === null ? "—" : mmss(left)}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {[30, 60, 120, 180, 300, 600].map((sec) => (
              <Button
                key={sec}
                variant="ghost"
                onClick={() =>
                  send({
                    timer: {
                      seconds: sec,
                      endsAt: new Date(Date.now() + sec * 1000).toISOString(),
                      pausedLeft: null,
                    },
                  })
                }
              >
                {sec < 60 ? `${sec}s` : `${sec / 60}′`}
              </Button>
            ))}
          </div>
          {state.timer ? (
            <div className="flex justify-center gap-2">
              {state.timer.pausedLeft !== null ? (
                <Button
                  onClick={() =>
                    send({
                      timer: {
                        ...state.timer!,
                        endsAt: new Date(
                          Date.now() + state.timer!.pausedLeft! * 1000,
                        ).toISOString(),
                        pausedLeft: null,
                      },
                    })
                  }
                >
                  ▶ {t("Resume")}
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  onClick={() =>
                    send({ timer: { ...state.timer!, endsAt: null, pausedLeft: left ?? 0 } })
                  }
                >
                  ⏸ {t("Pause")}
                </Button>
              )}
              <Button variant="ghost" onClick={() => send({ timer: null })}>
                ✕ {t("Stop")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {tool === "screens" ? <ScreensTool id={id} /> : null}

      {tool === "attendance" ? (
        view.sessionId ? (
          <MarkSheet
            s={
              {
                id: view.sessionId,
                classId: view.classId,
                className: view.className,
                centerName: view.centerName,
                title: "",
                at: view.startedAt,
                status: "to_mark",
                kind: "regular",
                learners: view.roster.length,
                counts: { present: 0, late: 0, absent: 0, excused: 0 },
                excusesPending: 0,
                canMark: true,
              } as Parameters<typeof MarkSheet>[0]["s"]
            }
            onDone={() => setTool("stars")}
          />
        ) : (
          <p className="text-sm text-muted">
            {t("No session of this class today — attendance is taken on scheduled sessions.")}
          </p>
        )
      ) : null}
    </section>
  );
}

// ── /live/:id/join — a learner's own device ────────────────────────────────────────────────
export function LiveJoinPage() {
  const s = useSignedIn();
  const id = useParams().id ?? "";
  const seat = useQuery({
    queryKey: ["live-seat", id],
    queryFn: () => platformApi.liveSeat(s, id),
    retry: false,
  });
  const [p, setP] = useState<LivePulse | null>(null);
  const [busy, setBusy] = useState(false);
  usePulse(id, seat.data ? -1 : null, setP);
  if (seat.isLoading) return <Spinner label="Loading" />;
  if (!seat.data)
    return (
      <EmptyState
        title="This class is not yours"
        hint="Sign in with your own learner account to answer in this class."
      />
    );
  const me = seat.data.learner;
  const answer = async (a: { choice?: number; text?: string }) => {
    if (!p?.state.ask) return;
    setBusy(true);
    try {
      await platformApi.liveAnswer(s, id, { askId: p.state.ask.id, ...a });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mx-auto max-w-md space-y-4">
      <div className="flex items-center gap-3 rounded-ogc-lg border border-border bg-surface p-3 shadow-sm">
        <Avatar session={s} id={me.id} name={me.name} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{me.name}</p>
          <p className="truncate text-xs text-muted">{seat.data.className}</p>
        </div>
        <span className="rounded-full bg-amber-weak px-3 py-1 text-sm font-semibold">
          ⭐ {p?.stars[me.id] ?? 0}
        </span>
      </div>
      {p?.ended ? (
        <EmptyState title="Lesson ended — thank you!" />
      ) : (
        <AnswerPad ask={p?.state.ask} mine={p?.mine} onAnswer={(a) => void answer(a)} busy={busy} />
      )}
      {p?.state.blank && !p.ended ? <LookAtBoard /> : null}
    </section>
  );
}

/** TM-4 (Nearpod's lock): the teacher hid the screen — every learner device looks up too. */
function LookAtBoard() {
  const t = useT();
  return (
    <div
      role="alertdialog"
      aria-label={t("Look at the board")}
      className="fixed inset-0 z-[220] flex flex-col items-center justify-center gap-3 bg-[#0b1f4b]/95 p-6 text-center text-white backdrop-blur"
    >
      <span className="text-7xl" aria-hidden="true">
        👀
      </span>
      <p className="font-brand text-3xl font-bold">{t("Look at the board")}</p>
      <p className="text-white/70">{t("Your teacher is talking to the whole class.")}</p>
    </div>
  );
}

// ── /live/:id/device — the class device (teacher's account): a learner taps their name ─────
export function LiveDevicePage() {
  const t = useT();
  const s = useSignedIn();
  const id = useParams().id ?? "";
  const { view, state, ended, tally } = useLive(id);
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  // TM-4 (Kahoot's guard): after an answer, a short confirmation blocks taps, then the names return
  const [confirm, setConfirm] = useState<{ name: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!confirm) return;
    const h = setTimeout(() => setConfirm(null), 1600);
    return () => clearTimeout(h);
  }, [confirm]);
  if (!view || !state) return <Spinner label="Loading" />;
  if (ended) return <EmptyState title="Lesson ended — thank you!" />;
  const ask = state.ask;
  const done = new Set(ask && tally?.askId === ask.id ? tally.done : []);
  if (who && ask) {
    return (
      <section className="mx-auto max-w-md space-y-4">
        {state.blank ? <LookAtBoard /> : null}
        <div className="flex items-center gap-3">
          <Avatar session={s} id={who.id} name={who.name} size={40} />
          <p className="flex-1 text-lg font-semibold">{who.name}</p>
          <Button variant="ghost" onClick={() => setWho(null)}>
            {t("Back")}
          </Button>
        </div>
        <AnswerPad
          ask={{ ...ask, correct: null, answers: [], show: false }}
          mine={null}
          busy={busy}
          onAnswer={async (a) => {
            setBusy(true);
            let ok = false;
            try {
              ok = (await platformApi.liveAnswer(s, id, { askId: ask.id, learnerId: who.id, ...a }))
                .ok;
            } catch {
              ok = false;
            } finally {
              setBusy(false);
              setSent(ok ? who.name : null);
              setConfirm({ name: who.name, ok });
              setWho(null);
            }
          }}
        />
      </section>
    );
  }
  return (
    <section className="space-y-4">
      {state.blank ? <LookAtBoard /> : null}
      {confirm ? (
        <div
          role="status"
          className={`fixed inset-0 z-[210] flex flex-col items-center justify-center gap-3 p-6 text-center text-white ${confirm.ok ? "bg-success" : "bg-danger"}`}
        >
          <span className="text-7xl" aria-hidden="true">
            {confirm.ok ? "✅" : "⚠️"}
          </span>
          <p className="font-brand text-3xl font-bold">
            {confirm.ok
              ? t("Sent for {name}", { name: confirm.name })
              : t("Not sent for {name} — try again", { name: confirm.name })}
          </p>
          <p className="text-white/80">{t("Next learner, get ready…")}</p>
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <p className="flex-1 font-semibold">{view.className}</p>
        {sent ? (
          <span className="text-sm text-success">✔ {t("Sent for {name}", { name: sent })}</span>
        ) : null}
      </div>
      {!ask ? (
        <AnswerPad ask={null} mine={null} onAnswer={() => undefined} />
      ) : !ask.open ? (
        <AnswerPad ask={ask} mine={null} onAnswer={() => undefined} />
      ) : (
        <>
          <p className="text-center text-lg font-semibold">{t("Tap your name to answer")}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {view.roster.map((r) => {
              const has = done.has(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  disabled={has}
                  onClick={() => {
                    setSent(null);
                    setWho(r);
                  }}
                  className={`flex flex-col items-center gap-2 rounded-ogc-lg border p-4 ${has ? "border-success bg-success-weak opacity-70" : "border-border bg-surface hover:bg-surface-2"}`}
                >
                  <Avatar session={s} id={r.id} name={r.name} size={56} />
                  <span className="font-semibold">{r.name}</span>
                  {has ? <span className="text-xs">✔ {t("Answered")}</span> : null}
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

export type { LiveView };
