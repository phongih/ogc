/*
 * PB-5 (owner 23/12): the school's public page in two modes, chosen on a welcome screen and
 * remembered in this browser (switchable at the top):
 *  - Kids: bright and playful, the mascot guides; the child's age suggests levels; a picture-word
 *    mini game to try at once; a section for parents (what they see, how children are kept safe).
 *  - Adult: calm and professional; free study first; a two-minute level check; goals → courses.
 * Nothing a visitor chooses or answers here is sent anywhere; the course list is the existing one.
 */
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { LearningNeed } from "@ogc/contracts";
import { ErrorState, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { platformApi, publicLogoUrl } from "../client";
import { OgiOwl } from "../../features/learner/Mascot";
import { ShowcaseOrgPage } from "../showcase";
import {
  AGE_BANDS,
  PLACEMENT,
  kidsItems,
  levelsAround,
  levelsForAge,
  pickLevel,
  placementLevel,
  shuffle,
  type AgeBand,
  type Mode,
} from "./banks";

const modeKey = (slug: string) => `ogc.publicMode.${slug}`;
function readMode(slug: string): Mode | null {
  try {
    const v = localStorage.getItem(modeKey(slug));
    return v === "kids" || v === "adult" ? v : null;
  } catch {
    return null;
  }
}
function writeMode(slug: string, m: Mode | null) {
  try {
    if (m) localStorage.setItem(modeKey(slug), m);
    else localStorage.removeItem(modeKey(slug));
  } catch {
    /* private mode */
  }
}

/** /showcase/:org — the welcome screen, then the chosen mode. */
export function ShowcaseOrgRouter() {
  const { org = "" } = useParams();
  const [mode, setMode] = useState<Mode | null>(() => readMode(org));
  const choose = (m: Mode | null) => {
    writeMode(org, m);
    setMode(m);
    window.scrollTo?.({ top: 0 });
  };
  const q = useQuery({
    queryKey: ["showcase", org, "", "", []],
    queryFn: () => platformApi.showcasePage(org, {}),
  });
  if (q.isLoading) return <Spinner label="Loading courses" />;
  if (q.isError)
    return <ErrorState message="Could not load courses." onRetry={() => void q.refetch()} />;
  if (!q.data) return <ShowcaseOrgPage />; // its own "not found"
  const p = q.data;
  const logo = p.brand?.hasLogo ? publicLogoUrl(p.org.slug) : undefined;
  if (!mode) return <Welcome name={p.org.name} logo={logo} onChoose={choose} />;
  return mode === "kids" ? (
    <KidsHome name={p.org.name} logo={logo} levels={p.levels} onSwitch={() => choose(null)} />
  ) : (
    <AdultHome
      name={p.org.name}
      slug={p.org.slug}
      logo={logo}
      levels={p.levels}
      needs={p.needs}
      tagline={p.brand?.tagline ?? ""}
      free={p.courses.filter((c) => c.offer === "free" && !c.needs.includes("young_learner"))}
      onSwitch={() => choose(null)}
    />
  );
}

// ── welcome ─────────────────────────────────────────────────────────────────────────────────
function Welcome({
  name,
  logo,
  onChoose,
}: {
  name: string;
  logo?: string;
  onChoose: (m: Mode) => void;
}) {
  const t = useT();
  return (
    <section className="mx-auto max-w-4xl space-y-6 py-4 text-center">
      {logo ? (
        <img src={logo} alt="" className="mx-auto h-16 max-w-[12rem] object-contain" />
      ) : null}
      <div>
        <h1 className="font-brand text-3xl font-bold sm:text-4xl">
          {t("Welcome to {name}", { name })}
        </h1>
        <p className="mt-2 text-muted">{t("Who is learning English?")}</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChoose("kids")}
          className="group relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#ffe08a] via-[#ffb3d1] to-[#9fdcff] p-6 text-left shadow-lg transition hover:-translate-y-1 hover:shadow-xl"
        >
          <span className="absolute right-4 top-4 text-3xl" aria-hidden="true">
            ⭐
          </span>
          <OgiOwl className="h-28 w-28 transition group-hover:rotate-[-6deg]" />
          <span className="mt-3 block font-brand text-2xl font-bold text-[#0b1f4b]">
            {t("For my child")}
          </span>
          <span className="mt-1 block text-sm text-[#0b1f4b]/80">
            {t(
              "Ages 4–15 · play a mini game, find the right course, see how we keep children safe",
            )}
          </span>
          <span className="mt-4 inline-flex rounded-full bg-white/90 px-5 py-2 font-brand font-bold text-[#0b1f4b] shadow">
            {t("Let's go")} →
          </span>
        </button>
        <button
          type="button"
          onClick={() => onChoose("adult")}
          className="group relative overflow-hidden rounded-[2rem] border border-border bg-surface p-6 text-left shadow-lg transition hover:-translate-y-1 hover:shadow-xl"
        >
          <span
            className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0b1f4b] text-2xl text-white"
            aria-hidden="true"
          >
            💼
          </span>
          <span className="block font-brand text-2xl font-bold">{t("For me")}</span>
          <span className="mt-1 block text-sm text-muted">
            {t("Adults · check your level in 2 minutes, learn by goal, start a free course now")}
          </span>
          <span className="mt-4 inline-flex rounded-full bg-[#0b1f4b] px-5 py-2 font-semibold text-white">
            {t("Continue")} →
          </span>
        </button>
      </div>
      <p className="text-xs text-muted">{t("Nothing you choose here is stored by the school.")}</p>
    </section>
  );
}

function SwitchBar({
  label,
  onSwitch,
  kids,
}: {
  label: string;
  onSwitch: () => void;
  kids?: boolean;
}) {
  const t = useT();
  return (
    <div className="flex items-center justify-end gap-2 text-sm">
      <span className={kids ? "font-semibold text-[#0b1f4b]" : "text-muted"}>{label}</span>
      <button
        type="button"
        onClick={onSwitch}
        className="rounded-full border border-border bg-surface px-3 py-1 font-medium hover:bg-surface-2"
      >
        {t("Switch mode")}
      </button>
    </div>
  );
}

// ── Kids ────────────────────────────────────────────────────────────────────────────────────
function KidsHome({
  name,
  logo,
  levels,
  onSwitch,
}: {
  name: string;
  logo?: string;
  levels: string[];
  onSwitch: () => void;
}) {
  const t = useT();
  const [age, setAge] = useState<AgeBand | null>(null);
  const level = age ? pickLevel(levelsForAge(age), levels) : "";
  return (
    <section className="space-y-6">
      <SwitchBar label={t("Mode: for my child")} onSwitch={onSwitch} kids />
      <header className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#ffe08a] via-[#ffb3d1] to-[#9fdcff] p-6 text-[#0b1f4b] shadow-lg sm:p-8">
        <div className="flex flex-col items-center gap-5 sm:flex-row">
          <OgiOwl className="h-32 w-32 shrink-0" />
          <div className="flex-1 text-center sm:text-left">
            {logo ? (
              <img
                src={logo}
                alt=""
                className="mb-2 h-10 max-w-[10rem] rounded-lg bg-white/80 object-contain p-1"
              />
            ) : null}
            <h1 className="font-brand text-3xl font-bold sm:text-4xl">{t("Hi! I'm Ogi 👋")}</h1>
            <p className="mt-2 text-lg">
              {t("At {name}, English is a game you win every day. How old is the learner?", {
                name,
              })}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
              {AGE_BANDS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={age === b.id}
                  onClick={() => setAge(b.id)}
                  className={`rounded-full px-4 py-2 font-brand font-bold shadow transition ${age === b.id ? "scale-105 bg-[#0b1f4b] text-white" : "bg-white/90 hover:bg-white"}`}
                >
                  {b.emoji} {t(b.label)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>
      {age ? <KidsGame key={age} age={age} /> : null}
      <section className="space-y-3">
        <h2 className="font-brand text-2xl font-bold">
          {age
            ? level
              ? t("Courses for {age} (level {level})", {
                  age: t(AGE_BANDS.find((b) => b.id === age)!.label),
                  level,
                })
              : t("Courses for {age}", { age: t(AGE_BANDS.find((b) => b.id === age)!.label) })
            : t("Our courses for children")}
        </h2>
        <ShowcaseOrgPage
          key={level}
          audience="kids"
          initialLevel={level}
          hideHero
          kids
          filters="none"
        />
      </section>
      <ForParents />
    </section>
  );
}

function KidsGame({ age }: { age: AgeBand }) {
  const t = useT();
  const items = useMemo(() => kidsItems(age), [age]);
  const [i, setI] = useState(0);
  const [stars, setStars] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const item = items[i];
  const options = useMemo(() => (item ? shuffle(item.words, i * 97 + 13) : []), [item, i]);
  const say = (w: string) => {
    try {
      const u = new SpeechSynthesisUtterance(w);
      u.lang = "en-US";
      u.rate = 0.85;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch {
      /* no voice in this browser */
    }
  };
  if (!item)
    return (
      <section className="rounded-[2rem] border-2 border-[#ffd36e] bg-surface p-6 text-center shadow">
        <p className="text-5xl" aria-hidden="true">
          {"⭐".repeat(Math.max(1, stars))}
        </p>
        <p className="mt-2 font-brand text-2xl font-bold">
          {t("{n} of {total} — well done!", { n: stars, total: items.length })}
        </p>
        <p className="text-muted">{t("There is much more to play in our courses below.")}</p>
        <button
          type="button"
          onClick={() => {
            setI(0);
            setStars(0);
            setPicked(null);
          }}
          className="mt-3 rounded-full border border-border px-4 py-1.5 text-sm font-semibold"
        >
          {t("Play again")}
        </button>
      </section>
    );
  const right = item.words[0];
  return (
    <section
      aria-label={t("Mini game")}
      className="rounded-[2rem] border-2 border-[#ffd36e] bg-surface p-5 shadow sm:p-6"
    >
      <div className="flex items-center justify-between text-sm">
        <span className="font-brand font-bold">🎮 {t("Mini game: what is it?")}</span>
        <span className="font-semibold">
          {"⭐".repeat(stars)}
          <span className="text-muted">
            {" "}
            {i + 1}/{items.length}
          </span>
        </span>
      </div>
      <div className="my-4 text-center text-[5.5rem] leading-none" aria-hidden="true">
        {item.emoji}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {options.map((w) => {
          const state =
            picked === null ? "" : w === right ? "right" : picked === w ? "wrong" : "dim";
          return (
            <button
              key={w}
              type="button"
              disabled={picked !== null}
              onClick={() => {
                setPicked(w);
                say(w);
                if (w === right) setStars((s) => s + 1);
                setTimeout(() => {
                  setPicked(null);
                  setI((x) => x + 1);
                }, 1100);
              }}
              className={`rounded-2xl border-2 px-4 py-4 font-brand text-xl font-bold transition ${
                state === "right"
                  ? "scale-105 border-success bg-success-weak"
                  : state === "wrong"
                    ? "border-danger bg-danger-weak"
                    : state === "dim"
                      ? "border-border opacity-40"
                      : "border-border bg-surface hover:-translate-y-0.5 hover:border-[#ffb3d1]"
              }`}
            >
              {w}
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-center text-xs text-muted">
        {t("Tap the right word — you will hear it.")}{" "}
        <button type="button" className="underline" onClick={() => say(right)}>
          🔊 {t("Listen")}
        </button>
      </p>
    </section>
  );
}

function ForParents() {
  const t = useT();
  const items: { icon: string; title: string; body: string }[] = [
    {
      icon: "🗺️",
      title: "A clear path",
      body: "Every course is a path of short lessons; you see what comes next.",
    },
    {
      icon: "📈",
      title: "You see the progress",
      body: "The parent app shows lessons done, attendance, the schedule, letters from teachers and tuition.",
    },
    {
      icon: "🛡️",
      title: "Safe for children",
      body: "Children never upload photos (they pick a drawn character); teachers' letters are one-way; a parent agrees before a child signs in.",
    },
    {
      icon: "✍️",
      title: "Parents sign up",
      body: "The form on each course is for you to fill in; the school calls you back.",
    },
  ];
  return (
    <section aria-label={t("For parents")} className="space-y-3">
      <h2 className="font-brand text-2xl font-bold">👨‍👩‍👧 {t("For parents")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {items.map((x) => (
          <article
            key={x.title}
            className="rounded-ogc-lg border border-border bg-surface p-5 shadow-sm"
          >
            <p className="text-2xl" aria-hidden="true">
              {x.icon}
            </p>
            <p className="mt-1 font-semibold">{t(x.title)}</p>
            <p className="mt-1 text-sm text-muted">{t(x.body)}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

// ── Adult ───────────────────────────────────────────────────────────────────────────────────
const GOALS: { need: LearningNeed; icon: string }[] = [
  { need: "speaking_confidence", icon: "💬" },
  { need: "work_english", icon: "💼" },
  { need: "travel", icon: "✈️" },
  { need: "exam_prep", icon: "🎓" },
  { need: "school_support", icon: "📘" },
];
const GOAL_LABEL: Record<string, string> = {
  speaking_confidence: "Speak with confidence",
  work_english: "English for work",
  travel: "Travel",
  exam_prep: "Exams (IELTS, TOEIC…)",
  school_support: "School support",
};

function AdultHome(props: {
  name: string;
  slug: string;
  logo?: string;
  tagline: string;
  levels: string[];
  needs: LearningNeed[];
  free: { ref: string; title: string }[];
  onSwitch: () => void;
}) {
  const t = useT();
  const [goals, setGoals] = useState<LearningNeed[]>([]);
  const [level, setLevel] = useState("");
  const [testing, setTesting] = useState(false);
  const [shown, setShown] = useState("");
  const goalChoices = GOALS.filter((g) => props.needs.includes(g.need));
  const free = props.free[0];
  return (
    <section className="space-y-6">
      <SwitchBar label={t("Mode: for me")} onSwitch={props.onSwitch} />
      <header className="relative overflow-hidden rounded-[2rem] bg-[#0b1f4b] p-6 text-white shadow-lg sm:p-10">
        <svg
          className="pointer-events-none absolute -right-16 -top-16 opacity-30"
          width={320}
          height={320}
          viewBox="0 0 320 320"
          fill="none"
          stroke="#8fb4ff"
          aria-hidden="true"
        >
          {[50, 80, 110, 140].map((r) => (
            <circle key={r} cx={160} cy={160} r={r} />
          ))}
        </svg>
        {props.logo ? (
          <img
            src={props.logo}
            alt=""
            className="mb-4 h-12 max-w-[10rem] rounded-lg bg-white p-1 object-contain"
          />
        ) : null}
        <h1 className="max-w-2xl font-brand text-3xl font-bold leading-tight sm:text-5xl">
          {t("English that fits your life and your goals")}
        </h1>
        <p className="mt-3 max-w-xl text-white/80">
          {props.tagline ||
            t("Courses at {name}, matched to your level and what you need English for.", {
              name: props.name,
            })}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {free ? (
            <Link
              to={`/showcase/${props.slug}/${free.ref}`}
              className="rounded-full bg-[#22c55e] px-6 py-3 font-semibold text-white shadow-lg hover:brightness-105"
            >
              {t("Start a free course now")} →
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => setTesting(true)}
            className="rounded-full border border-white/40 px-6 py-3 font-semibold hover:bg-white/10"
          >
            {t("Check my level (2 min)")}
          </button>
        </div>
        {free ? (
          <p className="mt-3 text-xs text-white/60">
            {t("Free: {title} — no account needed.", { title: free.title })}
          </p>
        ) : null}
      </header>
      {testing ? (
        <Placement
          onDone={(l) => {
            setTesting(false);
            setLevel(pickLevel(levelsAround(l), props.levels) || "");
            setShown(l);
          }}
          onClose={() => setTesting(false)}
        />
      ) : null}
      {goalChoices.length ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t("What do you need English for?")}</h2>
          <div className="flex flex-wrap gap-2">
            {goalChoices.map((g) => {
              const on = goals.includes(g.need);
              return (
                <button
                  key={g.need}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setGoals(on ? goals.filter((x) => x !== g.need) : [...goals, g.need])
                  }
                  className={`rounded-full border px-4 py-2 text-sm font-medium transition ${on ? "border-[#0b1f4b] bg-[#0b1f4b] text-white" : "border-border bg-surface hover:bg-surface-2"}`}
                >
                  {g.icon} {t(GOAL_LABEL[g.need]!)}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
      {shown ? (
        <p
          role="status"
          className="rounded-ogc-lg border border-success bg-success-weak px-4 py-3 text-sm"
        >
          {t("Your suggested level: {level}. The courses below are ordered for it.", {
            level: shown,
          })}
        </p>
      ) : null}
      <ShowcaseOrgPage
        key={`${level}|${goals.join(",")}`}
        audience="adult"
        filters="selects"
        initialLevel={level}
        initialNeeds={goals}
        hideHero
      />
    </section>
  );
}

function Placement({
  onDone,
  onClose,
}: {
  onDone: (l: "A1" | "A2" | "B1" | "B2") => void;
  onClose: () => void;
}) {
  const t = useT();
  const [answers, setAnswers] = useState<number[]>([]);
  const i = answers.length;
  const q = PLACEMENT[i];
  if (!q) {
    const l = placementLevel(answers);
    return (
      <section className="rounded-ogc-lg border border-border bg-surface p-6 text-center shadow-sm">
        <p className="text-sm text-muted">{t("Your suggested level")}</p>
        <p className="font-brand text-5xl font-bold">{l}</p>
        <p className="mt-2 text-sm text-muted">
          {t("{n} of {total} right. A teacher confirms your level at the first lesson.", {
            n: PLACEMENT.filter((x, k) => answers[k] === x.correct).length,
            total: PLACEMENT.length,
          })}
        </p>
        <button
          type="button"
          onClick={() => onDone(l)}
          className="mt-4 rounded-full bg-[#0b1f4b] px-6 py-2.5 font-semibold text-white"
        >
          {t("See courses for {level}", { level: l })}
        </button>
      </section>
    );
  }
  return (
    <section
      aria-label={t("Level check")}
      className="rounded-ogc-lg border border-border bg-surface p-5 shadow-sm"
    >
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">{t("Level check")}</span>
        <span className="text-muted">
          {i + 1}/{PLACEMENT.length}
          <button type="button" onClick={onClose} className="ml-3 underline">
            {t("Close")}
          </button>
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div
          className="h-full rounded-full bg-[#0b1f4b]"
          style={{ width: `${(i / PLACEMENT.length) * 100}%` }}
        />
      </div>
      <p className="mt-4 text-xl font-semibold">{q.prompt}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {q.options.map((o, k) => (
          <button
            key={o}
            type="button"
            onClick={() => setAnswers([...answers, k])}
            className="rounded-xl border border-border bg-surface px-4 py-3 text-left font-medium hover:border-[#0b1f4b] hover:bg-surface-2"
          >
            {o}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="mt-3 text-xs text-muted underline"
        onClick={() => setAnswers([...answers, -1])}
      >
        {t("I don't know")}
      </button>
    </section>
  );
}
