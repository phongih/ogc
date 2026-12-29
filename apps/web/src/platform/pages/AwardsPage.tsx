/*
 * K12-4c (owner 29/12): awards — titles at the end of a term or year (OGC suggests by the rule,
 * the school nominates, the programme's coordinator approves, not the nominator), achievements
 * (shared with the family on choice), house points (houses compared, never learners). Guardians
 * see approved titles, shared achievements, their child's house and points.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ACHIEVEMENT_LEVELS,
  CONDUCT_LABEL,
  CONDUCT_RATINGS,
  type AchievementLevel,
  type AwardsOverview,
  type ConductRating,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { useChildren } from "../children";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const LEVEL_LABEL: Record<AchievementLevel, string> = {
  school: "School",
  city: "City / province",
  national: "National",
  international: "International",
};

export function AwardsPage() {
  const s = useSignedIn();
  return s.role === "guardian" ? <FamilyAwards /> : <SchoolAwards />;
}

function useWrite() {
  const s = useSignedIn();
  const qc = useQueryClient();
  const { t } = useI18n();
  const [msg, setMsg] = useState<string | null>(null);
  const write = async (path: string, body: object) => {
    const r = await platformApi.awardsWrite(s, path, body);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
    if (r.ok) await qc.invalidateQueries({ queryKey: ["awards"] });
    return r;
  };
  return { write, msg };
}

function FamilyAwards() {
  const s = useSignedIn();
  const { active } = useChildren(s);
  const q = useQuery({ queryKey: ["conduct"], queryFn: () => platformApi.conduct(s) });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const kids = q.data.children.filter((c) => !active || c.id === active);
  return (
    <section className="space-y-5">
      <PageHeader title="Awards" subtitle="Titles, achievements and house points of your child." />
      {!kids.length ? <EmptyState title="Nothing here yet." /> : null}
      {kids.map((c) => (
        <LearnerAwards key={c.id} learnerId={c.id} heading={c.name} />
      ))}
    </section>
  );
}

function LearnerAwards({
  learnerId,
  heading,
  overview,
}: {
  learnerId: string;
  heading: string;
  overview?: AwardsOverview;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const { write, msg } = useWrite();
  const q = useQuery({
    queryKey: ["awards", "learner", learnerId],
    queryFn: () => platformApi.learnerAwards(s, learnerId),
  });
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState<AchievementLevel>("school");
  const [onDate, setOnDate] = useState(vnToday());
  const [issuer, setIssuer] = useState("");
  const [shared, setShared] = useState(true);
  const [pts, setPts] = useState("1");
  const [reason, setReason] = useState("");
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return null;
  const v = q.data;
  return (
    <Card>
      <h2 className="font-semibold">{heading}</h2>
      <h3 className="mt-2 text-sm font-semibold">{t("Titles")}</h3>
      {v.awards.length ? (
        <ul className="text-sm">
          {v.awards.map((a) => (
            <li key={a.id}>
              <span className="font-medium">{a.typeName}</span> · {a.period}
              {!v.family ? (
                <span className="text-xs text-muted"> · {t(STATE[a.state])}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("None yet.")}</p>
      )}
      <h3 className="mt-3 text-sm font-semibold">{t("Achievements")}</h3>
      {v.achievements.length ? (
        <ul className="text-sm">
          {v.achievements.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{a.title}</span>
              <span className="text-xs text-muted">
                {t(LEVEL_LABEL[a.level])} · {a.onDate}
                {a.issuer ? ` · ${a.issuer}` : ""}
              </span>
              {v.canWrite ? (
                <>
                  <button
                    type="button"
                    className="text-xs text-brand hover:underline"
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
                      className="text-xs text-muted underline"
                      onClick={() => void write(`/achievements/${a.id}`, { action: "hide" })}
                    >
                      {t("Remove")}
                    </button>
                  ) : null}
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("None yet.")}</p>
      )}
      {v.canWrite ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <input
            className={`${INPUT} min-w-56`}
            maxLength={200}
            aria-label={t("Achievement")}
            placeholder={t("Achievement")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <select
            className={INPUT}
            aria-label={t("Level")}
            value={level}
            onChange={(e) => setLevel(e.target.value as AchievementLevel)}
          >
            {ACHIEVEMENT_LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(LEVEL_LABEL[l])}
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
          <input
            className={INPUT}
            maxLength={200}
            aria-label={t("Issued by")}
            placeholder={t("Issued by")}
            value={issuer}
            onChange={(e) => setIssuer(e.target.value)}
          />
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            {t("Share with the family")}
          </label>
          <Button
            variant="ghost"
            disabled={!title.trim()}
            onClick={async () => {
              const r = await write(`/learners/${encodeURIComponent(learnerId)}/achievements`, {
                title: title.trim(),
                level,
                onDate,
                ...(issuer.trim() ? { issuer: issuer.trim() } : {}),
                shared,
              });
              if (r.ok) setTitle("");
            }}
          >
            {t("Add the achievement")}
          </Button>
        </div>
      ) : null}
      <h3 className="mt-3 text-sm font-semibold">{t("House points")}</h3>
      {v.house ? (
        <p className="text-sm">
          <span
            className="mr-1 inline-block h-3 w-3 rounded-full align-middle"
            style={{ background: v.house.color }}
          />
          {v.house.name} · {t("{n} points this school year", { n: v.points.total })}
        </p>
      ) : (
        <p className="text-sm text-muted">{t("Not in a house.")}</p>
      )}
      {overview?.canManage ? (
        <label className="mt-1 flex items-center gap-2 text-xs">
          {t("House")}
          <select
            className={INPUT}
            value={v.house?.id ?? ""}
            onChange={(e) =>
              void write("/houses/members", {
                houseId: e.target.value || null,
                learnerIds: [learnerId],
              })
            }
          >
            <option value="">—</option>
            {overview.houses.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {v.canWrite && v.house ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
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
            className={`${INPUT} min-w-56`}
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
        <ul className="mt-1 text-xs text-muted">
          {v.points.recent.map((p, i) => (
            <li key={i}>
              +{p.points} · {p.reason} ·{" "}
              {new Date(p.at).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" })} ·{" "}
              {p.by}
            </li>
          ))}
        </ul>
      ) : null}
      {msg ? (
        <p role="status" className="mt-2 text-xs text-danger">
          {msg}
        </p>
      ) : null}
    </Card>
  );
}

const STATE = { nominated: "Nominated", approved: "Approved", rejected: "Rejected" } as const;

function SchoolAwards() {
  const { t } = useI18n();
  const s = useSignedIn();
  const q = useQuery({ queryKey: ["awards"], queryFn: () => platformApi.awards(s) });
  const { write, msg } = useWrite();
  const [find, setFind] = useState("");
  const [learner, setLearner] = useState<{ id: string; name: string } | null>(null);
  const found = useQuery({
    queryKey: ["contact", "find", find],
    queryFn: () => platformApi.contactLearners(s, find),
    enabled: find.trim().length >= 2,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const waiting = v.awards.filter((a) => a.state === "nominated");
  return (
    <section className="space-y-5">
      <PageHeader
        title="Awards"
        subtitle="Titles at the end of a term or year, achievements, house points. Houses are compared, never learners."
      />
      <Titles v={v} />
      <Card>
        <h2 className="font-semibold">{t("Nominations")}</h2>
        {waiting.length ? (
          <ul className="mt-2 text-sm">
            {waiting.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center gap-2 border-t border-border py-1 first:border-t-0"
              >
                <span className="font-medium">{a.learnerName}</span>
                <span className="text-xs text-muted">
                  {a.typeName} · {a.period} · {t("by {n}", { n: a.nominatedBy })}
                </span>
                {a.canDecide ? (
                  <span className="ml-auto flex gap-2">
                    <Button
                      variant="ghost"
                      onClick={() => void write(`/${a.id}`, { action: "approve" })}
                    >
                      {t("Approve")}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => void write(`/${a.id}`, { action: "reject" })}
                    >
                      {t("Reject")}
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">{t("No nomination waiting.")}</p>
        )}
        {msg ? (
          <p role="status" className="mt-2 text-xs text-danger">
            {msg}
          </p>
        ) : null}
      </Card>
      <Houses v={v} />
      <Card>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {t("A learner's awards")}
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
            <LearnerAwards learnerId={learner.id} heading={learner.name} overview={v} />
          </div>
        ) : null}
      </Card>
    </section>
  );
}

function Titles({ v }: { v: AwardsOverview }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const { write, msg } = useWrite();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [programmeId, setProgrammeId] = useState("");
  const [scope, setScope] = useState<"term" | "year">("term");
  const [minAverage, setMinAverage] = useState("");
  const [minEach, setMinEach] = useState("");
  const [minConduct, setMinConduct] = useState<ConductRating | "">("");
  // nominate
  const [typeId, setTypeId] = useState("");
  const [prog, setProg] = useState("");
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const type = v.types.find((x) => x.id === typeId);
  const programme = v.programmes.find((p) => p.id === (type?.programmeId ?? prog));
  const ready = !!type && !!programme && (type.scope === "year" || !!term);
  const sug = useQuery({
    queryKey: ["awards", "suggest", typeId, programme?.id, term],
    queryFn: () =>
      platformApi.awardSuggest(s, typeId, programme!.id, type!.scope === "term" ? term : ""),
    enabled: ready,
    retry: false,
  });
  const n = (x: string) => (x.trim() === "" ? null : Number(x));
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t("Titles")}</h2>
        {v.canManage ? (
          <button
            type="button"
            className="text-sm font-semibold text-brand hover:underline"
            onClick={() => setAdding(!adding)}
          >
            {t("+ Title")}
          </button>
        ) : null}
      </div>
      {v.types.length ? (
        <ul className="mt-1 text-sm">
          {v.types.map((x) => (
            <li key={x.id}>
              <span className="font-medium">{x.name}</span>{" "}
              <span className="text-xs text-muted">
                {x.programme ?? t("All programmes")} ·{" "}
                {t(x.scope === "term" ? "Each term" : "The year")}
                {x.minAverage !== null ? ` · ${t("average ≥ {n}", { n: x.minAverage })}` : ""}
                {x.minEach !== null ? ` · ${t("every grade ≥ {n}", { n: x.minEach })}` : ""}
                {x.minConduct
                  ? ` · ${t("conduct {c} or better", { c: t(CONDUCT_LABEL[x.minConduct]) })}`
                  : ""}
                {!x.active ? ` · ${t("not in use")}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted">{t("No title yet.")}</p>
      )}
      {adding ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-ogc border border-border p-2 text-sm">
          <input
            className={`${INPUT} min-w-56`}
            maxLength={120}
            aria-label={t("Title name")}
            placeholder={t("Title name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <select
            className={INPUT}
            aria-label={t("Programme")}
            value={programmeId}
            onChange={(e) => setProgrammeId(e.target.value)}
          >
            <option value="">{t("All programmes")}</option>
            {v.programmes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            className={INPUT}
            aria-label={t("Term or year")}
            value={scope}
            onChange={(e) => setScope(e.target.value as "term" | "year")}
          >
            <option value="term">{t("Each term")}</option>
            <option value="year">{t("The year")}</option>
          </select>
          <input
            className={`${INPUT} w-28`}
            type="number"
            step="any"
            aria-label={t("Average at least")}
            placeholder={t("Average at least")}
            value={minAverage}
            onChange={(e) => setMinAverage(e.target.value)}
          />
          <input
            className={`${INPUT} w-28`}
            type="number"
            step="any"
            aria-label={t("Every grade at least")}
            placeholder={t("Every grade at least")}
            value={minEach}
            onChange={(e) => setMinEach(e.target.value)}
          />
          <select
            className={INPUT}
            aria-label={t("Conduct at least")}
            value={minConduct}
            onChange={(e) => setMinConduct(e.target.value as ConductRating | "")}
          >
            <option value="">{t("Conduct: any")}</option>
            {CONDUCT_RATINGS.map((r) => (
              <option key={r} value={r}>
                {t(CONDUCT_LABEL[r])}
              </option>
            ))}
          </select>
          <Button
            disabled={!name.trim()}
            onClick={async () => {
              const r = await write("/types", {
                programmeId: programmeId || null,
                name: name.trim(),
                scope,
                minAverage: n(minAverage),
                minEach: n(minEach),
                minConduct: minConduct || null,
                description: "",
                active: true,
              });
              if (r.ok) {
                setAdding(false);
                setName("");
              }
            }}
          >
            {t("Save the title")}
          </Button>
        </div>
      ) : null}
      {v.types.some((x) => x.active) ? (
        <div className="mt-3 space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{t("Nominate")}</span>
            <select
              className={INPUT}
              aria-label={t("Award title")}
              value={typeId}
              onChange={(e) => {
                setTypeId(e.target.value);
                setPicked(new Set());
              }}
            >
              <option value="">{t("Choose a title")}</option>
              {v.types
                .filter((x) => x.active)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
            {type && !type.programmeId ? (
              <select
                className={INPUT}
                aria-label={t("Programme")}
                value={prog}
                onChange={(e) => setProg(e.target.value)}
              >
                <option value="">{t("Choose a programme")}</option>
                {v.programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            ) : null}
            {type?.scope === "term" && programme ? (
              <select
                className={INPUT}
                aria-label={t("Term")}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              >
                <option value="">{t("Choose a term")}</option>
                {programme.terms.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
          {ready && sug.data ? (
            sug.data.length ? (
              <>
                <p className="text-xs text-muted">
                  {t("Learners who meet the rule (OGC suggests; you choose):")}
                </p>
                <ul className="max-h-72 overflow-auto">
                  {sug.data.map((x) => (
                    <li key={x.learnerId}>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={picked.has(x.learnerId)}
                          onChange={(e) => {
                            const p = new Set(picked);
                            if (e.target.checked) p.add(x.learnerId);
                            else p.delete(x.learnerId);
                            setPicked(p);
                          }}
                        />
                        {x.name}
                        <span className="text-xs text-muted">
                          {x.average !== null ? `${t("average")} ${x.average}` : ""}
                          {x.lowest !== null ? ` · ${t("lowest")} ${x.lowest}` : ""}
                          {x.conduct ? ` · ${t(CONDUCT_LABEL[x.conduct])}` : ""}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <Button
                  disabled={!picked.size}
                  onClick={async () => {
                    const r = await write("/nominate", {
                      typeId,
                      yearId: programme!.yearId,
                      termId: type!.scope === "term" ? term : null,
                      learnerIds: [...picked],
                    });
                    if (r.ok) setPicked(new Set());
                  }}
                >
                  {t("Nominate {n}", { n: picked.size })}
                </Button>
              </>
            ) : (
              <p className="text-xs text-muted">
                {t("No learner meets the rule (or all are nominated).")}
              </p>
            )
          ) : null}
        </div>
      ) : null}
      {msg ? (
        <p role="status" className="mt-2 text-xs text-danger">
          {msg}
        </p>
      ) : null}
    </Card>
  );
}

function Houses({ v }: { v: AwardsOverview }) {
  const { t } = useI18n();
  const { write, msg } = useWrite();
  const [name, setName] = useState("");
  const [color, setColor] = useState("#2563eb");
  return (
    <Card>
      <h2 className="font-semibold">{t("Houses")}</h2>
      {v.houses.length ? (
        <ul className="mt-2 space-y-1 text-sm">
          {v.houses.map((h) => (
            <li key={h.id} className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 rounded-full" style={{ background: h.color }} />
              <span className="font-medium">{h.name}</span>
              <span className="text-xs text-muted">
                {t("{n} points", { n: h.points })} · {t("{n} members", { n: h.members })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted">{t("No house yet.")}</p>
      )}
      {v.canManage ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <input
            className={INPUT}
            maxLength={60}
            aria-label={t("House name")}
            placeholder={t("House name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            className={INPUT}
            type="color"
            aria-label={t("Colour")}
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
          <Button
            variant="ghost"
            disabled={!name.trim()}
            onClick={async () => {
              const r = await write("/houses", { name: name.trim(), color, active: true });
              if (r.ok) setName("");
            }}
          >
            {t("+ House")}
          </Button>
        </div>
      ) : null}
      {msg ? (
        <p role="status" className="mt-2 text-xs text-danger">
          {msg}
        </p>
      ) : null}
    </Card>
  );
}
