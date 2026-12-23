/*
 * W-1 (owner 21/12): "Words I know" — the words of the vocabulary cards in lessons the learner
 * completed. Review the ones that are due as flip cards (Remembered / Not yet): a word comes back
 * later each time it is remembered (1, 2, 4, 8, 16 days), tomorrow when it is not. Reviewing 5
 * words in a day earns XP. A guardian sees each child's words, read-only.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { LearnedWord, MyWords } from "@ogc/contracts";
import { WORDS_PER_DAY } from "@ogc/contracts";
import { Button, Chip, EmptyState, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { useT } from "../../i18n";
import { Mascot } from "../../features/learner/Mascot";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { useChildren } from "../children";
import { PlatformClassCoursePlayerApi } from "../courses";

const httpsImage = (u: string) => /^https:\/\//.test(u);

function Boxes({ box }: { box: number }) {
  const t = useT();
  return (
    <span className="flex gap-0.5" aria-label={t("Box {n} of 5", { n: box })}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`h-1.5 w-3 rounded-full ${i <= box ? "bg-success" : "bg-surface-2"}`}
        />
      ))}
    </span>
  );
}

function Review({ w, list, onDone }: { w: MyWords; list: LearnedWord[]; onDone: () => void }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [right, setRight] = useState(0);
  const mark = useMutation({
    mutationFn: (remembered: boolean) => platformApi.reviewWord(s, list[i]!.key, remembered),
    onSuccess: (_r, remembered) => {
      if (remembered) setRight((n) => n + 1);
      setFlipped(false);
      setI((n) => n + 1);
      void qc.invalidateQueries({ queryKey: ["my-words"] });
      void qc.invalidateQueries({ queryKey: ["my-shop"] });
    },
  });
  const card = list[i];
  const reviewed = w.reviewedToday;
  const say = !card
    ? t("You reviewed {n} words. Well done!", { n: list.length })
    : flipped
      ? t("Did you remember it? Be honest — it helps you learn.")
      : i === 0
        ? t("Let's see which words you remember!")
        : t("Next word — what does it mean?");
  const mood = !card ? "celebrating" : flipped ? "thinking" : i === 0 ? "welcome" : "encouraging";
  return (
    <div className="ogc-learn-card grid gap-5 rounded-[1.75rem] bg-surface p-5 md:grid-cols-[1fr_13rem]">
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-semibold">
            {card ? t("Word {n} of {total}", { n: i + 1, total: list.length }) : t("Done!")}
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onDone}
            className="rounded-full bg-surface-2 px-3 py-1 text-xs font-semibold"
          >
            {t("Stop")}
          </button>
        </div>
        {card ? (
          <>
            <button
              type="button"
              onClick={() => setFlipped((f) => !f)}
              aria-label={flipped ? t("Show the word") : t("Show the meaning")}
              className="flex min-h-[15rem] w-full flex-col items-center justify-center gap-3 rounded-3xl border-2 border-border bg-gradient-to-br from-[#eaf6ff] to-[#f3ecff] p-6 text-center transition hover:shadow-md"
            >
              {!flipped ? (
                <>
                  {httpsImage(card.imageUrl) ? (
                    <img
                      src={card.imageUrl}
                      alt=""
                      className="h-28 w-28 rounded-2xl object-cover"
                    />
                  ) : null}
                  <span className="font-brand text-4xl font-extrabold">{card.word}</span>
                  <span className="text-xs text-muted">{t("Tap to see the meaning")}</span>
                </>
              ) : (
                <>
                  <span className="font-brand text-2xl font-bold">{card.word}</span>
                  {card.translation ? (
                    <span className="text-xl font-semibold text-success">{card.translation}</span>
                  ) : null}
                  {card.meaning ? <span className="text-base">{card.meaning}</span> : null}
                  {card.example ? (
                    <span className="text-sm italic text-muted">“{card.example}”</span>
                  ) : null}
                </>
              )}
            </button>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="ghost"
                className="!flex-1 !border-2 !py-3"
                disabled={!flipped || mark.isPending}
                onClick={() => mark.mutate(false)}
              >
                {t("Not yet")}
              </Button>
              <Button
                className="!flex-1 !bg-success !py-3 font-brand"
                disabled={!flipped || mark.isPending}
                onClick={() => mark.mutate(true)}
              >
                {t("I remembered")}
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-3 rounded-3xl bg-success-weak p-6 text-center">
            <p className="font-brand text-2xl font-bold">
              🎉 {t("{n} of {total} remembered", { n: right, total: list.length })}
            </p>
            <p className="text-sm">
              {reviewed >= WORDS_PER_DAY
                ? t("Today's word practice is done — XP earned!")
                : t("Review {n} more words today to earn XP.", { n: WORDS_PER_DAY - reviewed })}
            </p>
            <Button onClick={onDone}>{t("Back to my words")}</Button>
          </div>
        )}
      </div>
      <div className="order-first md:order-none">
        <div className="md:hidden">
          <Mascot say={say} mood={mood} keepSay={!!card && flipped} compact />
        </div>
        <div className="hidden md:block">
          <Mascot say={say} mood={mood} keepSay={!!card && flipped} />
        </div>
      </div>
    </div>
  );
}

function OneLearner({ w }: { w: MyWords }) {
  const t = useT();
  const [reviewing, setReviewing] = useState<LearnedWord[] | null>(null);
  const due = useMemo(() => w.words.filter((x) => !x.dueOn || x.dueOn <= w.today), [w]);
  const known = w.words.filter((x) => x.known).length;
  if (reviewing) return <Review w={w} list={reviewing} onDone={() => setReviewing(null)} />;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("Words learned")} value={w.words.length} icon="book" tone="blue" />
        <StatTile label={t("Known well")} value={known} icon="check" tone="green" />
        <StatTile label={t("To review today")} value={due.length} icon="clock" tone="orange" />
        <StatTile
          label={t("Reviewed today")}
          value={`${Math.min(w.reviewedToday, WORDS_PER_DAY)}/${WORDS_PER_DAY}`}
          hint={t("for today's XP")}
          icon="star"
          tone="purple"
        />
      </div>
      {w.canReview && due.length ? (
        <div className="ogc-proposed flex flex-wrap items-center gap-3 rounded-2xl border p-4">
          <div className="min-w-0 flex-1">
            <p className="font-brand text-lg font-bold">{t("Time to review!")}</p>
            <p className="text-sm">{t("{n} words are waiting for you.", { n: due.length })}</p>
          </div>
          <Button
            className="!bg-success !px-6 font-brand"
            onClick={() => setReviewing(due.slice(0, 20))}
          >
            {t("Review now")}
          </Button>
        </div>
      ) : null}
      {w.words.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {w.words.map((x) => (
            <div
              key={x.key}
              className="ogc-learn-card flex flex-col gap-1.5 rounded-2xl bg-surface p-3"
              title={x.from}
            >
              {httpsImage(x.imageUrl) ? (
                <img
                  src={x.imageUrl}
                  alt=""
                  loading="lazy"
                  className="h-20 w-full rounded-xl object-cover"
                />
              ) : null}
              <span className="font-brand text-lg font-bold leading-tight">{x.word}</span>
              {x.translation ? <span className="text-sm text-success">{x.translation}</span> : null}
              <span className="mt-auto flex items-center justify-between gap-2 pt-1">
                <Boxes box={x.box} />
                {x.known ? <Chip tone="success">{t("Known")}</Chip> : null}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          title="No words yet"
          hint="Words from the vocabulary cards of the lessons you complete appear here."
        />
      )}
      {w.canReview ? (
        <p className="text-xs text-muted">
          {t(
            "A word you remember comes back later each time (1, 2, 4, 8, 16 days); one you forget comes back tomorrow.",
          )}{" "}
          <Link to="/my-rewards" className="text-brand hover:underline">
            {t("Rewards")} →
          </Link>
        </p>
      ) : null}
    </div>
  );
}

export function WordsPage() {
  const s = useSignedIn();
  const { active } = useChildren(s); // GU-2
  const q = useQuery({
    queryKey: ["my-words", s.principalId],
    queryFn: () => platformApi.myWords(s),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError)
    return <ErrorState message="Could not load your words." onRetry={() => q.refetch()} />;
  const list = (q.data ?? []).filter(
    (w) => s.role !== "guardian" || !active || w.learnerId === active,
  );
  return (
    <PlatformClassCoursePlayerApi>
      <section className="ogc-learn-sky space-y-6 rounded-[2rem] p-4 sm:p-6">
        <PageHeader
          title="Words I know"
          subtitle="The words from your lessons — review them so they stay."
        />
        {list.map((w) => (
          <div key={w.learnerId} className="space-y-3">
            {list.length > 1 || !w.canReview ? (
              <h2 className="font-brand text-xl font-bold">{w.name}</h2>
            ) : null}
            <OneLearner w={w} />
          </div>
        ))}
      </section>
    </PlatformClassCoursePlayerApi>
  );
}

/** Learner home: "Time to review!" when words are due. */
export function WordsDueCard() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["my-words", s.principalId],
    queryFn: () => platformApi.myWords(s),
  });
  const w = q.data?.[0];
  if (!w || !w.canReview || w.due === 0) return null;
  return (
    <Link
      to="/my-words"
      className="ogc-proposed flex items-center gap-3 rounded-2xl border p-4 transition hover:shadow-sm"
    >
      <span className="text-2xl" aria-hidden="true">
        📚
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-brand font-bold">{t("Time to review!")}</span>
        <span className="block text-sm">{t("{n} words are waiting for you.", { n: w.due })}</span>
      </span>
      <span className="font-semibold text-brand">{t("Review now")} →</span>
    </Link>
  );
}
