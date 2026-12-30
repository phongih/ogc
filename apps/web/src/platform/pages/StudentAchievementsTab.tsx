/*
 * SP-4b (owner 30/12): Student Profile › Achievements — the learner's titles (K12-4c), their
 * achievements and their house points this school year, from GET /v1/awards/learners/:id.
 * The school side adds achievements and points here as on the Awards page (same writes, same
 * rules); titles are nominated and approved on the Awards page. The family sees approved titles,
 * shared achievements, the house and the points. Houses are compared, never learners.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ACHIEVEMENT_LEVELS, type AchievementLevel } from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const LEVEL: Record<AchievementLevel, [string, string]> = {
  school: ["School", "bg-surface-2 text-muted"],
  city: ["City / province", "bg-brand-weak text-brand-ink"],
  national: ["National", "bg-amber-weak text-amber-ink"],
  international: ["International", "bg-success-weak text-success-ink"],
};
const STATE = {
  nominated: ["Nominated", "bg-amber-weak text-amber-ink"],
  approved: ["Approved", "bg-success-weak text-success-ink"],
  rejected: ["Rejected", "bg-danger-weak text-danger"],
} as const;

export function StudentAchievementsTab({ learnerId }: { learnerId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["awards", "learner", learnerId],
    queryFn: () => platformApi.learnerAwards(s, learnerId),
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState<AchievementLevel>("school");
  const [onDate, setOnDate] = useState(vnToday());
  const [issuer, setIssuer] = useState("");
  const [body, setBody] = useState("");
  const [shared, setShared] = useState(true);
  const [pts, setPts] = useState("1");
  const [reason, setReason] = useState("");
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const write = async (path: string, b: object) => {
    const r = await platformApi.awardsWrite(s, path, b);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
    if (r.ok) {
      await qc.invalidateQueries({ queryKey: ["awards"] });
      await qc.invalidateQueries({ queryKey: ["student-profile"] });
    }
    return r;
  };
  const approved = v.awards.filter((a) => a.state === "approved");
  const day = (ymd: string) =>
    new Date(`${ymd}T05:00:00Z`).toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  const tiles: [string, string, string][] = [
    [t("Titles"), String(approved.length), t("approved titles")],
    [
      t("Achievements"),
      String(v.achievements.length),
      v.achievements.some((a) => a.level !== "school")
        ? t("{n} beyond the school", {
            n: v.achievements.filter((a) => a.level !== "school").length,
          })
        : t("awards, certificates, competitions"),
    ],
    [
      t("House points"),
      v.house ? String(v.points.total) : "—",
      v.house ? t("for {h} this school year", { h: v.house.name }) : t("Not in a house."),
    ],
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {tiles.map(([k, val, h], i) => (
          <Card key={k}>
            <p className="text-xs uppercase tracking-wide text-muted">{k}</p>
            <p
              className="mt-1 text-3xl font-semibold"
              style={i === 2 && v.house ? { color: v.house.color } : undefined}
            >
              {val}
            </p>
            <p className="text-xs text-muted">{h}</p>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">🏅 {t("Titles")}</h3>
          {!v.family ? (
            <Link to="/awards" className="text-sm text-brand-ink underline">
              {t("Nominate on the Awards page")}
            </Link>
          ) : null}
        </div>
        {v.awards.length ? (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {v.awards.map((a) => (
              <li key={a.id} className="rounded-ogc border border-border px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{a.typeName}</span>
                  {!v.family ? (
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATE[a.state][1]}`}>
                      {t(STATE[a.state][0])}
                    </span>
                  ) : null}
                </div>
                <p className="text-xs text-muted">
                  {a.period}
                  {!v.family ? ` · ${t("nominated by {n}", { n: a.nominatedBy })}` : ""}
                </p>
                {a.note ? <p className="mt-1 text-sm">{a.note}</p> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">{t("No title yet.")}</p>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">🏆 {t("Achievements")}</h3>
          {v.canWrite && !adding ? (
            <Button variant="ghost" onClick={() => setAdding(true)}>
              {t("+ Add an achievement")}
            </Button>
          ) : null}
        </div>
        {adding ? (
          <div className="mt-3 grid gap-2 rounded-ogc border border-border p-3 text-sm sm:grid-cols-2">
            <input
              className={INPUT}
              maxLength={200}
              aria-label={t("Achievement")}
              placeholder={t("Achievement")}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input
              className={INPUT}
              maxLength={200}
              aria-label={t("Issued by")}
              placeholder={t("Issued by")}
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
            />
            <select
              className={INPUT}
              aria-label={t("Level")}
              value={level}
              onChange={(e) => setLevel(e.target.value as AchievementLevel)}
            >
              {ACHIEVEMENT_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {t(LEVEL[l][0])}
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
            <textarea
              className={`${INPUT} sm:col-span-2`}
              rows={2}
              maxLength={2000}
              aria-label={t("Details")}
              placeholder={t("Details")}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => setShared(e.target.checked)}
              />
              {t("Share with the family")}
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setAdding(false)}>
                {t("Cancel")}
              </Button>
              <Button
                disabled={!title.trim()}
                onClick={async () => {
                  const r = await write(`/learners/${encodeURIComponent(learnerId)}/achievements`, {
                    title: title.trim(),
                    level,
                    onDate,
                    ...(issuer.trim() ? { issuer: issuer.trim() } : {}),
                    ...(body.trim() ? { body: body.trim() } : {}),
                    shared,
                  });
                  if (r.ok) {
                    setTitle("");
                    setIssuer("");
                    setBody("");
                    setAdding(false);
                  }
                }}
              >
                {t("Add the achievement")}
              </Button>
            </div>
          </div>
        ) : null}
        {v.achievements.length ? (
          <ul className="mt-3 space-y-2">
            {v.achievements.map((a) => (
              <li key={a.id} className="flex gap-3 rounded-ogc border border-border px-3 py-2">
                <span className="w-24 shrink-0 text-xs text-muted">{day(a.onDate)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.title}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${LEVEL[a.level][1]}`}>
                      {t(LEVEL[a.level][0])}
                    </span>
                    {!v.family && !a.shared ? (
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">
                        {t("School only")}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted">
                    {[a.issuer, !v.family ? a.authorName : null].filter(Boolean).join(" · ")}
                  </p>
                  {a.body ? <p className="mt-1 text-sm">{a.body}</p> : null}
                  {v.canWrite ? (
                    <div className="mt-1 flex gap-3 text-xs">
                      <button
                        type="button"
                        className="text-brand hover:underline"
                        onClick={() =>
                          void write(`/achievements/${a.id}`, {
                            action: a.shared ? "unshare" : "share",
                          })
                        }
                      >
                        {t(a.shared ? "Stop sharing" : "Share with the family")}
                      </button>
                      {a.mine ? (
                        <button
                          type="button"
                          className="text-muted underline"
                          onClick={() => void write(`/achievements/${a.id}`, { action: "hide" })}
                        >
                          {t("Remove")}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : !adding ? (
          <p className="mt-2 text-sm text-muted">{t("No achievement recorded yet.")}</p>
        ) : null}
      </Card>

      <Card>
        <h3 className="font-semibold">🏠 {t("House points")}</h3>
        {v.house ? (
          <div
            className="mt-3 flex items-center gap-3 rounded-ogc px-3 py-2"
            style={{ background: `${v.house.color}1a` }}
          >
            <span className="h-4 w-4 rounded-full" style={{ background: v.house.color }} />
            <span className="font-medium">{v.house.name}</span>
            <span className="ml-auto text-sm">
              {t("{n} points this school year", { n: v.points.total })}
            </span>
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">{t("Not in a house.")}</p>
        )}
        {v.canWrite && v.house ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <input
              className={`${INPUT} w-16`}
              type="number"
              min={1}
              max={20}
              aria-label={t("Points")}
              value={pts}
              onChange={(e) => setPts(e.target.value)}
            />
            <input
              className={`${INPUT} min-w-56 flex-1`}
              maxLength={200}
              aria-label={t("Reason")}
              placeholder={t("Reason")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button
              variant="ghost"
              disabled={!reason.trim()}
              onClick={async () => {
                const r = await write(`/learners/${encodeURIComponent(learnerId)}/points`, {
                  points: Number(pts),
                  reason: reason.trim(),
                });
                if (r.ok) setReason("");
              }}
            >
              {t("Give points")}
            </Button>
          </div>
        ) : null}
        {v.points.recent.length ? (
          <ul className="mt-3 divide-y divide-border text-sm">
            {v.points.recent.map((p, i) => (
              <li key={i} className="flex items-center gap-3 py-1.5">
                <span className="w-10 font-semibold text-success-ink">+{p.points}</span>
                <span className="min-w-0 flex-1">{p.reason}</span>
                <span className="text-xs text-muted">
                  {day(new Date(Date.parse(p.at) + 7 * 3600_000).toISOString().slice(0, 10))} ·{" "}
                  {p.by}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
      {msg ? (
        <p role="status" className="text-sm text-danger">
          {msg}
        </p>
      ) : null}
    </div>
  );
}
