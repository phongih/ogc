/*
 * The tools of a live lesson, shared by the teacher's phone (/live/:id/remote) and the
 * projector's "All tools" drawer (/live/:id/screen): ask, stars, pick, timer, attendance,
 * screens; ending the lesson.
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DisplayRole, LiveState, LiveTally, LiveView } from "@ogc/contracts";
import { Button } from "../../ui";
import { VietQr } from "../../ui/VietQr";
import { useI18n, useT } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { Avatar } from "../avatars";
import { MarkSheet } from "../pages/AttendancePage";
import { askFromSlide, liveSlides } from "./slides";
import { AskControls } from "./ask";
import { LiveIcon } from "./icons";

export function leftOf(timer: LiveState["timer"], now: number): number | null {
  if (!timer) return null;
  if (timer.pausedLeft !== null) return timer.pausedLeft;
  if (!timer.endsAt) return null;
  return Math.max(0, Math.round((Date.parse(timer.endsAt) - now) / 1000));
}
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
export function useNow(ms = 500) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export type LiveTool = "ask" | "stars" | "pick" | "timer" | "attendance" | "screens";
type Slide = ReturnType<typeof liveSlides>[number];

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
export function ScreensTool({ id }: { id: string }) {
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

/** the body of one tool (the phone's tabs, the projector drawer's panels) */
export function LiveToolPanel({
  id,
  tool,
  view,
  state,
  stars,
  tally,
  send,
  slide,
  now,
  onDone,
}: {
  id: string;
  tool: LiveTool;
  view: LiveView;
  state: LiveState;
  stars: Record<string, number>;
  tally: LiveTally | null | undefined;
  send: (patch: Partial<LiveState>) => void;
  slide: Slide;
  now: number;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [sel, setSel] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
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
    <>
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
            onDone={onDone}
          />
        ) : (
          <p className="text-sm text-muted">
            {t("No session of this class today — attendance is taken on scheduled sessions.")}
          </p>
        )
      ) : null}
    </>
  );
}

/** ending the lesson: the goodbye screen, notes for next time */
export function EndLessonDialog({
  id,
  onCancel,
  onEnded,
}: {
  id: string;
  onCancel: () => void;
  onEnded: () => void;
}) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [notes, setNotes] = useState("");
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("End the lesson")}
      className="fixed inset-0 z-[300] flex items-end justify-center bg-black/40 p-3 sm:items-center"
      onClick={(e) => e.target === e.currentTarget && onCancel()}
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
        <p className="text-xs text-muted">{t("Next time the lesson opens where you stopped.")}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {t("Keep teaching")}
          </Button>
          <Button
            className="!bg-danger !text-white"
            onClick={async () => {
              await platformApi.endLive(s, id, notes);
              void qc.invalidateQueries({ queryKey: ["live-classes"] });
              onEnded();
            }}
          >
            {t("End the lesson")}
          </Button>
        </div>
      </div>
    </div>
  );
}

type Panel = LiveTool | "remote";
const PANEL_TITLE: Record<Panel, string> = {
  ask: "Ask the class",
  stars: "Stars",
  pick: "Pick",
  timer: "Timer",
  attendance: "Attendance",
  screens: "Other screens",
  remote: "Phone remote",
};

/**
 * The projector's "All tools": a drawer over the slide (the slide stays behind). Groups of big
 * cards; a card acts at once (pick, QR, hide the screen) or opens its panel in the drawer.
 * Closes on a click outside or Escape.
 */
export function ToolsDrawer({
  id,
  view,
  state,
  stars,
  tally,
  send,
  slide,
  onPick,
  onClose,
  above = 64,
}: {
  id: string;
  view: LiveView;
  state: LiveState;
  stars: Record<string, number>;
  tally: LiveTally | null | undefined;
  send: (patch: Partial<LiveState>) => void;
  slide: Slide;
  onPick: () => void;
  onClose: () => void;
  /** px between the screen's bottom (2vh) and the drawer: the dock's height (it may wrap) */
  above?: number;
}) {
  const t = useT();
  const nav = useNavigate();
  const now = useNow(500);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [shown, setShown] = useState(false);
  const [ending, setEnding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    return () => {
      cancelAnimationFrame(r);
      clearTimeout(closing.current);
    };
  }, []);
  const close = () => {
    setShown(false);
    clearTimeout(closing.current);
    closing.current = setTimeout(onClose, 180);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || ending) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [ending]);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  }, [panel]);
  const left = leftOf(state.timer, now);
  const act = (f: () => void) => () => {
    f();
    close();
  };
  const remoteUrl =
    typeof window !== "undefined" ? `${window.location.origin}/live/${id}/remote` : "";
  type Card = {
    key: string;
    icon: Parameters<typeof LiveIcon>[0]["name"];
    label: string;
    hint: string;
    on?: boolean;
    disabled?: boolean;
    run: () => void;
  };
  const groups: { title: string; cards: Card[] }[] = [
    {
      title: "Interaction",
      cards: [
        {
          key: "ask",
          icon: "ask",
          label: "Ask the class",
          hint: state.ask
            ? state.ask.open
              ? "Answers coming in"
              : "A question is on the board"
            : "The slide's question or a quick one",
          on: !!state.ask,
          run: () => setPanel("ask"),
        },
        {
          key: "stars",
          icon: "star",
          label: "Stars",
          hint: "Give stars to learners",
          run: () => setPanel("stars"),
        },
        {
          key: "pick",
          icon: "dice",
          label: "Pick a learner",
          hint: "At random, nobody twice",
          disabled: !view.roster.length,
          run: act(onPick),
        },
      ],
    },
    {
      title: "Utilities",
      cards: [
        {
          key: "timer",
          icon: "timer",
          label: "Timer",
          hint:
            left !== null
              ? `${mmss(left)}${state.timer?.pausedLeft != null ? ` · ${t("Paused")}` : ""}`
              : "A countdown on the board",
          on: !!state.timer,
          run: () => setPanel("timer"),
        },
        {
          key: "attendance",
          icon: "attendance",
          label: "Attendance",
          hint: "Today's session",
          run: () => setPanel("attendance"),
        },
      ],
    },
    {
      title: "Display",
      cards: [
        {
          key: "qr",
          icon: "qr",
          label: "Join QR",
          hint: state.join ? "On the board" : "Learners join with their phone",
          on: !!state.join,
          run: act(() => send({ join: !state.join })),
        },
        {
          key: "blank",
          icon: state.blank ? "screen" : "screenOff",
          label: state.blank ? "Show screen" : "Hide screen",
          hint: state.blank ? "The board is hidden" : "Learners look at you",
          on: state.blank,
          run: act(() => send({ blank: !state.blank })),
        },
        {
          key: "screens",
          icon: "screen",
          label: "Other screens",
          hint: "A TV, another room",
          run: () => setPanel("screens"),
        },
        {
          key: "remote",
          icon: "tools",
          label: "Phone remote",
          hint: "Drive the lesson from your phone",
          run: () => setPanel("remote"),
        },
      ],
    },
  ];
  return (
    <div
      data-live-tools
      className={`fixed inset-0 z-[250] transition-colors duration-200 motion-reduce:transition-none ${shown ? "bg-black/10" : "bg-transparent"}`}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={t(panel ? PANEL_TITLE[panel] : "All tools")}
        style={{ bottom: `calc(2vh + ${above}px)`, maxHeight: `calc(96vh - ${above}px - 3rem)` }}
        className={`absolute left-1/2 w-[min(880px,94vw)] -translate-x-1/2 overflow-y-auto rounded-3xl border border-border bg-surface/85 p-4 shadow-2xl backdrop-blur-xl transition duration-200 ease-out motion-reduce:transition-none sm:p-5 ${shown ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0"}`}
      >
        <div className="mb-3 flex items-center gap-2">
          {panel ? (
            <button
              type="button"
              data-first
              onClick={() => setPanel(null)}
              className="flex items-center gap-1 rounded-full px-2 py-1 text-sm font-semibold hover:bg-surface-2"
            >
              <LiveIcon name="prev" className="h-4 w-4" />
              {t("All tools")}
            </button>
          ) : (
            <p className="text-base font-semibold">{t("All tools")}</p>
          )}
          {panel ? <p className="text-base font-semibold">· {t(PANEL_TITLE[panel])}</p> : null}
          <span className="flex-1" />
          <button
            type="button"
            aria-label={t("Close")}
            onClick={close}
            className="rounded-full p-2 hover:bg-surface-2"
          >
            <LiveIcon name="close" className="h-5 w-5" />
          </button>
        </div>
        {!panel ? (
          <div className="space-y-4">
            {groups.map((g, gi) => (
              <div key={g.title}>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                  {t(g.title)}
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {g.cards.map((c, ci) => (
                    <button
                      key={c.key}
                      type="button"
                      {...(gi === 0 && ci === 0 ? { "data-first": "" } : {})}
                      disabled={c.disabled}
                      aria-pressed={c.on === undefined ? undefined : c.on}
                      onClick={c.run}
                      className={`relative flex min-h-[6.5rem] flex-col items-start gap-1.5 rounded-2xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-40 motion-reduce:transition-none ${c.on ? "border-brand bg-brand-weak" : "border-border bg-surface"}`}
                    >
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-xl ${c.on ? "bg-brand text-brand-fg" : "bg-surface-2"}`}
                      >
                        <LiveIcon name={c.icon} className="h-5 w-5" />
                      </span>
                      <span className="text-sm font-semibold">{t(c.label)}</span>
                      <span className="text-xs text-muted">{t(c.hint)}</span>
                      {c.on ? (
                        <span className="absolute right-2 top-2 rounded-full bg-brand px-2 py-0.5 text-[10px] font-semibold text-brand-fg">
                          {t("On")}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="flex justify-end border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setEnding(true)}
                className="flex items-center gap-1.5 rounded-full border border-danger px-3 py-1.5 text-sm font-semibold text-danger hover:bg-danger-weak"
              >
                <LiveIcon name="flag" className="h-4 w-4" />
                {t("End the lesson")}
              </button>
            </div>
          </div>
        ) : panel === "remote" ? (
          <div className="flex flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
            <VietQr payload={remoteUrl} label={t("Phone remote")} className="h-44 w-44 flex-none" />
            <div className="space-y-2">
              <p className="text-sm">
                {t(
                  "Scan with your phone to drive the lesson from anywhere in the room: slides, the answer key only you see, stars, attendance.",
                )}
              </p>
              <p className="break-all text-xs text-muted">{remoteUrl}</p>
              <Button
                variant="ghost"
                onClick={() => window.open(`/live/${id}/remote`, "_blank", "noopener")}
              >
                {t("Open the remote in a new tab")}
              </Button>
            </div>
          </div>
        ) : (
          <LiveToolPanel
            id={id}
            tool={panel}
            view={view}
            state={state}
            stars={stars}
            tally={tally}
            send={send}
            slide={slide}
            now={now}
            onDone={() => setPanel(null)}
          />
        )}
      </div>
      {ending ? (
        <EndLessonDialog
          id={id}
          onCancel={() => setEnding(false)}
          onEnded={() => {
            if (typeof document !== "undefined" && document.fullscreenElement)
              void document.exitFullscreen?.().catch(() => undefined);
            nav("/teach");
          }}
        />
      ) : null}
    </div>
  );
}
