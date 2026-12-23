/*
 * K12-1b (owner 23/12, OGC-ADR-085): the Standards tab of the School pages — a subject's standards
 * (MOET "yêu cầu cần đạt" loaded from the programme document, or the school's own codes for
 * Common Core, Cambridge, IB…), and the links between standards of different subjects and
 * programmes. Teachers and staff propose a link; another staff member approves or rejects it.
 * The base of the curriculum matrices (coverage, crosswalk) that come next.
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  LINK_RELATIONS,
  type LinkRelation,
  type SchoolOverview,
  type SchoolStandard,
  type StandardLink,
  type StandardsView,
} from "@ogc/contracts";
import { Button, Card, Chip, EmptyState, ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT, Problem, subjectLabel, useSchoolWrite } from "./schoolKit";

const RELATION_LABEL: Record<LinkRelation, string> = {
  equivalent: "equivalent",
  partial: "partly the same",
  broader: "broader than",
  narrower: "narrower than",
};
const STATE_TONE = { proposed: "warn", approved: "success", rejected: "muted" } as const;

export function StandardsTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const s = useSignedIn();
  const [params, setParams] = useSearchParams();
  const subjects = o.subjects.filter((x) => x.active);
  const subjectId = subjects.some((x) => x.id === params.get("subject"))
    ? params.get("subject")!
    : subjects[0]?.id;
  const q = useQuery({
    queryKey: ["school", "standards", subjectId],
    queryFn: () => platformApi.schoolStandards(s, subjectId!),
    enabled: !!subjectId,
  });
  const pick = (id: string) => {
    const p = new URLSearchParams(params);
    p.set("subject", id);
    setParams(p);
  };
  if (!subjectId) return <EmptyState title="No subject yet." hint="Add a programme first." />;
  return (
    <div className="space-y-4">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">{t("Subject")}</span>
        <select className={INPUT} value={subjectId} onChange={(e) => pick(e.target.value)}>
          {o.programmes.map((p) => (
            <optgroup key={p.id} label={p.name}>
              {subjects
                .filter((x) => x.programmeId === p.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} ({x.standards})
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      {q.isLoading ? <Spinner label="Loading the standards" /> : null}
      {q.isError ? (
        <ErrorState message="Could not load the standards." onRetry={() => q.refetch()} />
      ) : null}
      {q.data ? <SubjectStandards o={o} v={q.data} /> : null}
    </div>
  );
}

function SubjectStandards({ o, v }: { o: SchoolOverview; v: StandardsView }) {
  const t = useT();
  const w = useSchoolWrite();
  const [grade, setGrade] = useState<string>("");
  const [find, setFind] = useState("");
  const [linking, setLinking] = useState<string | null>(null);
  const all = useMemo(() => {
    const m = new Map<string, SchoolStandard & { subjectName?: string; programmeName?: string }>();
    for (const x of v.standards) m.set(x.id, x);
    for (const x of v.linked) m.set(x.id, x);
    return m;
  }, [v]);
  const grades = [...new Set(v.standards.map((x) => x.grade))].sort(
    (a, b) => (a ?? -1) - (b ?? -1),
  );
  const f = find.trim().toLowerCase();
  const shown = v.standards.filter(
    (x) =>
      (grade === "" || String(x.grade) === grade) &&
      (!f ||
        x.code.toLowerCase().includes(f) ||
        x.description.toLowerCase().includes(f) ||
        x.topic.toLowerCase().includes(f)),
  );
  const pending = v.links.filter((l) => l.state === "proposed" && v.canManage && !l.proposedByMe);
  const subject = o.subjects.find((x) => x.id === v.subjectId);
  const programme = o.programmes.find((p) => p.id === subject?.programmeId);
  return (
    <div className="space-y-4">
      <Problem r={w.data} />
      {v.canLoadMoet && v.canManage ? (
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-sm text-muted">
              {t(
                "Load the MOET “yêu cầu cần đạt” of this subject for grades 6–9 (GDPT 2018, Thông tư 32/2018 as amended). Codes already here are kept.",
              )}
            </p>
            <Button
              disabled={w.isPending}
              onClick={() =>
                w.mutate({ path: `/subjects/${v.subjectId}/standards/moet`, body: {} })
              }
            >
              {t("Load MOET requirements")}
            </Button>
          </div>
          {w.data?.ok && typeof w.data.added === "number" ? (
            <p role="status" className="mt-2 text-sm text-success-ink">
              {t("{n} requirements added.", { n: w.data.added })}
            </p>
          ) : null}
        </Card>
      ) : null}
      {pending.length ? (
        <Card>
          <h2 className="mb-2 font-semibold">{t("Links waiting for your decision")}</h2>
          <ul className="divide-y divide-border">
            {pending.map((l) => (
              <PendingLink key={l.id} l={l} all={all} />
            ))}
          </ul>
        </Card>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Grade">
          <select className={INPUT} value={grade} onChange={(e) => setGrade(e.target.value)}>
            <option value="">{t("All grades")}</option>
            {grades.map((g) => (
              <option key={String(g)} value={String(g)}>
                {g === null
                  ? t("no grade")
                  : (programme?.grades.find((x) => x.number === g)?.label ?? g)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Find">
          <input className={INPUT} value={find} onChange={(e) => setFind(e.target.value)} />
        </Field>
        <span className="pb-2 text-sm text-muted">
          {t("{n} of {m} standards", { n: shown.length, m: v.standards.length })}
        </span>
      </div>
      {v.standards.length === 0 ? (
        <EmptyState
          title="No standard in this subject yet."
          hint="Add the codes your programme uses (Common Core, Cambridge syllabus points, IB criteria…) or load the MOET requirements."
        />
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {shown.slice(0, 300).map((x) => {
              const links = v.links.filter((l) => l.fromId === x.id || l.toId === x.id);
              return (
                <li key={x.id} className={`py-2.5 text-sm ${x.active ? "" : "opacity-60"}`}>
                  <div className="flex flex-wrap items-start gap-2">
                    <code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">{x.code}</code>
                    <span className="min-w-0 flex-1">{x.description}</span>
                    {v.canPropose ? (
                      <button
                        type="button"
                        className="text-xs font-semibold text-brand-ink underline"
                        onClick={() => setLinking(linking === x.id ? null : x.id)}
                      >
                        {t("Link…")}
                      </button>
                    ) : null}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {x.topic ? <Chip>{x.topic}</Chip> : null}
                    {links.map((l) => {
                      const other = all.get(l.fromId === x.id ? l.toId : l.fromId);
                      return (
                        <Chip key={l.id} tone={STATE_TONE[l.state]}>
                          {t(RELATION_LABEL[l.relation])} · {other?.code ?? "—"}
                          {other && "subjectName" in other && other.subjectName
                            ? ` (${other.programmeName} · ${other.subjectName})`
                            : ""}
                        </Chip>
                      );
                    })}
                  </div>
                  {linking === x.id ? (
                    <LinkForm o={o} from={x} onDone={() => setLinking(null)} />
                  ) : null}
                </li>
              );
            })}
          </ul>
          {shown.length > 300 ? (
            <p className="mt-2 text-xs text-muted">
              {t("Showing the first 300 — filter by grade or search.")}
            </p>
          ) : null}
        </Card>
      )}
      {v.canManage && programme ? (
        <AddStandard subjectId={v.subjectId} grades={programme.grades} />
      ) : null}
    </div>
  );
}

function PendingLink({
  l,
  all,
}: {
  l: StandardLink;
  all: Map<string, SchoolStandard & { subjectName?: string }>;
}) {
  const t = useT();
  const w = useSchoolWrite();
  const [note, setNote] = useState("");
  const a = all.get(l.fromId);
  const b = all.get(l.toId);
  return (
    <li className="space-y-1.5 py-2 text-sm">
      <p>
        <code className="text-xs">{a?.code}</code> {t(RELATION_LABEL[l.relation])}{" "}
        <code className="text-xs">{b?.code}</code>
        <span className="text-muted"> · {t("proposed by {name}", { name: l.proposedBy })}</span>
      </p>
      {l.note ? <p className="text-muted">“{l.note}”</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={INPUT}
          aria-label={t("Note")}
          placeholder={t("Note (needed to reject)")}
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button
          disabled={w.isPending}
          onClick={() =>
            w.mutate({
              path: `/standard-links/${l.id}/decide`,
              body: { approve: true, ...(note.trim() ? { note: note.trim() } : {}) },
            })
          }
        >
          {t("Approve")}
        </Button>
        <Button
          variant="ghost"
          disabled={w.isPending || !note.trim()}
          onClick={() =>
            w.mutate({
              path: `/standard-links/${l.id}/decide`,
              body: { approve: false, note: note.trim() },
            })
          }
        >
          {t("Reject")}
        </Button>
        <Problem r={w.data} />
      </div>
    </li>
  );
}

function LinkForm({
  o,
  from,
  onDone,
}: {
  o: SchoolOverview;
  from: SchoolStandard;
  onDone: () => void;
}) {
  const t = useT();
  const s = useSignedIn();
  const w = useSchoolWrite();
  const others = o.subjects.filter((x) => x.active && x.id !== from.subjectId && x.standards > 0);
  const core = o.subjects.find((x) => x.id === from.subjectId)?.coreSubjectId;
  const [subjectId, setSubjectId] = useState(
    core && others.some((x) => x.id === core) ? core : (others[0]?.id ?? ""),
  );
  const [toId, setToId] = useState("");
  const [relation, setRelation] = useState<LinkRelation>("equivalent");
  const [note, setNote] = useState("");
  const [find, setFind] = useState("");
  const q = useQuery({
    queryKey: ["school", "standards", subjectId],
    queryFn: () => platformApi.schoolStandards(s, subjectId),
    enabled: !!subjectId,
  });
  const f = find.trim().toLowerCase();
  const options = (q.data?.standards ?? []).filter(
    (x) =>
      x.active &&
      (!f || x.code.toLowerCase().includes(f) || x.description.toLowerCase().includes(f)),
  );
  if (others.length === 0)
    return <p className="mt-2 text-sm text-muted">{t("No other subject has standards yet.")}</p>;
  return (
    <div className="mt-2 space-y-2 rounded-ogc border border-border bg-surface-2 p-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Subject">
          <select
            className={INPUT}
            value={subjectId}
            onChange={(e) => (setSubjectId(e.target.value), setToId(""))}
          >
            {others.map((x) => (
              <option key={x.id} value={x.id}>
                {subjectLabel(o, x.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Find">
          <input className={INPUT} value={find} onChange={(e) => setFind(e.target.value)} />
        </Field>
        <Field label="Relation">
          <select
            className={INPUT}
            value={relation}
            onChange={(e) => setRelation(e.target.value as LinkRelation)}
          >
            {LINK_RELATIONS.map((r) => (
              <option key={r} value={r}>
                {t(RELATION_LABEL[r])}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <select
        aria-label={t("Standard")}
        className={`${INPUT} w-full`}
        size={6}
        value={toId}
        onChange={(e) => setToId(e.target.value)}
      >
        {options.slice(0, 200).map((x) => (
          <option key={x.id} value={x.id}>
            {x.code} — {x.description.slice(0, 140)}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={`${INPUT} min-w-0 flex-1`}
          aria-label={t("Note")}
          placeholder={t("Why they match (optional)")}
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button
          disabled={w.isPending || !toId}
          onClick={() =>
            w.mutate(
              {
                path: "/standard-links",
                body: {
                  fromId: from.id,
                  toId,
                  relation,
                  ...(note.trim() ? { note: note.trim() } : {}),
                },
              },
              { onSuccess: (r) => r.ok && onDone() },
            )
          }
        >
          {t("Propose the link")}
        </Button>
        <Problem r={w.data} />
      </div>
      <p className="text-xs text-muted">
        {t("Another staff member approves the link before it counts.")}
      </p>
    </div>
  );
}

function AddStandard({
  subjectId,
  grades,
}: {
  subjectId: string;
  grades: { number: number; label: string }[];
}) {
  const t = useT();
  const w = useSchoolWrite();
  const [code, setCode] = useState("");
  const [grade, setGrade] = useState("");
  const [description, setDescription] = useState("");
  const [topic, setTopic] = useState("");
  return (
    <Card>
      <h2 className="mb-3 font-semibold">{t("Add a standard")}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Code">
          <input
            className={INPUT}
            value={code}
            maxLength={60}
            placeholder="CCSS.MATH.6.RP.A.1"
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        <Field label="Grade">
          <select className={INPUT} value={grade} onChange={(e) => setGrade(e.target.value)}>
            <option value="">—</option>
            {grades.map((g) => (
              <option key={g.number} value={String(g.number)}>
                {g.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Topic (optional)">
          <input
            className={INPUT}
            value={topic}
            maxLength={160}
            onChange={(e) => setTopic(e.target.value)}
          />
        </Field>
      </div>
      <textarea
        className={`${INPUT} mt-3 w-full`}
        rows={2}
        aria-label={t("Description")}
        placeholder={t("A short description in your own words")}
        value={description}
        maxLength={600}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button
          disabled={w.isPending || !code.trim() || description.trim().length < 2}
          onClick={() =>
            w.mutate(
              {
                path: `/subjects/${subjectId}/standards`,
                body: {
                  code: code.trim(),
                  description: description.trim(),
                  ...(topic.trim() ? { topic: topic.trim() } : {}),
                  grade: grade === "" ? null : Number(grade),
                },
              },
              { onSuccess: (r) => r.ok && (setCode(""), setDescription(""), setTopic("")) },
            )
          }
        >
          {t("Add")}
        </Button>
        <Problem r={w.data} />
      </div>
      <p className="mt-2 text-xs text-muted">
        {t(
          "For Cambridge and IB, keep the code and a short description in your own words — not the syllabus text.",
        )}
      </p>
    </Card>
  );
}
