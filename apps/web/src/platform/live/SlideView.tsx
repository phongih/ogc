// TM-1: a slide as the class sees it — large type for a projector. `compact` is the remote's
// preview. Answers show only when the teacher reveals them.
import type { CSSProperties } from "react";
import { useT } from "../../i18n";
import { shuffled, youtubeId, type Slide } from "./slides";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

function Options({
  options,
  correct,
  reveal,
  compact,
}: {
  options: string[];
  correct: number;
  reveal: boolean;
  compact: boolean;
}) {
  return (
    <ol className={`grid gap-3 ${options.length > 2 ? "sm:grid-cols-2" : ""}`}>
      {options.map((o, i) => (
        <li
          key={i}
          className={`flex items-center gap-3 rounded-2xl border-2 px-4 ${compact ? "py-2" : "py-4"} transition ${
            reveal && i === correct
              ? "border-success bg-success-weak"
              : reveal
                ? "border-border bg-surface opacity-60"
                : "border-border bg-surface"
          }`}
        >
          <span
            className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold ${
              compact ? "h-7 w-7 text-sm" : "h-12 w-12 text-2xl"
            } ${reveal && i === correct ? "bg-success text-white" : "bg-brand-weak text-brand-ink"}`}
          >
            {LETTERS[i]}
          </span>
          <span>{o}</span>
        </li>
      ))}
    </ol>
  );
}

export function SlideView({
  slide,
  reveal,
  compact = false,
  className = "",
}: {
  slide: Slide;
  reveal: boolean;
  compact?: boolean;
  className?: string;
}) {
  const t = useT();
  const big: CSSProperties = compact ? {} : { fontSize: "clamp(1.2rem, 2.4vw, 2.6rem)" };
  const huge = compact ? "text-2xl" : "text-[clamp(2.4rem,7vw,7rem)]";
  const title = compact ? "text-lg" : "text-[clamp(1.8rem,4.2vw,4.4rem)]";
  const wrap = `flex h-full w-full flex-col justify-center gap-6 ${compact ? "p-3 text-sm" : "p-[4vw]"} ${className}`;
  if (slide.kind === "title")
    return (
      <div className={`${wrap} items-center text-center`}>
        <p className={`font-brand font-bold leading-tight ${title}`}>{slide.title || t("Ready")}</p>
      </div>
    );
  const b = slide.block;
  switch (b.kind) {
    case "heading":
      return (
        <div className={`${wrap} items-center text-center`}>
          <p className={`font-brand font-bold leading-tight ${title}`}>{b.text}</p>
        </div>
      );
    case "text":
      return (
        <div className={wrap} style={big}>
          <p className="whitespace-pre-line leading-relaxed">{b.text}</p>
        </div>
      );
    case "callout":
      return (
        <div className={wrap} style={big}>
          <p
            className={`whitespace-pre-line rounded-3xl border-l-8 p-6 leading-relaxed ${
              b.tone === "warning"
                ? "border-l-danger bg-danger-weak"
                : b.tone === "tip"
                  ? "border-l-success bg-success-weak"
                  : "border-l-brand bg-brand-weak"
            }`}
          >
            {b.tone === "warning" ? "⚠️ " : b.tone === "tip" ? "💡 " : "ℹ️ "}
            {b.text}
          </p>
        </div>
      );
    case "vocab": {
      const c = b.cards[slide.part];
      if (!c) return <div className={wrap} />;
      return (
        <div className={`${wrap} items-center text-center`} style={big}>
          {c.imageUrl ? (
            <img
              src={c.imageUrl}
              alt=""
              className={`${compact ? "max-h-24" : "max-h-[38vh]"} rounded-3xl object-contain`}
            />
          ) : null}
          <p className={`font-brand font-bold leading-none ${huge}`}>{c.word}</p>
          {c.example ? <p className="italic text-muted">“{c.example}”</p> : null}
          {reveal ? (
            <p className="rounded-2xl bg-success-weak px-6 py-3 font-semibold">
              {c.meaning}
              {c.translation ? ` · ${c.translation}` : ""}
            </p>
          ) : (
            <p className="text-muted">?</p>
          )}
        </div>
      );
    }
    case "quiz":
      return (
        <div className={wrap} style={big}>
          <p className="font-semibold">{b.question}</p>
          <Options options={b.options} correct={b.correct} reveal={reveal} compact={compact} />
        </div>
      );
    case "practice": {
      const q = b.questions[slide.part];
      if (!q) return <div className={wrap} />;
      return (
        <div className={wrap} style={big}>
          <p className="text-[0.6em] font-semibold uppercase tracking-wide text-muted">
            {b.title} · {slide.part + 1}/{slide.parts}
          </p>
          <p className="font-semibold">{q.question}</p>
          <Options options={q.options} correct={q.correct} reveal={reveal} compact={compact} />
        </div>
      );
    }
    case "video": {
      const yt = youtubeId(b.url);
      return (
        <div className={`${wrap} items-center`}>
          {yt && !compact ? (
            <iframe
              title={b.caption || "video"}
              src={`https://www.youtube-nocookie.com/embed/${yt}`}
              className="aspect-video w-full max-w-[80vw] rounded-3xl"
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
            />
          ) : (
            <p className="text-center">🎬 {b.caption || b.url}</p>
          )}
          {b.caption && yt && !compact ? <p className="text-muted">{b.caption}</p> : null}
        </div>
      );
    }
    case "image":
      return (
        <div className={`${wrap} items-center`}>
          <img
            src={b.url}
            alt={b.caption}
            className={`${compact ? "max-h-32" : "max-h-[72vh]"} rounded-3xl object-contain`}
          />
          {b.caption ? <p className="text-muted">{b.caption}</p> : null}
        </div>
      );
    case "reflection":
      return (
        <div className={`${wrap} items-center text-center`}>
          <p className="text-5xl">💭</p>
          <p className={`font-brand font-semibold leading-snug ${title}`}>{b.prompt}</p>
        </div>
      );
    case "book_page": {
      const p = b.pages[slide.part];
      return (
        <div className={wrap} style={big}>
          <p className="text-[0.6em] font-semibold uppercase tracking-wide text-muted">
            📖 {b.title} · {slide.part + 1}/{slide.parts}
          </p>
          {p?.heading ? <p className="font-brand font-bold">{p.heading}</p> : null}
          <p className="whitespace-pre-line leading-relaxed">{p?.body}</p>
        </div>
      );
    }
    case "speaking": {
      const turn = b.turns[slide.part];
      return (
        <div className={wrap} style={big}>
          <p className="text-[0.6em] font-semibold uppercase tracking-wide text-muted">
            🗣️ {b.scenario} · {slide.part + 1}/{slide.parts}
          </p>
          {turn ? (
            <>
              <p className="rounded-3xl bg-brand-weak px-6 py-4 font-semibold">“{turn.coach}”</p>
              <Options
                options={turn.options}
                correct={turn.natural}
                reveal={reveal}
                compact={compact}
              />
              {reveal && turn.model ? (
                <p className="text-[0.8em] text-muted">
                  {turn.model}
                  {turn.tip ? ` · ${turn.tip}` : ""}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      );
    }
    case "eagle_match": {
      const rights = reveal
        ? b.pairs.map((p) => p.right)
        : shuffled(
            b.pairs.map((p) => p.right),
            b.id,
          );
      return (
        <div className={wrap} style={big}>
          <p className="font-semibold">{b.prompt}</p>
          <div className="grid grid-cols-2 gap-3">
            {b.pairs.map((p, i) => (
              <div key={i} className="contents">
                <span className="rounded-2xl bg-brand-weak px-4 py-2 font-semibold">{p.left}</span>
                <span
                  className={`rounded-2xl px-4 py-2 ${reveal ? "bg-success-weak font-semibold" : "bg-surface-2"}`}
                >
                  {rights[i]}
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case "time_detective": {
      const events = reveal ? b.events : shuffled(b.events, b.id);
      return (
        <div className={wrap} style={big}>
          <p className="font-semibold">🕵️ {b.prompt}</p>
          <ol className="space-y-2">
            {events.map((e, i) => (
              <li
                key={e}
                className={`flex gap-3 rounded-2xl px-4 py-2 ${reveal ? "bg-success-weak" : "bg-surface-2"}`}
              >
                <span className="font-bold">{reveal ? i + 1 : "•"}</span>
                {e}
              </li>
            ))}
          </ol>
        </div>
      );
    }
    case "mission_box":
      return (
        <div className={wrap} style={big}>
          <p className="font-brand font-bold">🎯 {b.title}</p>
          <p className="whitespace-pre-line">{b.task}</p>
          {b.whyItMatters ? <p className="text-[0.8em] text-muted">{b.whyItMatters}</p> : null}
        </div>
      );
    default:
      return <div className={wrap} />;
  }
}
