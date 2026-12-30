/*
 * RC-1 (owner 28/12): report cards. The academic manager sets the year's report periods (the term
 * reported, the dates — chosen when they decide — and the card's parts); for a period, each
 * learner's card is checked (design §5.6) before it goes out; homeroom teachers write their
 * comment; a card opens as a page to read or print. Approval and release come with RC-2.
 */
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CORE_STATUS,
  IDU_CRITERIA,
  TOK_GRADES,
  type CoreStatus,
  type ReportCore,
  type ReportCoreKind,
} from "@ogc/contracts";
import type {
  ReportIssue,
  ReportLearnerRow,
  ReportPeriod,
  ReportPeriodsView,
  ReportCard,
  ReportCardState,
  ReportSections,
  SchoolOverview,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../ui";
import { useI18n, useT } from "../i18n";
import { atlLevelText, atlSkillText } from "./atlText";
import { ApiError, platformApi } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT, Problem, useSchoolWrite } from "./schoolKit";

const CORE_NAME: Record<ReportCoreKind, string> = {
  idu: "Interdisciplinary unit (IDU)",
  tok: "Theory of knowledge (TOK)",
  ee: "Extended essay",
  cas: "CAS",
};
const STATUS_NAME: Record<CoreStatus, string> = {
  on_track: "On track",
  needs_attention: "Needs attention",
  at_risk: "At risk",
  complete: "Complete",
};

const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

export function issueText(i: ReportIssue, t: ReturnType<typeof useT>): string {
  switch (i.code) {
    case "grade_missing":
      return t("{s}: no term grade", { s: i.subject });
    case "grade_not_final":
      return t("{s}: term grade not finalised", { s: i.subject });
    case "comment_missing":
      return t("{s}: no comment", { s: i.subject });
    case "other_name":
      return t("{s}: the comment names {n}", { s: i.subject, n: i.name });
    case "no_level":
      return t("{s}: no criterion level", { s: i.subject });
    case "criteria_incomplete":
      return t("{s}: not all criteria have a level", { s: i.subject });
    case "homeroom_comment_missing":
      return t("No homeroom comment");
    case "attendance_unmarked":
      return t("{n} sessions of the term not marked", { n: i.sessions });
    case "atl_missing":
      return t("{s}: no ATL level", { s: i.subject });
    case "core_missing":
      return t("{k} not written", { k: t(CORE_NAME[i.kind]) });
    case "units_missing":
      return t("No unit of inquiry in the term's plans");
  }
}

/** RC-2: where a card stands, in a word, and its tone */
export function stateChip(st: ReportCardState): { label: string; tone: string } {
  if (st.version && st.changedSinceRelease)
    return { label: "Changed since release", tone: "bg-amber-weak text-amber-ink" };
  if (st.version) return { label: "Released", tone: "bg-success-weak text-success-ink" };
  if (st.approved) return { label: "Approved", tone: "bg-brand-weak text-brand-ink" };
  if (st.changedSinceApproval)
    return { label: "Changed since approval", tone: "bg-amber-weak text-amber-ink" };
  return { label: "Draft", tone: "bg-surface-2 text-muted" };
}
const HELD: Record<string, string> = {
  issues: "something to fix",
  not_approved: "not approved",
  changed_since_approval: "changed since approval",
  already_released: "already released",
  reason_required: "a reason is needed to reissue",
  not_found: "not found",
};

export function ReportCardsTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const s = useSignedIn();
  const years = useMemo(
    () =>
      o.years
        .filter((y) => o.programmes.find((p) => p.id === y.programmeId)?.kind === "core")
        .map((y) => ({
          ...y,
          name: `${o.programmes.find((p) => p.id === y.programmeId)?.name ?? ""} · ${y.label}`,
        })),
    [o],
  );
  const [yearId, setYearId] = useState(
    () => years.find((y) => y.current)?.id ?? years[0]?.id ?? "",
  );
  const [periodId, setPeriodId] = useState("");
  const [editing, setEditing] = useState<ReportPeriod | "new" | null>(null);
  const q = useQuery({
    queryKey: ["school", "report-periods", yearId],
    queryFn: () => platformApi.reportPeriods(s, yearId),
    enabled: !!yearId,
  });
  if (!years.length) return <p className="text-sm text-muted">{t("No school year yet.")}</p>;
  const v = q.data;
  const period = v?.periods.find((p) => p.id === periodId) ?? v?.periods[0];
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 className="font-semibold">{t("Report cards")}</h2>
            <p className="text-sm text-muted">
              {t(
                "The academic manager sets the report periods and their dates. Before a card goes out, OGC checks it: term grades finalised, comments written (and naming the right learner), criteria levels, the homeroom comment, attendance marked.",
              )}
            </p>
          </div>
          <select
            className={INPUT}
            aria-label={t("School year")}
            value={yearId}
            onChange={(e) => {
              setYearId(e.target.value);
              setPeriodId("");
              setEditing(null);
            }}
          >
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name}
              </option>
            ))}
          </select>
        </div>
        {v ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {v.periods.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriodId(p.id)}
                className={`rounded-full border px-3 py-1 text-sm ${
                  period?.id === p.id
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border bg-surface text-muted hover:bg-surface-2"
                }`}
              >
                {p.label}
                {p.closesOn ? (
                  <span className="ml-1 text-xs text-muted">· {p.closesOn}</span>
                ) : null}
              </button>
            ))}
            {v.canManage ? (
              <Button variant="ghost" onClick={() => setEditing("new")}>
                {t("+ Report period")}
              </Button>
            ) : null}
            {v.canManage && period ? (
              <Button variant="ghost" onClick={() => setEditing(period)}>
                {t("Edit this period")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>
      {q.isLoading ? (
        <Spinner label="Loading" />
      ) : q.isError || !v ? (
        <ErrorState message="Could not load." onRetry={() => q.refetch()} />
      ) : (
        <>
          {editing ? (
            <PeriodForm
              preset={
                o.programmes.find((g) => g.id === years.find((y) => y.id === yearId)?.programmeId)
                  ?.preset ?? ""
              }
              v={v}
              p={editing === "new" ? null : editing}
              onDone={(id) => {
                setEditing(null);
                if (id) setPeriodId(id);
              }}
            />
          ) : null}
          {period ? (
            <PeriodLearners period={period} />
          ) : (
            <EmptyState
              title={
                v.canManage
                  ? "No report period yet: add the first one."
                  : "No report period yet: the academic manager sets them."
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function PeriodForm({
  preset,
  v,
  p,
  onDone,
}: {
  preset: string;
  v: ReportPeriodsView;
  p: ReportPeriod | null;
  onDone: (id?: string) => void;
}) {
  const t = useT();
  const save = useSchoolWrite();
  const qc = useQueryClient();
  const [x, setX] = useState({
    label: p?.label ?? "",
    termId: p?.termId ?? v.terms[0]?.id ?? "",
    kind: p?.kind ?? ("interim" as ReportPeriod["kind"]),
    seq: String(p?.seq ?? v.periods.length + 1),
    closesOn: p?.closesOn ?? "",
    releasesOn: p?.releasesOn ?? "",
  });
  const [sections, setSections] = useState<ReportSections>(
    p?.sections ?? {
      homeroom: true,
      finalGrade: false,
      attendance: true,
      atl: preset.startsWith("ib_"),
      idu: false,
      core: preset === "ib_dp",
      uoi: preset === "ib_pyp",
    },
  );
  if (!v.terms.length) return <EmptyState title="The school year has no term yet." />;
  return (
    <Card>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(
            {
              path: "/report-periods",
              body: {
                ...(p ? { id: p.id } : {}),
                yearId: v.yearId,
                termId: x.termId,
                label: x.label.trim(),
                kind: x.kind,
                seq: Number(x.seq) || 1,
                closesOn: x.closesOn || null,
                releasesOn: x.releasesOn || null,
                sections,
              },
            },
            {
              onSuccess: async (r) => {
                if (r.ok) {
                  await qc.invalidateQueries({ queryKey: ["school", "report-periods"] });
                  onDone((r as { id?: string }).id);
                }
              },
            },
          );
        }}
      >
        <h3 className="font-semibold">
          {p ? t("Edit the report period") : t("New report period")}
        </h3>
        <div className="flex flex-wrap gap-3">
          <Field label="Name on the card">
            <input
              className={`${INPUT} min-w-56`}
              maxLength={80}
              placeholder={t("Semester 1 – Quarter 1")}
              value={x.label}
              onChange={(e) => setX({ ...x, label: e.target.value })}
            />
          </Field>
          <Field label="Term reported">
            <select
              className={INPUT}
              value={x.termId}
              onChange={(e) => setX({ ...x, termId: e.target.value })}
            >
              {v.terms.map((tm) => (
                <option key={tm.id} value={tm.id}>
                  {tm.label} ({tm.from} → {tm.to})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Kind">
            <select
              className={INPUT}
              value={x.kind}
              onChange={(e) => {
                const kind = e.target.value as ReportPeriod["kind"];
                setX({ ...x, kind });
                setSections({
                  ...sections,
                  finalGrade: kind === "final",
                  idu: preset === "ib_myp" && kind === "final",
                });
              }}
            >
              <option value="interim">{t("Interim (quarter)")}</option>
              <option value="term">{t("Semester")}</option>
              <option value="final">{t("End of year")}</option>
            </select>
          </Field>
          <Field label="Number">
            <input
              className={`${INPUT} w-20`}
              type="number"
              min={1}
              max={20}
              value={x.seq}
              onChange={(e) => setX({ ...x, seq: e.target.value })}
            />
          </Field>
          <Field label="Closes on">
            <input
              className={INPUT}
              type="date"
              value={x.closesOn}
              onChange={(e) => setX({ ...x, closesOn: e.target.value })}
            />
          </Field>
          <Field label="Released on">
            <input
              className={INPUT}
              type="date"
              value={x.releasesOn}
              onChange={(e) => setX({ ...x, releasesOn: e.target.value })}
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ["homeroom", "Homeroom comment and attendance"],
              ["attendance", "Each subject's attendance"],
              ["finalGrade", "MYP: all criteria, total and 1–7 grade"],
              ["atl", "ATL skills of each subject"],
              ...(preset === "ib_myp"
                ? ([["idu", "MYP: interdisciplinary unit (IDU)"]] as const)
                : []),
              ...(preset === "ib_dp"
                ? ([["core", "DP Core: TOK, extended essay, CAS"]] as const)
                : []),
              ...(preset === "ib_pyp"
                ? ([["uoi", "PYP: units of inquiry of the term"]] as const)
                : []),
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!sections[k]}
                onChange={(e) => setSections({ ...sections, [k]: e.target.checked })}
              />
              {t(label)}
            </label>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={!x.label.trim() || save.isPending}>
            {t("Save the period")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDone()}>
            {t("Cancel")}
          </Button>
          <Problem r={save.data} />
        </div>
      </form>
    </Card>
  );
}

function PeriodLearners({ period }: { period: ReportPeriod }) {
  const t = useT();
  const s = useSignedIn();
  const [homeroom, setHomeroom] = useState("");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [reason, setReason] = useState("");
  const [letterOpen, setLetterOpen] = useState(false);
  const act = useSchoolWrite();
  const q = useQuery({
    queryKey: ["school", "report-learners", period.id],
    queryFn: () => platformApi.reportLearners(s, period.id),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 403)
    return (
      <EmptyState title="Coordinators, the academic manager, QA and homeroom teachers (for their homeroom) see the cards." />
    );
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const rows = v.rows.filter(
    (r) => (!homeroom || r.homeroom === homeroom) && (!onlyIssues || r.issues.length),
  );
  const ready = v.rows.filter((r) => !r.issues.length).length;
  const toApprove = rows.filter((r) => !r.issues.length && !r.state.approved);
  const toRelease = rows.filter(
    (r) => r.state.approved && (!r.state.version || r.state.changedSinceRelease),
  );
  const reissue = toRelease.some((r) => r.state.version);
  const early = !!period.releasesOn && today() < period.releasesOn;
  const res = act.data;
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h3 className="font-semibold">{period.label}</h3>
        <span className="text-sm text-muted">
          {t("{r} of {n} cards ready", { r: ready, n: v.rows.length })}
          {period.closesOn ? ` · ${t("closes {d}", { d: period.closesOn })}` : ""}
          {period.releasesOn ? ` · ${t("released {d}", { d: period.releasesOn })}` : ""}
        </span>
        {v.homerooms.length ? (
          <select
            className={INPUT}
            aria-label={t("Homeroom")}
            value={homeroom}
            onChange={(e) => setHomeroom(e.target.value)}
          >
            <option value="">{t("All homerooms")}</option>
            {v.homerooms.map((h) => (
              <option key={h.id} value={h.name}>
                {h.name}
              </option>
            ))}
          </select>
        ) : null}
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={onlyIssues}
            onChange={(e) => setOnlyIssues(e.target.checked)}
          />
          {t("Only cards with something to fix")}
        </label>
      </div>
      {v.canApprove ? (
        <div className="mb-3">
          <button
            type="button"
            className="text-sm font-semibold text-brand hover:underline"
            onClick={() => setLetterOpen(!letterOpen)}
          >
            {period.letter ? t("Letter to families ✓") : t("Letter to families")}
          </button>
          {letterOpen ? <LetterEditor period={period} onDone={() => setLetterOpen(false)} /> : null}
        </div>
      ) : null}
      {v.canApprove ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-ogc border border-border bg-surface-2 p-2 text-sm">
          <Button
            variant="ghost"
            disabled={!toApprove.length || act.isPending}
            onClick={() =>
              act.mutate({
                path: `/report-periods/${period.id}/approve`,
                body: { learnerIds: toApprove.map((r) => r.learnerId) },
              })
            }
          >
            {t("Approve {n} ready cards", { n: toApprove.length })}
          </Button>
          {reissue ? (
            <input
              className={`${INPUT} min-w-64`}
              maxLength={500}
              placeholder={t("Why it is reissued (required)")}
              aria-label={t("Why it is reissued (required)")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          ) : null}
          <Button
            disabled={
              !toRelease.length || early || act.isPending || (reissue && reason.trim().length < 3)
            }
            onClick={() =>
              act.mutate(
                {
                  path: `/report-periods/${period.id}/release`,
                  body: {
                    learnerIds: toRelease.map((r) => r.learnerId),
                    ...(reissue ? { reason: reason.trim() } : {}),
                  },
                },
                { onSuccess: (x) => x.ok && setReason("") },
              )
            }
          >
            {t("Release {n} to families", { n: toRelease.length })}
          </Button>
          {early ? (
            <span className="text-xs text-muted">
              {t("Release opens on {d}", { d: period.releasesOn! })}
            </span>
          ) : null}
          {res?.ok ? (
            <span role="status" className="text-xs text-muted">
              {res.approved ? t("{n} approved", { n: res.approved }) : null}
              {res.released ? t("{n} released", { n: res.released }) : null}
              {res.held?.length
                ? ` · ${t("{n} held back", { n: res.held.length })}: ${[
                    ...new Set(res.held.map((h) => t(HELD[h.reason] ?? h.reason))),
                  ].join(", ")}`
                : null}
            </span>
          ) : (
            <Problem r={res} />
          )}
        </div>
      ) : null}
      {!rows.length ? (
        <EmptyState title="No learner here." />
      ) : (
        <ul>
          {rows.map((r) => (
            <LearnerRow
              key={r.learnerId}
              r={r}
              periodId={period.id}
              homeroomOn={period.sections.homeroom}
              coreOn={!!(period.sections.idu || period.sections.core)}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** RC-3a: the period's letter to families, English and Vietnamese, with who signs it */
function LetterEditor({ period, onDone }: { period: ReportPeriod; onDone: () => void }) {
  const t = useT();
  const save = useSchoolWrite();
  const qc = useQueryClient();
  const [en, setEn] = useState(period.letter?.en ?? "");
  const [vi, setVi] = useState(period.letter?.vi ?? "");
  const [signers, setSigners] = useState(
    period.letter?.signers.length ? period.letter.signers : [{ name: "", title: "" }],
  );
  return (
    <div className="mt-2 space-y-2 rounded-ogc border border-border p-3">
      <div className="grid gap-2 md:grid-cols-2">
        <Field label="Letter (English)">
          <textarea
            className={INPUT}
            rows={8}
            maxLength={8000}
            value={en}
            onChange={(e) => setEn(e.target.value)}
          />
        </Field>
        <Field label="Letter (Vietnamese)">
          <textarea
            className={INPUT}
            rows={8}
            maxLength={8000}
            value={vi}
            onChange={(e) => setVi(e.target.value)}
          />
        </Field>
      </div>
      <p className="text-xs text-muted">{t("Signed by (name and title; up to 3)")}</p>
      {signers.map((g, i) => (
        <div key={i} className="flex flex-wrap gap-2">
          <input
            className={INPUT}
            aria-label={t("Name of signer {n}", { n: i + 1 })}
            placeholder={t("Name")}
            maxLength={120}
            value={g.name}
            onChange={(e) =>
              setSigners(signers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
            }
          />
          <input
            className={INPUT}
            aria-label={t("Title of signer {n}", { n: i + 1 })}
            placeholder={t("Principal, MYP Coordinator…")}
            maxLength={120}
            value={g.title}
            onChange={(e) =>
              setSigners(signers.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))
            }
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {signers.length < 3 ? (
          <Button
            variant="ghost"
            type="button"
            onClick={() => setSigners([...signers, { name: "", title: "" }])}
          >
            {t("+ Signer")}
          </Button>
        ) : null}
        <Button
          type="button"
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              {
                path: `/report-periods/${period.id}/letter`,
                body: {
                  en,
                  vi,
                  signers: signers
                    .map((x) => ({ name: x.name.trim(), title: x.title.trim() }))
                    .filter((x) => x.name),
                },
              },
              {
                onSuccess: async (r) => {
                  if (r.ok) {
                    await qc.invalidateQueries({ queryKey: ["school", "report-periods"] });
                    onDone();
                  }
                },
              },
            )
          }
        >
          {t("Save the letter")}
        </Button>
        <Problem r={save.data} />
      </div>
    </div>
  );
}

/** RC-3b: a learner's IDU (MYP) or TOK, extended essay and CAS (DP) for the period */
function CoreEditor({ periodId, learnerId }: { periodId: string; learnerId: string }) {
  const t = useT();
  const s = useSignedIn();
  const card = useQuery({
    queryKey: ["school", "report-card", periodId, learnerId],
    queryFn: () => platformApi.reportCard(s, periodId, learnerId),
  });
  if (card.isLoading) return <Spinner label="Loading" />;
  const c = card.data;
  if (!c?.core) return null;
  if (!c.canCore)
    return (
      <p className="mt-2 text-xs text-muted">
        {t("The coordinator and the learner's homeroom teacher or advisers write this.")}
      </p>
    );
  return (
    <div className="mt-2 space-y-2">
      {(Object.keys(c.core) as ReportCoreKind[]).map((k) => (
        <CoreForm key={k} kind={k} value={c.core!} periodId={periodId} learnerId={learnerId} />
      ))}
    </div>
  );
}

function CoreForm({
  kind,
  value,
  periodId,
  learnerId,
}: {
  kind: ReportCoreKind;
  value: ReportCore;
  periodId: string;
  learnerId: string;
}) {
  const t = useT();
  const save = useSchoolWrite();
  const qc = useQueryClient();
  const idu = value.idu;
  const tok = value.tok;
  const ee = value.ee;
  const cas = value.cas;
  const [title, setTitle] = useState((kind === "idu" ? idu?.title : ee?.title) ?? "");
  const [levels, setLevels] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(idu?.levels ?? {}).map(([k, x]) => [k, String(x)])),
  );
  const [grade, setGrade] = useState(tok?.grade ?? "");
  const [status, setStatus] = useState((kind === "ee" ? ee?.status : cas?.status) ?? "");
  const [achieved, setAchieved] = useState(cas?.achieved != null ? String(cas.achieved) : "");
  const [planned, setPlanned] = useState(cas?.planned != null ? String(cas.planned) : "");
  const [experiences, setExperiences] = useState(cas?.experiences ?? "");
  const [comment, setComment] = useState(value[kind]?.comment ?? "");
  const num = (x: string) => (x.trim() === "" ? null : Number(x));
  const body = () => {
    const base = { kind, learnerId, comment: comment.trim() || null };
    if (kind === "idu")
      return {
        ...base,
        title: title.trim() || null,
        levels: Object.fromEntries(
          Object.entries(levels)
            .filter(([, x]) => x !== "")
            .map(([k, x]) => [k, Number(x)]),
        ),
      };
    if (kind === "tok") return { ...base, grade: grade || null };
    if (kind === "ee") return { ...base, title: title.trim() || null, status: status || null };
    return {
      ...base,
      status: status || null,
      achieved: num(achieved),
      planned: num(planned),
      experiences: experiences.trim() || null,
    };
  };
  const statusSelect = (
    <select
      className={INPUT}
      aria-label={t("Progress")}
      value={status}
      onChange={(e) => setStatus(e.target.value)}
    >
      <option value="">—</option>
      {CORE_STATUS.map((x) => (
        <option key={x} value={x}>
          {t(STATUS_NAME[x])}
        </option>
      ))}
    </select>
  );
  return (
    <div className="rounded-ogc border border-border p-2">
      <p className="text-xs font-semibold uppercase text-muted">{t(CORE_NAME[kind])}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {kind === "idu" || kind === "ee" ? (
          <input
            className={`${INPUT} min-w-64`}
            maxLength={200}
            aria-label={t(kind === "idu" ? "IDU title" : "Extended essay title")}
            placeholder={t(kind === "idu" ? "IDU title" : "Extended essay title")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        ) : null}
        {kind === "idu"
          ? IDU_CRITERIA.map((k) => (
              <label key={k.code} className="flex items-center gap-1 text-xs">
                {k.code} {k.name}
                <select
                  className={INPUT}
                  aria-label={`${k.code} ${k.name}`}
                  value={levels[k.code] ?? ""}
                  onChange={(e) => setLevels({ ...levels, [k.code]: e.target.value })}
                >
                  <option value="">—</option>
                  {Array.from({ length: 9 }, (_, i) => (
                    <option key={i} value={String(i)}>
                      {i}
                    </option>
                  ))}
                </select>
              </label>
            ))
          : null}
        {kind === "tok" ? (
          <select
            className={INPUT}
            aria-label={t("TOK grade")}
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
          >
            <option value="">—</option>
            {TOK_GRADES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        ) : null}
        {kind === "ee" || kind === "cas" ? statusSelect : null}
        {kind === "cas" ? (
          <>
            <label className="flex items-center gap-1 text-xs">
              {t("Outcomes achieved")}
              <input
                className={`${INPUT} w-14`}
                type="number"
                min={0}
                max={7}
                value={achieved}
                onChange={(e) => setAchieved(e.target.value)}
              />
            </label>
            <label className="flex items-center gap-1 text-xs">
              {t("planned")}
              <input
                className={`${INPUT} w-14`}
                type="number"
                min={0}
                max={7}
                value={planned}
                onChange={(e) => setPlanned(e.target.value)}
              />
            </label>
            <input
              className={`${INPUT} min-w-64`}
              maxLength={1000}
              aria-label={t("Main experiences")}
              placeholder={t("Main experiences")}
              value={experiences}
              onChange={(e) => setExperiences(e.target.value)}
            />
          </>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-start gap-2">
        <textarea
          className={`${INPUT} min-w-80 flex-1`}
          rows={2}
          maxLength={4000}
          aria-label={t("Comment on {k}", { k: t(CORE_NAME[kind]) })}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              { path: `/report-periods/${periodId}/core`, body: body() },
              {
                onSuccess: (x) => {
                  if (x.ok) void qc.invalidateQueries({ queryKey: ["school"] });
                },
              },
            )
          }
        >
          {t("Save")}
        </Button>
        <Problem r={save.data} />
      </div>
    </div>
  );
}

function LearnerRow({
  r,
  periodId,
  homeroomOn,
  coreOn,
}: {
  r: ReportLearnerRow;
  periodId: string;
  homeroomOn: boolean;
  coreOn: boolean;
}) {
  const [coreOpen, setCoreOpen] = useState(false);
  const t = useT();
  const save = useSchoolWrite();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState<string | null>(null); // null: not edited yet
  const s = useSignedIn();
  const card = useQuery({
    queryKey: ["school", "report-card", periodId, r.learnerId],
    queryFn: () => platformApi.reportCard(s, periodId, r.learnerId),
    enabled: open && homeroomOn && r.canComment,
  });
  return (
    <li className="border-t border-border py-2 text-sm first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-56 font-medium">{r.name}</span>
        {r.homeroom ? <span className="text-xs text-muted">{r.homeroom}</span> : null}
        <span
          className={`rounded-full px-2 py-0.5 text-xs ${r.issues.length ? "bg-amber-weak text-amber-ink" : "bg-success-weak text-success-ink"}`}
          title={r.issues.map((i) => issueText(i, t)).join("\n")}
        >
          {r.issues.length ? t("{n} to fix", { n: r.issues.length }) : t("Ready")}
        </span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${stateChip(r.state).tone}`}>
          {t(stateChip(r.state).label)}
          {r.state.version ? ` · v${r.state.version}` : ""}
        </span>
        <span className="ml-auto flex items-center gap-3">
          {coreOn ? (
            <button
              type="button"
              className="text-xs font-semibold text-brand hover:underline"
              onClick={() => setCoreOpen(!coreOpen)}
            >
              {t("IDU / Core")}
            </button>
          ) : null}
          {homeroomOn && r.canComment ? (
            <button
              type="button"
              className="text-xs font-semibold text-brand hover:underline"
              onClick={() => setOpen(!open)}
            >
              {t("Homeroom comment")}
            </button>
          ) : null}
          <Link
            className="text-xs font-semibold text-brand hover:underline"
            to={`/report-cards/${periodId}/${encodeURIComponent(r.learnerId)}`}
          >
            {t("Open the card")}
          </Link>
        </span>
      </div>
      {r.issues.length ? (
        <ul className="mt-1 list-disc pl-5 text-xs text-muted">
          {r.issues.map((i, n) => (
            <li key={n}>{issueText(i, t)}</li>
          ))}
        </ul>
      ) : null}
      {coreOpen ? <CoreEditor periodId={periodId} learnerId={r.learnerId} /> : null}
      {open ? (
        card.isLoading ? (
          <Spinner label="Loading" />
        ) : (
          <div className="mt-2 flex flex-wrap items-start gap-2">
            <textarea
              className={`${INPUT} min-w-80 flex-1`}
              rows={3}
              maxLength={8000}
              aria-label={t("Homeroom comment for {name}", { name: r.name })}
              defaultValue={card.data?.homeroom?.comment ?? ""}
              onChange={(e) => setComment(e.target.value)}
            />
            <Button
              disabled={save.isPending}
              onClick={() =>
                save.mutate(
                  {
                    path: `/report-periods/${periodId}/homeroom-comment`,
                    body: {
                      learnerId: r.learnerId,
                      comment: (comment ?? card.data?.homeroom?.comment ?? "").trim(),
                    },
                  },
                  {
                    onSuccess: (x) => {
                      if (x.ok)
                        void qc.invalidateQueries({
                          queryKey: ["school", "report-learners", periodId],
                        });
                    },
                  },
                )
              }
            >
              {t("Save")}
            </Button>
            <Problem r={save.data} />
          </div>
        )
      ) : null}
    </li>
  );
}

/** /report-cards/:periodId/:learnerId — one learner's card, to read and print (draft until RC-2). */
export function ReportCardPage() {
  const t = useT();
  const s = useSignedIn();
  const { periodId = "", learnerId = "" } = useParams();
  const q = useQuery({
    queryKey: ["school", "report-card", periodId, learnerId],
    queryFn: () => platformApi.reportCard(s, periodId, learnerId),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && (q.error.status === 403 || q.error.status === 404))
    return <EmptyState title="This card is not yours to see." />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const c = q.data;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to="/school?tab=reports" className="text-sm text-brand-ink underline">
          {t("← Report cards")}
        </Link>
        <Button variant="ghost" type="button" onClick={() => window.print()}>
          {t("Print")}
        </Button>
      </div>
      {c.issues.length ? (
        <Card className="border-amber bg-amber-weak print:hidden">
          <p className="text-sm font-semibold text-amber-ink">
            {t("Still to fix before this card goes out")}
          </p>
          <ul className="mt-1 list-disc pl-5 text-sm text-amber-ink">
            {c.issues.map((i, n) => (
              <li key={n}>{issueText(i, t)}</li>
            ))}
          </ul>
        </Card>
      ) : null}
      {c.state ? (
        <p className="text-sm print:hidden">
          <span className={`rounded-full px-2 py-0.5 text-xs ${stateChip(c.state).tone}`}>
            {t(stateChip(c.state).label)}
          </span>
        </p>
      ) : null}
      <ReportCardView c={c} school={s.orgName} />
      {c.versions?.length ? (
        <Card className="print:hidden">
          <h2 className="font-semibold">{t("Released versions")}</h2>
          <ul className="mt-1 text-sm">
            {c.versions.map((v) => (
              <li key={v.id}>
                v{v.version} · {v.releasedAt.slice(0, 10)}
                {v.reason ? ` · ${v.reason}` : ""}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </section>
  );
}

/** a card, the school's draft or a released version (the family's) */
/** a report card's evidence photo, through the portfolio's short signed link */
function EvidencePhoto({ id, name }: { id: string; name: string }) {
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["portfolio-link", id],
    queryFn: () => platformApi.portfolioLink(s, id),
    staleTime: 20 * 60_000,
    retry: false,
  });
  return q.data ? (
    <img src={q.data} alt={name} className="mb-1 aspect-[4/3] w-full rounded object-cover" />
  ) : null;
}

export function ReportCardView({ c, school }: { c: ReportCard; school: string }) {
  const { t, lang } = useI18n();
  const p = c.period;
  return (
    <div className="space-y-4">
      {p.letter ? (
        <Card className="space-y-4 print:break-after-page print:border-0 print:shadow-none">
          <p className="text-xs uppercase tracking-wide text-muted">
            {c.school || school} · {c.programme} · {c.year}
          </p>
          <h1 className="text-xl font-semibold">{p.label}</h1>
          {p.letter.en ? (
            <p lang="en" className="whitespace-pre-line text-sm">
              {p.letter.en}
            </p>
          ) : null}
          {p.letter.vi ? (
            <p lang="vi" className="whitespace-pre-line text-sm italic">
              {p.letter.vi}
            </p>
          ) : null}
          {p.letter.signers.length ? (
            <div className="flex flex-wrap gap-10 pt-6">
              {p.letter.signers.map((g, i) => (
                <div key={i} className="min-w-40 border-t border-border pt-1 text-sm">
                  <p className="font-semibold">{g.name}</p>
                  <p className="text-xs text-muted">{g.title}</p>
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      ) : null}
      <Card className="space-y-4 print:border-0 print:shadow-none">
        <header className="border-b border-border pb-3">
          <p className="text-xs uppercase tracking-wide text-muted">
            {c.school || school} · {c.programme} · {c.year}
          </p>
          <h1 className="text-xl font-semibold">{p.label}</h1>
          <p className="text-sm">
            <span className="font-semibold">{c.learner.name}</span>
            {c.learner.grade ? ` · ${c.learner.grade}` : ""}
            {c.homeroom ? ` · ${t("Homeroom")} ${c.homeroom.name}` : ""}
            {c.homeroom?.teacher ? ` · ${c.homeroom.teacher}` : ""}
          </p>
          <p className="text-xs text-muted">
            {p.termLabel}
            {c.released
              ? ` · ${t("Version {v}", { v: c.released.version })} · ${t("released {d}", { d: c.released.releasedAt.slice(0, 10) })}`
              : ` · ${t("Draft")}`}
          </p>
        </header>
        {!c.subjects.length ? (
          <p className="text-sm text-muted">{t("No subject class this term.")}</p>
        ) : null}
        {c.subjects.map((x) => (
          <article
            key={x.classId}
            className="break-inside-avoid border-b border-border pb-3 last:border-b-0"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">{x.subject}</h2>
              <span className="text-xs text-muted">{x.teachers.join(", ")}</span>
            </div>
            {x.criteria.length ? (
              <table className="mt-1 text-sm">
                <tbody>
                  {x.criteria.map((k) => (
                    <tr key={k.code}>
                      <td className="pr-3 font-medium">{k.code}</td>
                      <td className="pr-4">{k.name}</td>
                      <td className="font-semibold">{k.level ?? "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {x.total != null || x.grade ? (
              <p className="mt-1 text-sm">
                {x.total != null ? `${t("Total")}: ${x.total} · ` : ""}
                {t("Grade (mark)")}: <span className="font-semibold">{x.grade ?? "–"}</span>
              </p>
            ) : null}
            {p.sections.attendance && x.attendance.sessions ? (
              <p className="text-xs text-muted">
                {t("Attendance: {p} present, {l} late, {a} absent of {n}", {
                  p: x.attendance.present,
                  l: x.attendance.late,
                  a: x.attendance.absent,
                  n: x.attendance.sessions,
                })}
              </p>
            ) : null}
            {x.atl?.length ? (
              <p className="mt-1 text-sm">
                <span className="text-xs font-semibold uppercase text-muted">{t("ATL")}</span>{" "}
                {x.atl
                  .map(
                    (a) =>
                      `${atlSkillText(lang, a.skill)}: ${a.level ? atlLevelText(lang, a.level) : "–"}`,
                  )
                  .join(" · ")}
              </p>
            ) : null}
            {x.comment ? <p className="mt-1 whitespace-pre-line text-sm">{x.comment}</p> : null}
            {x.evidence?.length ? (
              <div className="mt-2">
                <p className="text-xs font-semibold uppercase text-muted">
                  {t("Portfolio evidence")}
                </p>
                <ul className="mt-1 grid gap-2 sm:grid-cols-3">
                  {x.evidence.map((e) => (
                    <li key={e.postId} className="rounded-ogc border border-border p-2 text-xs">
                      {e.photoId ? <EvidencePhoto id={e.photoId} name={e.title} /> : null}
                      <p className="font-medium">{e.title}</p>
                      <p className="text-muted">{e.onDate.split("-").reverse().join("/")}</p>
                      {e.tags.length ? <p className="mt-0.5">{e.tags.join(" · ")}</p> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </article>
        ))}
        {c.units?.length ? (
          <article className="break-inside-avoid border-b border-border pb-3">
            <h2 className="font-semibold">{t("Units of inquiry")}</h2>
            {c.units.map((u) => (
              <div key={u.id} className="mt-2 text-sm">
                <p className="font-medium">
                  {u.title}{" "}
                  <span className="text-xs text-muted">
                    · {u.from} → {u.to}
                  </span>
                </p>
                {u.theme.length ? (
                  <p className="text-xs text-muted">
                    {t("Transdisciplinary theme")}: {u.theme.join(", ")}
                  </p>
                ) : null}
                {u.centralIdea ? (
                  <p>
                    <span className="text-xs font-semibold uppercase text-muted">
                      {t("Central idea")}
                    </span>{" "}
                    {u.centralIdea}
                  </p>
                ) : null}
                {u.lines ? (
                  <p className="whitespace-pre-line">
                    <span className="text-xs font-semibold uppercase text-muted">
                      {t("Lines of inquiry")}
                    </span>{" "}
                    {u.lines}
                  </p>
                ) : null}
                {u.keyConcepts.length ? (
                  <p className="text-xs text-muted">
                    {t("Key concepts")}: {u.keyConcepts.join(", ")}
                  </p>
                ) : null}
              </div>
            ))}
          </article>
        ) : null}
        {c.core?.idu ? (
          <article className="break-inside-avoid border-b border-border pb-3 text-sm">
            <h2 className="font-semibold">
              {t("Interdisciplinary unit (IDU)")}
              {c.core.idu.title ? ` · ${c.core.idu.title}` : ""}
            </h2>
            <table className="mt-1">
              <tbody>
                {IDU_CRITERIA.map((k) => (
                  <tr key={k.code}>
                    <td className="pr-3 font-medium">{k.code}</td>
                    <td className="pr-4">{k.name}</td>
                    <td className="font-semibold">{c.core!.idu!.levels[k.code] ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {c.core.idu.comment ? (
              <p className="mt-1 whitespace-pre-line">{c.core.idu.comment}</p>
            ) : null}
          </article>
        ) : null}
        {c.core?.tok || c.core?.ee || c.core?.cas ? (
          <article className="break-inside-avoid space-y-2 border-b border-border pb-3 text-sm">
            <h2 className="font-semibold">{t("DP Core")}</h2>
            {c.core.tok ? (
              <p>
                <span className="font-medium">{t("Theory of knowledge (TOK)")}</span>:{" "}
                <span className="font-semibold">{c.core.tok.grade ?? "–"}</span>
                {c.core.tok.comment ? (
                  <span className="block whitespace-pre-line">{c.core.tok.comment}</span>
                ) : null}
              </p>
            ) : null}
            {c.core.ee ? (
              <p>
                <span className="font-medium">{t("Extended essay")}</span>
                {c.core.ee.title ? ` · ${c.core.ee.title}` : ""}:{" "}
                {c.core.ee.status ? t(STATUS_NAME[c.core.ee.status]) : "–"}
                {c.core.ee.comment ? (
                  <span className="block whitespace-pre-line">{c.core.ee.comment}</span>
                ) : null}
              </p>
            ) : null}
            {c.core.cas ? (
              <p>
                <span className="font-medium">{t("CAS")}</span>:{" "}
                {c.core.cas.status ? t(STATUS_NAME[c.core.cas.status]) : "–"}
                {c.core.cas.achieved != null || c.core.cas.planned != null
                  ? ` · ${t("learning outcomes: {a} achieved, {p} planned, of 7", {
                      a: c.core.cas.achieved ?? "–",
                      p: c.core.cas.planned ?? "–",
                    })}`
                  : ""}
                {c.core.cas.experiences ? (
                  <span className="block text-xs text-muted">{c.core.cas.experiences}</span>
                ) : null}
                {c.core.cas.comment ? (
                  <span className="block whitespace-pre-line">{c.core.cas.comment}</span>
                ) : null}
              </p>
            ) : null}
          </article>
        ) : null}
        {p.sections.homeroom && c.homeroom ? (
          <article className="break-inside-avoid">
            <h2 className="font-semibold">{t("Homeroom")}</h2>
            <p className="text-xs text-muted">
              {t("Days: {p} present, {l} late, {a} absent, {e} excused of {n}", {
                p: c.homeroom.attendance.present,
                l: c.homeroom.attendance.late,
                a: c.homeroom.attendance.absent,
                e: c.homeroom.attendance.excused,
                n: c.homeroom.attendance.days,
              })}
            </p>
            {c.homeroom.comment ? (
              <p className="mt-1 whitespace-pre-line text-sm">{c.homeroom.comment}</p>
            ) : null}
          </article>
        ) : null}
        {c.boundaries?.length ? (
          <p className="text-xs text-muted">
            {t("Grade boundaries")}: {c.boundaries.map((b) => `${b.grade} ≥ ${b.min}`).join(" · ")}
          </p>
        ) : null}
      </Card>
    </div>
  );
}
