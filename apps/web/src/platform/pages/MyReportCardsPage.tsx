/*
 * RC-2 (owner 28/12): a learner's report cards, and a guardian's children's — only the cards the
 * school released, the latest version of each. Opens on the web and in the Zalo Mini App.
 */
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";
import { useChildren } from "../children";
import { ReportCardView } from "../schoolReports";
import { HocBaCardView } from "../schoolHocBa";

export function MyReportCardsPage() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["my-report-cards"],
    queryFn: () => platformApi.myReportCards(s),
  });
  const { active } = useChildren(s); // the header's child switcher
  const hbq = useQuery({ queryKey: ["my-hoc-ba"], queryFn: () => platformApi.myHocBa(s) });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const learners = q.data.learners.filter((l) => !active || l.id === active);
  const hb = (hbq.data?.learners ?? []).filter(
    (l) => (!active || l.id === active) && l.cards.length,
  );
  return (
    <section className="space-y-5">
      <PageHeader title="Report cards" subtitle="The report cards the school has released." />
      {!learners.some((l) => l.cards.length) ? (
        <EmptyState
          title="No report card yet."
          hint="The school releases them after each period."
        />
      ) : (
        learners.map((l) => (
          <Card key={l.id}>
            {q.data.learners.length > 1 ? <h2 className="mb-2 font-semibold">{l.name}</h2> : null}
            {!l.cards.length ? (
              <p className="text-sm text-muted">{t("No report card yet.")}</p>
            ) : (
              <ul>
                {l.cards.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-sm first:border-t-0"
                  >
                    <span className="min-w-48 font-medium">{c.period}</span>
                    <span className="text-xs text-muted">
                      {c.programme} · {c.year} ·{" "}
                      {t("released {d}", {
                        d: new Date(c.releasedAt).toLocaleDateString("sv-SE", {
                          timeZone: "Asia/Ho_Chi_Minh",
                        }),
                      })}
                      {c.version > 1 ? ` · ${t("Version {v}", { v: c.version })}` : ""}
                    </span>
                    <Link
                      className="ml-auto text-xs font-semibold text-brand hover:underline"
                      to={`/my-report-cards/${c.id}`}
                    >
                      {t("Open the card")}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))
      )}
      {hb.length ? (
        <Card>
          <h2 className="mb-2 font-semibold">{t("GDPT học bạ")}</h2>
          <ul>
            {hb.flatMap((l) =>
              l.cards.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-sm first:border-t-0"
                >
                  <span className="min-w-48 font-medium">
                    {hbq.data!.learners.length > 1 ? `${l.name} · ` : ""}
                    {c.programme} · {c.year}
                  </span>
                  <span className="text-xs text-muted">
                    {t("released {d}", {
                      d: new Date(c.releasedAt).toLocaleDateString("sv-SE", {
                        timeZone: "Asia/Ho_Chi_Minh",
                      }),
                    })}
                    {c.version > 1 ? ` · ${t("Version {v}", { v: c.version })}` : ""}
                  </span>
                  <Link
                    className="ml-auto text-xs font-semibold text-brand hover:underline"
                    to={`/my-hoc-ba/${c.id}`}
                  >
                    {t("Open the học bạ")}
                  </Link>
                </li>
              )),
            )}
          </ul>
        </Card>
      ) : null}
    </section>
  );
}

/** HB-2: a released học bạ (the latest version) */
export function MyHocBaPage() {
  const t = useT();
  const s = useSignedIn();
  const { id = "" } = useParams();
  const q = useQuery({
    queryKey: ["my-hoc-ba", id],
    queryFn: () => platformApi.myHocBaCard(s, id),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <EmptyState title="This học bạ is not available: the school may have released a newer version." />
    );
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to="/my-report-cards" className="text-sm text-brand-ink underline">
          {t("← Report cards")}
        </Link>
        <Button variant="ghost" type="button" onClick={() => window.print()}>
          {t("Print")}
        </Button>
      </div>
      <HocBaCardView c={q.data} school={s.orgName} />
    </section>
  );
}

export function MyReportCardPage() {
  const t = useT();
  const s = useSignedIn();
  const { id = "" } = useParams();
  const q = useQuery({
    queryKey: ["my-report-card", id],
    queryFn: () => platformApi.myReportCard(s, id),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <EmptyState title="This card is not available: the school may have released a newer version." />
    );
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to="/my-report-cards" className="text-sm text-brand-ink underline">
          {t("← Report cards")}
        </Link>
        <Button variant="ghost" type="button" onClick={() => window.print()}>
          {t("Print")}
        </Button>
      </div>
      <ReportCardView c={q.data} school={s.orgName} />
    </section>
  );
}
