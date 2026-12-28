/*
 * K12-4b (owner 28/12): conduct ("rèn luyện") — behaviour records (positive, concern, IB learner
 * profile), shared with the family when the author chooses; GDPT conduct ratings of a homeroom
 * (Tốt / Khá / Đạt / Chưa đạt) for a term and for the year. Guardians see the ratings and the
 * shared records of their children; learners do not see this page.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BEHAVIOUR_CATEGORIES,
  CONDUCT_LABEL,
  CONDUCT_RATINGS,
  LEARNER_PROFILE,
  type BehaviourKind,
  type BehaviourRecord,
  type ConductRating,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { useChildren } from "../children";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const KIND: Record<BehaviourKind, { label: string; cls: string }> = {
  positive: { label: "Positive", cls: "bg-success-weak text-success-ink" },
  concern: { label: "Concern", cls: "bg-amber-weak text-amber-ink" },
  profile: { label: "Learner profile", cls: "bg-brand-weak text-brand-ink" },
};

export function ConductPage() {
  const s = useSignedIn();
  return s.role === "guardian" ? <FamilyConduct /> : <SchoolConduct />;
}

function FamilyConduct() {
  const { t } = useI18n();
  const s = useSignedIn();
  const { active } = useChildren(s);
  const q = useQuery({ queryKey: ["conduct"], queryFn: () => platformApi.conduct(s) });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const kids = q.data.children.filter((c) => !active || c.id === active);
  return (
    <section className="space-y-5">
      <PageHeader
        title="Conduct"
        subtitle="Your child's conduct ratings and what the school shared."
      />
      {!kids.length ? <EmptyState title="Nothing here yet." /> : null}
      {kids.map((c) => (
        <LearnerConduct
          key={c.id}
          learnerId={c.id}
          heading={q.data!.children.length > 1 ? c.name : t("Conduct")}
        />
      ))}
    </section>
  );
}

function LearnerConduct({ learnerId, heading }: { learnerId: string; heading: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["conduct", "learner", learnerId],
    queryFn: () => platformApi.conductLearner(s, learnerId),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return null;
  const v = q.data;
  return (
    <Card>
      <h2 className="font-semibold">{heading}</h2>
      {v.ratings.length ? (
        <ul className="mt-2 text-sm">
          {v.ratings.map((r, i) => (
            <li key={i}>
              <span className="text-muted">{r.termLabel}:</span>{" "}
              <span className="font-semibold">{t(CONDUCT_LABEL[r.rating])}</span>
              {r.comment ? ` · ${r.comment}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {v.canWrite ? <RecordForm learnerId={learnerId} /> : null}
      {v.records.length ? (
        <ul className="mt-3 space-y-2">
          {v.records.map((r) => (
            <RecordItem key={r.id} r={r} school={!v.family} />
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">{t("No record yet.")}</p>
      )}
    </Card>
  );
}

function RecordItem({
  r,
  school,
  withName,
}: {
  r: BehaviourRecord;
  school: boolean;
  withName?: boolean;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [follow, setFollow] = useState("");
  const act = async (body: object) => {
    const x = await platformApi.conductWrite(s, `/records/${r.id}`, body);
    if (x.ok) await qc.invalidateQueries({ queryKey: ["conduct"] });
  };
  return (
    <li className="border-t border-border pt-2 text-sm first:border-t-0">
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span className={`rounded-full px-2 py-0.5 ${KIND[r.kind].cls}`}>
          {t(KIND[r.kind].label)}
        </span>
        <span className="font-semibold">{t(r.category)}</span>
        {withName ? <span className="font-semibold text-ink">{r.learnerName}</span> : null}
        <span>
          {r.onDate} · {r.authorName}
        </span>
        {r.state ? <span>{t(r.state === "open" ? "Still open" : "Resolved")}</span> : null}
        {school ? <span>{t(r.shared ? "Shared with the family" : "School only")}</span> : null}
      </p>
      <p className="mt-1 whitespace-pre-line">{r.body}</p>
      {r.followUp ? (
        <p className="mt-1 text-xs text-muted">
          {t("Follow-up")}: {r.followUp}
        </p>
      ) : null}
      {school ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          {r.state === "open" ? (
            <>
              <input
                className={`${INPUT} min-w-48`}
                aria-label={t("Follow-up")}
                placeholder={t("Follow-up")}
                value={follow}
                onChange={(e) => setFollow(e.target.value)}
              />
              <button
                type="button"
                className="font-semibold text-brand hover:underline"
                onClick={() =>
                  void act({
                    action: "resolve",
                    ...(follow.trim() ? { followUp: follow.trim() } : {}),
                  })
                }
              >
                {t("Resolve")}
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="text-brand hover:underline"
            onClick={() => void act({ action: r.shared ? "unshare" : "share" })}
          >
            {t(r.shared ? "Stop sharing" : "Share with the family")}
          </button>
          {r.mine ? (
            <button
              type="button"
              className="text-muted underline"
              onClick={() => void act({ action: "hide" })}
            >
              {t("Remove")}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function RecordForm({ learnerId }: { learnerId: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [kind, setKind] = useState<BehaviourKind>("positive");
  const [category, setCategory] = useState<string>(BEHAVIOUR_CATEGORIES[0]);
  const [onDate, setOnDate] = useState(vnToday());
  const [body, setBody] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [shared, setShared] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const cats: readonly string[] = kind === "profile" ? LEARNER_PROFILE : BEHAVIOUR_CATEGORIES;
  return (
    <div className="mt-3 space-y-2 rounded-ogc border border-border p-2 text-sm">
      <div className="flex flex-wrap gap-2">
        <select
          className={INPUT}
          aria-label={t("Kind")}
          value={kind}
          onChange={(e) => {
            const k = e.target.value as BehaviourKind;
            setKind(k);
            setCategory(k === "profile" ? LEARNER_PROFILE[0]! : BEHAVIOUR_CATEGORIES[0]);
            setShared(k !== "concern");
          }}
        >
          {(Object.keys(KIND) as BehaviourKind[]).map((k) => (
            <option key={k} value={k}>
              {t(KIND[k].label)}
            </option>
          ))}
        </select>
        <select
          className={INPUT}
          aria-label={t("Category")}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {cats.map((c) => (
            <option key={c} value={c}>
              {t(c)}
            </option>
          ))}
        </select>
        <input
          className={INPUT}
          type="date"
          max={vnToday()}
          aria-label={t("Day")}
          value={onDate}
          onChange={(e) => setOnDate(e.target.value)}
        />
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          {t("Share with the family")}
        </label>
      </div>
      <textarea
        className={`${INPUT} w-full`}
        rows={2}
        maxLength={2000}
        aria-label={t("What happened")}
        placeholder={t("What happened")}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {kind === "concern" ? (
        <input
          className={`${INPUT} w-full`}
          maxLength={2000}
          aria-label={t("Follow-up")}
          placeholder={t("Follow-up (optional)")}
          value={followUp}
          onChange={(e) => setFollowUp(e.target.value)}
        />
      ) : null}
      <div className="flex items-center gap-2">
        <Button
          disabled={!body.trim()}
          onClick={async () => {
            const r = await platformApi.conductWrite(
              s,
              `/learners/${encodeURIComponent(learnerId)}/records`,
              {
                kind,
                category,
                onDate,
                body: body.trim(),
                ...(followUp.trim() ? { followUp: followUp.trim() } : {}),
                shared,
              },
            );
            setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
            if (r.ok) {
              setBody("");
              setFollowUp("");
              await qc.invalidateQueries({ queryKey: ["conduct"] });
            }
          }}
        >
          {t("Save the record")}
        </Button>
        {msg ? (
          <span role="status" className="text-xs text-danger">
            {msg}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function SchoolConduct() {
  const { t } = useI18n();
  const s = useSignedIn();
  const q = useQuery({ queryKey: ["conduct"], queryFn: () => platformApi.conduct(s) });
  const [find, setFind] = useState("");
  const [learner, setLearner] = useState<{ id: string; name: string } | null>(null);
  const found = useQuery({
    queryKey: ["contact", "find", find],
    queryFn: () => platformApi.contactLearners(s, find),
    enabled: find.trim().length >= 2,
  });
  const [homeroom, setHomeroom] = useState("");
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const gdptRooms = v.homerooms.filter((h) => h.gdpt);
  return (
    <section className="space-y-5">
      <PageHeader
        title="Conduct"
        subtitle="Behaviour records and learner profile recognitions; GDPT conduct ratings. A record reaches the family only when shared."
      />
      <Card>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t("Record for a learner")}
          <input
            className={`${INPUT} min-w-64`}
            placeholder={t("Type a name…")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </label>
        {found.data?.length && !learner ? (
          <ul className="mt-2 flex flex-wrap gap-2">
            {found.data.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  className="rounded-full border border-border px-3 py-1 text-sm hover:bg-surface-2"
                  onClick={() => setLearner(l)}
                >
                  {l.name}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {learner ? (
          <div className="mt-3">
            <button
              type="button"
              className="text-xs text-muted underline"
              onClick={() => setLearner(null)}
            >
              {t("Choose another learner")}
            </button>
            <LearnerConduct learnerId={learner.id} heading={learner.name} />
          </div>
        ) : null}
      </Card>
      {gdptRooms.length ? (
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{t("Conduct ratings (GDPT)")}</h2>
            <select
              className={INPUT}
              aria-label={t("Homeroom")}
              value={homeroom}
              onChange={(e) => setHomeroom(e.target.value)}
            >
              <option value="">{t("Choose a homeroom")}</option>
              {gdptRooms.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
          {homeroom ? <Ratings homeroom={homeroom} /> : null}
        </Card>
      ) : null}
      <Card>
        <h2 className="font-semibold">{t("Recent records")}</h2>
        {v.records.length ? (
          <ul className="mt-2 space-y-2">
            {v.records.map((r) => (
              <RecordItem key={r.id} r={r} school withName />
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">{t("No record yet.")}</p>
        )}
      </Card>
    </section>
  );
}

function Ratings({ homeroom }: { homeroom: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [term, setTerm] = useState("");
  const q = useQuery({
    queryKey: ["conduct", "ratings", homeroom, term],
    queryFn: () => platformApi.conductRatings(s, homeroom, term),
  });
  const [rows, setRows] = useState<Record<string, { rating: ConductRating | ""; comment: string }>>(
    {},
  );
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (q.data)
      setRows(
        Object.fromEntries(
          q.data.learners.map((l) => [l.id, { rating: l.rating ?? "", comment: l.comment ?? "" }]),
        ),
      );
  }, [q.data]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  return (
    <div className="mt-3 space-y-2">
      <select
        className={INPUT}
        aria-label={t("Rated for")}
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      >
        <option value="">{t("The whole year")}</option>
        {v.terms.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label}
          </option>
        ))}
      </select>
      <table className="w-full text-sm">
        <tbody>
          {v.learners.map((l) => (
            <tr key={l.id} className="border-t border-border">
              <td className="py-1 pr-3">{l.name}</td>
              <td className="py-1 pr-3">
                <select
                  className={INPUT}
                  aria-label={t("Rating for {name}", { name: l.name })}
                  value={rows[l.id]?.rating ?? ""}
                  onChange={(e) =>
                    setRows({
                      ...rows,
                      [l.id]: { ...rows[l.id]!, rating: e.target.value as ConductRating | "" },
                    })
                  }
                >
                  <option value="">—</option>
                  {CONDUCT_RATINGS.map((r) => (
                    <option key={r} value={r}>
                      {t(CONDUCT_LABEL[r])}
                    </option>
                  ))}
                </select>
              </td>
              <td className="py-1">
                <input
                  className={`${INPUT} w-full`}
                  maxLength={2000}
                  aria-label={t("Comment for {name}", { name: l.name })}
                  value={rows[l.id]?.comment ?? ""}
                  onChange={(e) =>
                    setRows({ ...rows, [l.id]: { ...rows[l.id]!, comment: e.target.value } })
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-2">
        <Button
          onClick={async () => {
            const r = await platformApi.conductWrite(s, "/ratings", {
              homeroomId: homeroom,
              term: v.term,
              rows: v.learners.map((l) => ({
                learnerId: l.id,
                rating: rows[l.id]?.rating || null,
                ...(rows[l.id]?.comment.trim() ? { comment: rows[l.id]!.comment.trim() } : {}),
              })),
            });
            setMsg(
              r.ok
                ? t("Saved {n} ratings.", { n: r.saved ?? 0 })
                : t("Could not save: {r}", { r: r.reason }),
            );
            if (r.ok) await qc.invalidateQueries({ queryKey: ["conduct"] });
          }}
        >
          {t("Save the ratings")}
        </Button>
        {msg ? (
          <span role="status" className="text-xs text-muted">
            {msg}
          </span>
        ) : null}
      </div>
    </div>
  );
}
