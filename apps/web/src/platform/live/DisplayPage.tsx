/*
 * TM-3 (owner 23/12, OGC-ADR-081): /display — any screen (a TV at the back of the class, a screen in
 * another room, a parent at home) follows a live lesson without signing in. It shows a 6-digit
 * code; the teacher enters it on the remote and gives the screen a role. The screen keeps its key
 * in this browser and follows that lesson until it ends or the teacher removes it.
 */
import { useEffect, useRef, useState } from "react";
import type { DisplayPulse, DisplayView } from "@ogc/contracts";
import { useT } from "../../i18n";
import { platformApi } from "../client";
import { LiveStage } from "../pages/TeachPage";

const KEY = "ogc.displayKey";
const read = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const write = (v: string | null) => {
  try {
    if (v) localStorage.setItem(KEY, v);
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: kept for this page only */
  }
};

export function DisplayPage() {
  const [key, setKey] = useState<string | null>(read);
  const forget = () => {
    write(null);
    setKey(null);
  };
  return key ? (
    <Follow key={key} displayKey={key} onGone={forget} />
  ) : (
    <Pair
      onPaired={(k) => {
        write(k);
        setKey(k);
      }}
    />
  );
}

function Pair({ onPaired }: { onPaired: (key: string) => void }) {
  const t = useT();
  const [code, setCode] = useState<{ code: string; token: string } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const start = async () => {
      try {
        const c = await platformApi.newDisplay();
        if (!live) return;
        setCode(c);
        setError(false);
        const poll = async () => {
          if (!live) return;
          try {
            const r = await platformApi.claimDisplay(c.token);
            if (!live) return;
            if (r === null) return void start(); // expired: a new code
            if (r.paired) return onPaired(r.key);
          } catch {
            /* try again */
          }
          timer = setTimeout(() => void poll(), 2000);
        };
        timer = setTimeout(() => void poll(), 2000);
      } catch {
        if (!live) return;
        setError(true);
        timer = setTimeout(() => void start(), 5000);
      }
    };
    void start();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [onPaired]);
  return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-6 bg-[#0b1f4b] p-6 text-center text-white">
      <p className="font-brand text-[clamp(1.4rem,3vw,2.4rem)] font-bold">
        {t("Connect this screen to a lesson")}
      </p>
      <p
        className="rounded-3xl bg-white/10 px-[4vw] py-[3vh] font-brand text-[clamp(3.5rem,12vw,10rem)] font-bold tracking-[0.2em] tabular-nums"
        aria-label={t("Pairing code")}
      >
        {code ? `${code.code.slice(0, 3)} ${code.code.slice(3)}` : "··· ···"}
      </p>
      <p className="max-w-xl text-[clamp(1rem,1.8vw,1.4rem)] text-white/80">
        {t("On the teacher's phone: Teaching mode → Screens → enter this code.")}
      </p>
      {error ? (
        <p className="text-sm text-white/60">{t("Cannot reach the server — trying again…")}</p>
      ) : null}
    </div>
  );
}

function Follow({ displayKey, onGone }: { displayKey: string; onGone: () => void }) {
  const t = useT();
  const [view, setView] = useState<DisplayView | null>(null);
  const [p, setP] = useState<DisplayPulse | null>(null);
  const [offline, setOffline] = useState(false);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    let live = true;
    (async () => {
      // TM-4: a dropped network never costs the pairing — only a 404 (ended, removed) does
      let v: DisplayView | null = null;
      for (;;) {
        try {
          v = await platformApi.displayView(displayKey);
          break;
        } catch {
          if (!live) return;
          setOffline(true);
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
      if (!live) return;
      setOffline(false);
      if (!v) return gone.current();
      setView(v);
      let version = -1;
      while (live) {
        try {
          const n = await platformApi.displayPulse(displayKey, version);
          if (!live) return;
          setOffline(false);
          if (!n || n.removed) return gone.current();
          if (n.version > version || n.ended) {
            version = n.version;
            setP(n);
          }
          if (n.ended) {
            // the lesson is over: show the goodbye, then wait for the next pairing
            await new Promise((r) => setTimeout(r, 20_000));
            return gone.current();
          }
        } catch {
          if (live) setOffline(true);
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [displayKey]);
  if (!view) return <div className="fixed inset-0 z-[200] bg-bg" aria-label={t("Loading")} />;
  return (
    <LiveStage
      id={view.id}
      view={view}
      state={p?.state ?? view.state}
      ended={!!p?.ended || !!view.endedAt}
      tally={p ? p.tally : view.tally}
      stars={p?.stars ?? view.stars}
      role={p?.role ?? view.role}
      offline={offline}
    />
  );
}
