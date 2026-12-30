/*
 * PF-1 (owner 30/12): Portfolio, the school's side — a feed of posts on the students a teacher
 * teaches (every student for staff), by class; student posts waiting for review; my drafts; and
 * the composer: one photo, video or voice note for one student, a group, or the whole class.
 */
import { useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  SCROLL_ROW,
  Spinner,
  StatFilter,
} from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";
import { Composer, INPUT, PostCard } from "./portfolioParts";

type View = "all" | "pending" | "drafts";

export function PortfolioPage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [view, setView] = useState<View>("all");
  const [classId, setClassId] = useState("");
  const [composing, setComposing] = useState(false);
  const q = useInfiniteQuery({
    queryKey: ["portfolio-feed", view, classId],
    queryFn: ({ pageParam }) =>
      platformApi.portfolioFeed(s, {
        status: view,
        ...(classId ? { classId } : {}),
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.next ?? undefined,
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return <EmptyState title={t("Portfolio is for K-12 schools' teachers and staff.")} />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const first = q.data.pages[0]!;
  const posts = q.data.pages.flatMap((p) => p.posts);
  const refresh = () => qc.invalidateQueries({ queryKey: ["portfolio-feed"] });
  return (
    <section className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="Portfolio"
        subtitle="Evidence of learning: photos, videos, voice notes and reflections, for one student, a group or the whole class."
      />
      <div className="hidden grid-cols-3 gap-3 sm:grid">
        <StatFilter
          pressed={view === "all"}
          onClick={() => setView("all")}
          label={t("Feed")}
          value={view === "all" ? `${posts.length}${first.next ? "+" : ""}` : "—"}
          icon="book"
          tone="blue"
        />
        <StatFilter
          pressed={view === "pending"}
          onClick={() => setView(view === "pending" ? "all" : "pending")}
          label={t("Waiting for review")}
          value={first.pending}
          icon="clock"
          tone={first.pending ? "orange" : "green"}
        />
        <StatFilter
          pressed={view === "drafts"}
          onClick={() => setView(view === "drafts" ? "all" : "drafts")}
          label={t("My drafts")}
          value={first.drafts}
          icon="pointer"
          tone="purple"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${INPUT} min-w-0 flex-1 rounded-full px-3 py-1.5 sm:flex-none`}
          aria-label={t("Class")}
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
        >
          <option value="">{t("All my classes")}</option>
          {first.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.programme ? ` · ${c.programme}` : ""}
            </option>
          ))}
        </select>
        {!composing ? (
          <Button className="!py-1.5 sm:ml-auto" onClick={() => setComposing(true)}>
            {t("+ New post")}
          </Button>
        ) : null}
      </div>
      {composing ? (
        <Composer
          target={{
            kind: "class",
            classes: classId ? first.classes.filter((c) => c.id === classId) : first.classes,
          }}
          asLearner={false}
          storage={first.storage}
          defaults={{ shareStudents: false, shareFamilies: true }}
          onDone={() => {
            setComposing(false);
            void refresh();
          }}
        />
      ) : null}
      <div className={SCROLL_ROW}>
        {(
          [
            ["all", "Everything"],
            ["pending", "Waiting for review"],
            ["drafts", "My drafts"],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            aria-pressed={view === k}
            onClick={() => setView(k)}
            className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-sm ${
              view === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(l)}
            {k === "pending" && first.pending ? ` · ${first.pending}` : ""}
            {k === "drafts" && first.drafts ? ` · ${first.drafts}` : ""}
          </button>
        ))}
      </div>
      {posts.length ? (
        <ul className="space-y-3">
          {posts.map((p) => (
            <PostCard key={p.id} p={p} onChanged={refresh} feed />
          ))}
        </ul>
      ) : (
        <EmptyState
          title={t(
            view === "pending"
              ? "Nothing waiting for review."
              : view === "drafts"
                ? "No draft."
                : "No post yet: share the first photo or reflection.",
          )}
        />
      )}
      {q.hasNextPage ? (
        <Button
          variant="ghost"
          className="w-full"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {t("Older posts")}
        </Button>
      ) : null}
    </section>
  );
}
