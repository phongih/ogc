/*
 * K12-1 (owner 23/12, OGC-ADR-084): the School pages of the K-12 package — programmes and grades,
 * school years with terms, the students of a year (grade, homeroom, advisors, a second programme),
 * homeroom classes, subjects (GDPT 2018 preloaded), subject classes and the year-end promotion.
 * Staff with school:manage change it; other staff and teachers read the structure; only staff see
 * the students of a year. No photos here (a later step, with its own parent consent).
 */
import { HocBaTab } from "./schoolHocBa";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  PRESET_INFO,
  PRESET_PICKER,
  PRESET_SUBJECTS,
  ENRICHMENT_PRESETS,
  type AdvisorRole,
  type ProgrammePreset,
  type PromotionPlan,
  type SchoolOverview,
  type SchoolProgramme,
  type SchoolYear,
  type SchoolYearDetail,
} from "@ogc/contracts";
import { Button, Card, Chip, EmptyState, ErrorState, PageHeader, Spinner, StatTile } from "../ui";
import { useT } from "../i18n";
import { ApiError, platformApi } from "./client";
import { useSignedIn } from "./App";
import { StandardsTab } from "./schoolStandards";
import { MatrixTab } from "./schoolMatrix";
import { TimetableTab } from "./schoolTimetable";
import { HomeroomTab } from "./schoolHomeroom";
import { ManagebacTab } from "./schoolManagebac";
import { CriteriaTab } from "./schoolCriteria";
import { PlansTab } from "./schoolPlans";
import { TermGradesTab } from "./schoolTermGrades";
import { ReportCardsTab } from "./schoolReports";
import { PositionsTab } from "./schoolPositions";
import { UnitTemplatesTab } from "./schoolUnitTemplates";
import { QaTab } from "./schoolQa";
import { Field, INPUT, Problem, subjectLabel, useSchoolWrite } from "./schoolKit";

const PRESET_LABEL: Record<ProgrammePreset, string> = {
  ib_pyp: "IB Primary Years (PYP)",
  ib_myp: "IB Middle Years (MYP)",
  ib_dp: "IB Diploma (DP)",
  gdpt_primary: "GDPT 2018 — primary (grades 1–5)",
  gdpt_lower: "GDPT 2018 — lower secondary (grades 6–9)",
  gdpt_upper: "GDPT 2018 — upper secondary (grades 10–12)",
  cambridge: "Cambridge (all stages)",
  other: "Our own programme",
  us_ca: "US / California (K–12, Common Core, NGSS)",
  cambridge_primary: "Cambridge Primary (stages 1–6)",
  cambridge_lower: "Cambridge Lower Secondary (stages 7–9)",
  cambridge_igcse: "Cambridge IGCSE",
  cambridge_alevel: "Cambridge AS & A Level",
  integrated: "Integrated Maths, Science, English (enrichment)",
  us_ap: "AP — Advanced Placement (College Board, grades 9–12)",
};
const ADVISOR_LABEL: Record<AdvisorRole, string> = {
  homeroom: "Homeroom advisor",
  cas: "CAS advisor",
  pp: "Personal project supervisor",
  advisor: "Advisor",
};
/** Which advisor roles a programme uses (IB: CAS in the DP, the personal project in the MYP). */
export function advisorRolesFor(preset: ProgrammePreset): AdvisorRole[] {
  if (preset === "ib_dp") return ["homeroom", "cas"];
  if (preset === "ib_myp") return ["homeroom", "pp"];
  return ["homeroom"];
}

type Tab =
  | "programmes"
  | "years"
  | "students"
  | "homerooms"
  | "subjects"
  | "standards"
  | "matrix"
  | "timetable"
  | "homeroom-attendance"
  | "managebac"
  | "classes"
  | "promotion"
  | "positions"
  | "units"
  | "qa"
  | "criteria"
  | "plans"
  | "termGrades"
  | "reports"
  | "hocBa";
// staff: staff only; coord: also a coordinator or the academic manager (K12-R-1)
const TABS: { id: Tab; label: string; staff?: boolean; coord?: boolean; qa?: boolean }[] = [
  { id: "qa", label: "QA", qa: true },
  { id: "programmes", label: "Programmes & grades" },
  { id: "years", label: "School years" },
  { id: "students", label: "Students of the year", staff: true, coord: true },
  { id: "homerooms", label: "Homerooms", staff: true, coord: true },
  { id: "subjects", label: "Subjects" },
  { id: "standards", label: "Standards" },
  { id: "criteria", label: "Criteria" },
  { id: "plans", label: "Year plans" },
  { id: "termGrades", label: "Term grades" },
  { id: "reports", label: "Report cards" },
  { id: "hocBa", label: "GDPT học bạ" },
  { id: "matrix", label: "Matrix" },
  { id: "timetable", label: "Timetable" },
  { id: "homeroom-attendance", label: "Homeroom attendance" },
  { id: "classes", label: "Subject classes", staff: true, coord: true },
  { id: "promotion", label: "Year-end promotion", staff: true },
  { id: "managebac", label: "ManageBac", staff: true },
  { id: "units", label: "Unit planner" },
  { id: "positions", label: "Academic roles" },
];

export function SchoolPage() {
  const t = useT();
  const s = useSignedIn();
  const [params, setParams] = useSearchParams();
  const staff = s.role === "staff";
  const q = useQuery({
    queryKey: ["school", "overview", s.principalId],
    queryFn: () => platformApi.school(s),
    retry: false,
  });
  const coord = (q.data?.scope?.programmes.length ?? 0) > 0;
  // QA-0: the compliance board, for the QA role, the academic manager, admins and coordinators
  const qa = !!q.data?.scope?.qa;
  const tabs = TABS.filter((x) => (x.qa ? qa : staff || !x.staff || (coord && x.coord)));
  const tab = (tabs.find((x) => x.id === params.get("tab"))?.id ?? "programmes") as Tab;
  const years = q.data?.years ?? [];
  const current = years.find((y) => y.current) ?? years[0];
  const yearId = years.some((y) => y.id === params.get("year")) ? params.get("year")! : current?.id;
  if (q.isLoading) return <Spinner label="Loading the school" />;
  if (q.isError)
    return q.error instanceof ApiError && q.error.status === 404 ? (
      <EmptyState
        title="This school does not have the K-12 package."
        hint="OGC turns it on for K-12 schools."
      />
    ) : (
      <ErrorState message="Could not load the school." onRetry={() => q.refetch()} />
    );
  const o = q.data!;
  const go = (next: Partial<{ tab: Tab; year: string }>) => {
    const p = new URLSearchParams(params);
    if (next.tab) p.set("tab", next.tab);
    if (next.year) p.set("year", next.year);
    setParams(p);
  };
  const yearScoped =
    tab === "students" || tab === "homerooms" || tab === "classes" || tab === "promotion";
  return (
    <section className="space-y-5">
      <PageHeader
        title="School"
        subtitle="Programmes, school years, students, homerooms and subjects of your K-12 school."
      />
      <div className="grid gap-3 sm:grid-cols-4">
        <StatTile label={t("Programmes")} value={o.programmes.length} icon="book" tone="blue" />
        <StatTile label={t("School years")} value={o.years.length} icon="clock" tone="purple" />
        <StatTile
          label={t("Subjects")}
          value={o.subjects.filter((x) => x.active).length}
          icon="chart"
          tone="green"
        />
        <StatTile
          label={t("Learners in the school")}
          value={`${o.learners} / ${o.learnerCap}`}
          hint={t("the limit of your package")}
          icon="users"
          tone="orange"
        />
      </div>
      <div role="tablist" aria-label={t("School")} className="flex flex-wrap gap-2">
        {tabs.map((x) => (
          <button
            key={x.id}
            role="tab"
            type="button"
            aria-selected={tab === x.id}
            onClick={() => go({ tab: x.id })}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${
              tab === x.id
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(x.label)}
          </button>
        ))}
      </div>
      {!o.canManage &&
      tab !== "homeroom-attendance" &&
      tab !== "managebac" &&
      tab !== "positions" &&
      tab !== "units" &&
      tab !== "qa" ? (
        <p className="text-sm text-muted">
          {t("Read-only: only staff with school:manage change the school.")}
        </p>
      ) : o.scope &&
        !o.scope.all &&
        o.canManage &&
        tab !== "positions" &&
        tab !== "units" &&
        tab !== "qa" ? (
        <p className="text-sm text-muted">
          {t("As coordinator you change only your programme: {list}.", {
            list: o.programmes
              .filter((p) => o.scope!.programmes.includes(p.id))
              .map((p) => p.name)
              .join(", "),
          })}
        </p>
      ) : null}
      {yearScoped ? (
        years.length === 0 ? (
          <EmptyState title="No school year yet." hint="Add a programme, then a school year." />
        ) : (
          <>
            <YearPicker o={o} value={yearId!} onChange={(year) => go({ year })} />
            <YearTab o={o} yearId={yearId!} tab={tab} />
          </>
        )
      ) : tab === "programmes" ? (
        <ProgrammesTab o={o} />
      ) : tab === "years" ? (
        <YearsTab o={o} />
      ) : tab === "standards" ? (
        <StandardsTab o={o} />
      ) : tab === "matrix" ? (
        <MatrixTab o={o} />
      ) : tab === "timetable" ? (
        <TimetableTab o={o} />
      ) : tab === "homeroom-attendance" ? (
        <HomeroomTab />
      ) : tab === "managebac" ? (
        <ManagebacTab />
      ) : tab === "positions" ? (
        <PositionsTab o={o} />
      ) : tab === "qa" ? (
        <QaTab />
      ) : tab === "criteria" ? (
        <CriteriaTab o={o} />
      ) : tab === "plans" ? (
        <PlansTab o={o} />
      ) : tab === "termGrades" ? (
        <TermGradesTab o={o} />
      ) : tab === "reports" ? (
        <ReportCardsTab o={o} />
      ) : tab === "hocBa" ? (
        <HocBaTab />
      ) : tab === "units" ? (
        <UnitTemplatesTab o={o} />
      ) : (
        <SubjectsTab o={o} />
      )}
    </section>
  );
}

const coreSubjects = (o: SchoolOverview) =>
  o.subjects.filter(
    (x) => x.active && o.programmes.find((p) => p.id === x.programmeId)?.kind === "core",
  );
const programmeName = (o: SchoolOverview, id: string) =>
  o.programmes.find((p) => p.id === id)?.name ?? "";
const yearName = (o: SchoolOverview, y: SchoolYear) =>
  `${programmeName(o, y.programmeId)} · ${y.label}`;

function YearPicker({
  o,
  value,
  onChange,
}: {
  o: SchoolOverview;
  value: string;
  onChange: (id: string) => void;
}) {
  const t = useT();
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">{t("School year")}</span>
      <select className={INPUT} value={value} onChange={(e) => onChange(e.target.value)}>
        {o.years.map((y) => (
          <option key={y.id} value={y.id}>
            {yearName(o, y)}
            {y.current ? ` · ${t("current")}` : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

// ── programmes & grades ───────────────────────────────────────────────────────────────────
function ProgrammesTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const w = useSchoolWrite();
  const [preset, setPreset] = useState<ProgrammePreset>("gdpt_lower");
  const [name, setName] = useState("");
  const [enrich, setEnrich] = useState(false);
  return (
    <div className="space-y-4">
      {o.programmes.length === 0 ? (
        <EmptyState
          title="No programme yet."
          hint="Start with the programmes your school teaches."
        />
      ) : (
        o.programmes.map((p) => <ProgrammeCard key={p.id} p={p} canManage={o.canManage} />)
      )}
      {o.canManage ? (
        <Card>
          <h2 className="mb-3 font-semibold">{t("Add a programme")}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Programme">
              <select
                className={INPUT}
                value={preset}
                onChange={(e) => setPreset(e.target.value as ProgrammePreset)}
              >
                {PRESET_PICKER.map((x) => (
                  <option key={x} value={x}>
                    {t(PRESET_LABEL[x])}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Name (optional)">
              <input
                className={INPUT}
                value={name}
                maxLength={60}
                placeholder={PRESET_INFO[preset].name || t("Name")}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Button
              disabled={w.isPending || (preset === "other" && name.trim().length < 2)}
              onClick={() =>
                w.mutate(
                  {
                    path: "/programmes",
                    body: {
                      preset,
                      ...(name.trim() ? { name: name.trim() } : {}),
                      ...(preset === "other" && enrich ? { kind: "enrichment" } : {}),
                    },
                  },
                  { onSuccess: (r) => r.ok && setName("") },
                )
              }
            >
              {t("Add")}
            </Button>
            <Problem r={w.data} />
          </div>
          {preset === "other" ? (
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={enrich}
                onChange={(e) => setEnrich(e.target.checked)}
              />
              {t("Enrichment programme: students opt in, some subjects, extra periods")}
            </label>
          ) : null}
          <p className="mt-2 text-xs text-muted">
            {ENRICHMENT_PRESETS.includes(preset)
              ? t(
                  "An enrichment programme: students opt in. Its subjects are linked to the GDPT subjects they extend.",
                )
              : preset.startsWith("gdpt")
                ? t(
                    "The GDPT 2018 subjects of this level are added too; you can rename, hide or add subjects.",
                  )
                : t("The usual grades are added; you can relabel them and add more.")}
          </p>
        </Card>
      ) : null}
    </div>
  );
}

function ProgrammeCard({ p, canManage }: { p: SchoolProgramme; canManage: boolean }) {
  const t = useT();
  const w = useSchoolWrite();
  const [n, setN] = useState("");
  const [label, setLabel] = useState("");
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{p.name}</h2>
        <Chip>{t(PRESET_LABEL[p.preset])}</Chip>
        {p.kind === "enrichment" ? <Chip tone="accent">{t("Enrichment")}</Chip> : null}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {p.grades.length ? (
          p.grades.map((g) => (
            <Chip key={g.id} tone="info">
              {g.label}
            </Chip>
          ))
        ) : (
          <span className="text-sm text-muted">{t("No grade yet.")}</span>
        )}
      </div>
      {canManage ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Grade number (0 = kindergarten)">
            <input
              className={`${INPUT} w-24`}
              type="number"
              min={0}
              max={13}
              value={n}
              onChange={(e) => setN(e.target.value)}
            />
          </Field>
          <Field label="Label">
            <input
              className={INPUT}
              value={label}
              maxLength={40}
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <Button
            variant="ghost"
            disabled={w.isPending || n === "" || !label.trim()}
            onClick={() =>
              w.mutate(
                {
                  path: `/programmes/${p.id}/grades`,
                  body: { number: Number(n), label: label.trim() },
                },
                { onSuccess: (r) => r.ok && (setN(""), setLabel("")) },
              )
            }
          >
            {t("Add or relabel a grade")}
          </Button>
          <Problem r={w.data} />
        </div>
      ) : null}
    </Card>
  );
}

// ── school years ──────────────────────────────────────────────────────────────────────────
type TermRow = { label: string; startsOn: string; endsOn: string };
function YearsTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const w = useSchoolWrite();
  const [programmeId, setProgrammeId] = useState(o.programmes[0]?.id ?? "");
  const [label, setLabel] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [terms, setTerms] = useState<TermRow[]>([
    { label: "Học kỳ 1", startsOn: "", endsOn: "" },
    { label: "Học kỳ 2", startsOn: "", endsOn: "" },
  ]);
  const setTerm = (i: number, v: Partial<TermRow>) =>
    setTerms((ts) => ts.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const filled = terms.filter((x) => x.label.trim() && x.startsOn && x.endsOn);
  return (
    <div className="space-y-4">
      {o.programmes.map((p) => {
        const ys = o.years.filter((y) => y.programmeId === p.id);
        return (
          <Card key={p.id}>
            <h2 className="mb-2 font-semibold">{p.name}</h2>
            {ys.length === 0 ? (
              <p className="text-sm text-muted">{t("No school year yet.")}</p>
            ) : (
              <ul className="divide-y divide-border">
                {ys.map((y) => (
                  <li key={y.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                    <span className="font-medium">{y.label}</span>
                    <span className="text-muted">
                      {y.startsOn} → {y.endsOn}
                    </span>
                    {y.current ? <Chip tone="success">{t("current")}</Chip> : null}
                    {y.promotedTo ? <Chip tone="plain">{t("promoted")}</Chip> : null}
                    <Chip>{t("{n} students", { n: y.students })}</Chip>
                    {y.terms.map((x) => (
                      <Chip key={x.id} tone="info">
                        {x.label}: {x.startsOn} → {x.endsOn}
                      </Chip>
                    ))}
                    <span className="flex-1" />
                    {o.canManage && !y.current ? (
                      <Button
                        variant="ghost"
                        onClick={() =>
                          w.mutate({ path: `/years/${y.id}`, body: { current: true } })
                        }
                      >
                        {t("Make current")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        );
      })}
      {o.programmes.length === 0 ? (
        <EmptyState title="No programme yet." hint="Add a programme first." />
      ) : null}
      {o.canManage && o.programmes.length ? (
        <Card>
          <h2 className="mb-3 font-semibold">{t("Add a school year")}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Programme">
              <select
                className={INPUT}
                value={programmeId}
                onChange={(e) => setProgrammeId(e.target.value)}
              >
                {o.programmes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Label">
              <input
                className={INPUT}
                placeholder="2026-2027"
                value={label}
                maxLength={40}
                onChange={(e) => setLabel(e.target.value)}
              />
            </Field>
            <Field label="Starts">
              <input
                className={INPUT}
                type="date"
                value={startsOn}
                onChange={(e) => setStartsOn(e.target.value)}
              />
            </Field>
            <Field label="Ends">
              <input
                className={INPUT}
                type="date"
                value={endsOn}
                onChange={(e) => setEndsOn(e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-3 space-y-2">
            <p className="text-xs text-muted">{t("Terms (optional)")}</p>
            {terms.map((x, i) => (
              <div key={i} className="flex flex-wrap gap-2">
                <input
                  className={INPUT}
                  aria-label={t("Term")}
                  value={x.label}
                  maxLength={40}
                  onChange={(e) => setTerm(i, { label: e.target.value })}
                />
                <input
                  className={INPUT}
                  aria-label={t("Starts")}
                  type="date"
                  value={x.startsOn}
                  onChange={(e) => setTerm(i, { startsOn: e.target.value })}
                />
                <input
                  className={INPUT}
                  aria-label={t("Ends")}
                  type="date"
                  value={x.endsOn}
                  onChange={(e) => setTerm(i, { endsOn: e.target.value })}
                />
              </div>
            ))}
            {terms.length < 4 ? (
              <button
                type="button"
                className="text-sm text-brand-ink underline"
                onClick={() =>
                  setTerms((ts) => [
                    ...ts,
                    { label: `Học kỳ ${ts.length + 1}`, startsOn: "", endsOn: "" },
                  ])
                }
              >
                {t("Add a term")}
              </button>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              disabled={w.isPending || label.trim().length < 4 || !startsOn || !endsOn}
              onClick={() =>
                w.mutate(
                  {
                    path: "/years",
                    body: { programmeId, label: label.trim(), startsOn, endsOn, terms: filled },
                  },
                  { onSuccess: (r) => r.ok && setLabel("") },
                )
              }
            >
              {t("Add the year")}
            </Button>
            <Problem r={w.data} />
          </div>
        </Card>
      ) : null}
    </div>
  );
}

// ── subjects ──────────────────────────────────────────────────────────────────────────────
function SubjectsTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const w = useSchoolWrite();
  const [programmeId, setProgrammeId] = useState(o.programmes[0]?.id ?? "");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [grades, setGrades] = useState<number[]>([]);
  const p = o.programmes.find((x) => x.id === programmeId);
  return (
    <div className="space-y-4">
      {o.programmes.length > 1 ? (
        <div role="tablist" aria-label={t("Programme")} className="flex flex-wrap gap-2">
          {o.programmes.map((x) => (
            <button
              key={x.id}
              role="tab"
              type="button"
              aria-selected={x.id === programmeId}
              onClick={() => (setProgrammeId(x.id), setGrades([]))}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                x.id === programmeId
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {x.name} · {o.subjects.filter((y) => y.programmeId === x.id).length}
            </button>
          ))}
        </div>
      ) : null}
      {o.programmes
        .filter((x) => x.id === programmeId)
        .map((pr) => {
          const list = o.subjects.filter((x) => x.programmeId === pr.id);
          const missing = (PRESET_SUBJECTS[pr.preset] ?? []).filter(
            (x) => !list.some((y) => y.name === x.name),
          ).length;
          return (
            <Card key={pr.id}>
              <div className="mb-2 flex flex-wrap items-center gap-3">
                <h2 className="font-semibold">{pr.name}</h2>
                <span className="flex-1" />
                {o.canManage && missing > 0 ? (
                  <Button
                    variant="ghost"
                    disabled={w.isPending}
                    onClick={() =>
                      w.mutate({ path: `/programmes/${pr.id}/subjects/preset`, body: {} })
                    }
                  >
                    {t("Add the {n} usual subjects of this programme", { n: missing })}
                  </Button>
                ) : null}
              </div>
              {list.length === 0 ? (
                <p className="text-sm text-muted">{t("No subject yet.")}</p>
              ) : (
                <ul className="divide-y divide-border">
                  {list.map((x) => (
                    <li
                      key={x.id}
                      className={`flex flex-wrap items-center gap-2 py-2 text-sm ${x.active ? "" : "opacity-60"}`}
                    >
                      <span className="font-medium">{x.name}</span>
                      {x.group ? <Chip>{x.group}</Chip> : null}
                      {x.grades.length ? (
                        <span className="text-muted">
                          {t("grades")} {x.grades.join(", ")}
                        </span>
                      ) : null}
                      {x.source === "gdpt2018" ? <Chip tone="info">GDPT 2018</Chip> : null}
                      {!x.active ? <Chip tone="muted">{t("hidden")}</Chip> : null}
                      {x.coreSubjectId ? (
                        <Chip tone="accent">
                          {t("extends {subject}", { subject: subjectLabel(o, x.coreSubjectId) })}
                        </Chip>
                      ) : null}
                      <span className="flex-1" />
                      {pr.kind === "enrichment" && o.canManage ? (
                        <select
                          aria-label={t("Extends")}
                          className={INPUT}
                          value={x.coreSubjectId ?? ""}
                          onChange={(e) =>
                            w.mutate({
                              path: `/subjects/${x.id}`,
                              body: { coreSubjectId: e.target.value || null },
                            })
                          }
                        >
                          <option value="">{t("extends no core subject")}</option>
                          {coreSubjects(o).map((c) => (
                            <option key={c.id} value={c.id}>
                              {subjectLabel(o, c.id)}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      <Link
                        to={`/school?tab=standards&subject=${x.id}`}
                        className="rounded-full border border-border px-3 py-1 text-xs font-semibold hover:bg-surface-2"
                      >
                        {t("{n} standards", { n: x.standards })}
                      </Link>
                      {o.canManage ? (
                        <Button
                          variant="ghost"
                          onClick={() =>
                            w.mutate({ path: `/subjects/${x.id}`, body: { active: !x.active } })
                          }
                        >
                          {x.active ? t("Hide") : t("Show")}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
      {o.canManage && p ? (
        <Card>
          <h2 className="mb-3 font-semibold">{t("Add a subject")}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Programme">
              <select
                className={INPUT}
                value={programmeId}
                onChange={(e) => (setProgrammeId(e.target.value), setGrades([]))}
              >
                {o.programmes.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Subject">
              <input
                className={INPUT}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Group (optional)">
              <input
                className={INPUT}
                value={group}
                maxLength={40}
                onChange={(e) => setGroup(e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2" aria-label={t("Grades")}>
            {p.grades.map((g) => (
              <label key={g.id} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={grades.includes(g.number)}
                  onChange={(e) =>
                    setGrades((gs) =>
                      e.target.checked ? [...gs, g.number] : gs.filter((x) => x !== g.number),
                    )
                  }
                />
                {g.label}
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              disabled={w.isPending || name.trim().length < 2}
              onClick={() =>
                w.mutate(
                  {
                    path: "/subjects",
                    body: { programmeId, name: name.trim(), group: group.trim(), grades },
                  },
                  { onSuccess: (r) => r.ok && (setName(""), setGrades([])) },
                )
              }
            >
              {t("Add")}
            </Button>
            <Problem r={w.data} />
          </div>
        </Card>
      ) : null}
    </div>
  );
}

// ── one year: students, homerooms, subject classes, promotion ─────────────────────────────
function YearTab({ o, yearId, tab }: { o: SchoolOverview; yearId: string; tab: Tab }) {
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["school", "year", yearId],
    queryFn: () => platformApi.schoolYear(s, yearId),
  });
  if (q.isLoading) return <Spinner label="Loading the year" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load the year." onRetry={() => q.refetch()} />;
  const d = q.data;
  if (tab === "students") return <StudentsTab o={o} d={d} />;
  if (tab === "homerooms") return <HomeroomsTab o={o} d={d} />;
  if (tab === "classes") return <ClassesTab o={o} d={d} />;
  return <PromotionTab o={o} d={d} />;
}

const gradeLabel = (d: SchoolYearDetail, id: string | null) =>
  d.programme.grades.find((g) => g.id === id)?.label ?? "—";
const teacherName = (o: SchoolOverview, id: string | null) =>
  o.teachers.find((x) => x.id === id)?.name ?? "—";

function TeacherSelect({
  o,
  value,
  onChange,
  label,
  none = "—",
}: {
  o: SchoolOverview;
  value: string | null;
  onChange: (id: string | null) => void;
  label: string;
  none?: string;
}) {
  const t = useT();
  return (
    <select
      aria-label={t(label)}
      className={INPUT}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{t(none)}</option>
      {o.teachers.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}

function StudentsTab({ o, d }: { o: SchoolOverview; d: SchoolYearDetail }) {
  const t = useT();
  const w = useSchoolWrite();
  const [find, setFind] = useState("");
  const [pick, setPick] = useState<string[]>([]);
  const [gradeId, setGradeId] = useState(d.programme.grades[0]?.id ?? "");
  const roles = advisorRolesFor(d.programme.preset);
  const advisorOf = (st: SchoolYearDetail["students"][number], role: AdvisorRole) =>
    st.advisors.find((a) => a.role === role)?.teacherId ?? null;
  const shown = d.available.filter((a) => a.name.toLowerCase().includes(find.trim().toLowerCase()));
  const student = (learnerId: string, body: object) =>
    w.mutate({ path: `/years/${d.year.id}/students/${encodeURIComponent(learnerId)}`, body });
  return (
    <div className="space-y-4">
      <Problem r={w.data} />
      {d.programme.grades.map((g) => {
        const list = d.students.filter((x) => x.gradeId === g.id);
        if (list.length === 0) return null;
        const homerooms = d.homerooms.filter((h) => h.gradeId === g.id);
        return (
          <Card key={g.id}>
            <h2 className="mb-2 font-semibold">
              {g.label}{" "}
              <span className="text-sm font-normal text-muted">
                · {t("{n} students", { n: list.length })}
              </span>
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="w-[30%] py-1 pr-3">{t("Name")}</th>
                    <th className="py-1 pr-3">{t("Grade")}</th>
                    <th className="py-1 pr-3">{t("Homeroom")}</th>
                    {roles.map((r) => (
                      <th key={r} className="py-1 pr-3">
                        {t(ADVISOR_LABEL[r])}
                      </th>
                    ))}
                    <th className="py-1" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {list.map((st) => (
                    <tr key={st.learnerId}>
                      <td className="py-2 pr-3">
                        <span className="font-medium">{st.name}</span>
                        {st.status !== "active" ? (
                          <span className="ml-2">
                            <Chip tone="muted">
                              {t(st.status === "graduated" ? "graduated" : "left")}
                            </Chip>
                          </span>
                        ) : null}
                        {st.alsoIn.map((p) => (
                          <span key={p} className="ml-2">
                            <Chip tone="info">{t("also {programme}", { programme: p })}</Chip>
                          </span>
                        ))}
                      </td>
                      <td className="py-2 pr-3">
                        {o.canManage ? (
                          <select
                            aria-label={t("Grade")}
                            className={INPUT}
                            value={st.gradeId}
                            onChange={(e) => student(st.learnerId, { gradeId: e.target.value })}
                          >
                            {d.programme.grades.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          gradeLabel(d, st.gradeId)
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        {o.canManage ? (
                          <select
                            aria-label={t("Homeroom")}
                            className={INPUT}
                            value={st.homeroomId ?? ""}
                            onChange={(e) =>
                              student(st.learnerId, { homeroomId: e.target.value || null })
                            }
                          >
                            <option value="">—</option>
                            {homerooms.map((h) => (
                              <option key={h.id} value={h.id}>
                                {h.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          (d.homerooms.find((h) => h.id === st.homeroomId)?.name ?? "—")
                        )}
                      </td>
                      {roles.map((r) => (
                        <td key={r} className="py-2 pr-3">
                          {o.canManage ? (
                            <TeacherSelect
                              o={o}
                              label={ADVISOR_LABEL[r]}
                              value={advisorOf(st, r)}
                              onChange={(id) => student(st.learnerId, { advisors: { [r]: id } })}
                            />
                          ) : (
                            teacherName(o, advisorOf(st, r))
                          )}
                        </td>
                      ))}
                      <td className="py-2 text-right">
                        {o.canManage ? (
                          <button
                            type="button"
                            className="text-xs text-danger underline"
                            onClick={() => student(st.learnerId, { remove: true })}
                          >
                            {t("Remove from the year")}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
      {d.students.length === 0 ? <EmptyState title="No student in this year yet." /> : null}
      {o.canManage ? (
        <Card>
          <h2 className="mb-1 font-semibold">
            {t("Enrol students in {year}", { year: `${d.programme.name} · ${d.year.label}` })}
          </h2>
          <p className="mb-3 text-xs text-muted">
            {t("A student may follow two programmes: enrol them in each programme's year.")}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Find">
              <input className={INPUT} value={find} onChange={(e) => setFind(e.target.value)} />
            </Field>
            <Field label="Grade">
              <select
                className={INPUT}
                value={gradeId}
                onChange={(e) => setGradeId(e.target.value)}
              >
                {d.programme.grades.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              disabled={w.isPending || pick.length === 0 || !gradeId}
              onClick={() =>
                w.mutate(
                  { path: `/years/${d.year.id}/enrol`, body: { learnerIds: pick, gradeId } },
                  { onSuccess: (r) => r.ok && setPick([]) },
                )
              }
            >
              {t("Enrol {n}", { n: pick.length })}
            </Button>
          </div>
          <div className="mt-3 grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-3">
            {shown.length === 0 ? (
              <p className="text-sm text-muted">{t("Every learner is already in this year.")}</p>
            ) : null}
            {shown.map((a) => (
              <label key={a.learnerId} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={pick.includes(a.learnerId)}
                  onChange={(e) =>
                    setPick((p) =>
                      e.target.checked ? [...p, a.learnerId] : p.filter((x) => x !== a.learnerId),
                    )
                  }
                />
                {a.name}
              </label>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function HomeroomsTab({ o, d }: { o: SchoolOverview; d: SchoolYearDetail }) {
  const t = useT();
  const w = useSchoolWrite();
  const [gradeId, setGradeId] = useState(d.programme.grades[0]?.id ?? "");
  const [name, setName] = useState("");
  const [teacherId, setTeacherId] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Problem r={w.data} />
      {d.homerooms.length === 0 ? (
        <EmptyState
          title="No homeroom class yet."
          hint="A homeroom class (6A1) has a form teacher; a student is in one per year."
        />
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {d.homerooms.map((h) => {
              const without = d.students
                .filter((x) => x.gradeId === h.gradeId && !x.homeroomId)
                .map((x) => x.learnerId);
              return (
                <li key={h.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <span className="font-semibold">{h.name}</span>
                  <Chip>{gradeLabel(d, h.gradeId)}</Chip>
                  <Chip tone="info">{t("{n} students", { n: h.members })}</Chip>
                  <span className="text-muted">{t("Form teacher")}</span>
                  {o.canManage ? (
                    <TeacherSelect
                      o={o}
                      label="Form teacher"
                      value={h.teacherId}
                      onChange={(id) =>
                        w.mutate({ path: `/homerooms/${h.id}`, body: { teacherId: id } })
                      }
                    />
                  ) : (
                    teacherName(o, h.teacherId)
                  )}
                  <span className="flex-1" />
                  {o.canManage && without.length ? (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        w.mutate({ path: `/homerooms/${h.id}`, body: { add: without } })
                      }
                    >
                      {t("Add the {n} students of this grade without a homeroom", {
                        n: without.length,
                      })}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {o.canManage ? (
        <Card>
          <h2 className="mb-3 font-semibold">{t("Add a homeroom class")}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Grade">
              <select
                className={INPUT}
                value={gradeId}
                onChange={(e) => setGradeId(e.target.value)}
              >
                {d.programme.grades.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Name">
              <input
                className={INPUT}
                placeholder="6A1"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Form teacher">
              <TeacherSelect o={o} label="Form teacher" value={teacherId} onChange={setTeacherId} />
            </Field>
            <Button
              disabled={w.isPending || !name.trim() || !gradeId}
              onClick={() =>
                w.mutate(
                  {
                    path: `/years/${d.year.id}/homerooms`,
                    body: { gradeId, name: name.trim(), teacherId },
                  },
                  { onSuccess: (r) => r.ok && setName("") },
                )
              }
            >
              {t("Add")}
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function ClassesTab({ o, d }: { o: SchoolOverview; d: SchoolYearDetail }) {
  const t = useT();
  const w = useSchoolWrite();
  const subjects = o.subjects.filter((x) => x.programmeId === d.programme.id && x.active);
  const [classId, setClassId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [gradeId, setGradeId] = useState("");
  const [co, setCo] = useState<string | null>(null);
  const subjectName = (id: string) => o.subjects.find((x) => x.id === id)?.name ?? "—";
  return (
    <div className="space-y-4">
      <Problem r={w.data} />
      {d.classes.length === 0 ? (
        <EmptyState
          title="No subject class in this year yet."
          hint="Link the school's classes to a subject and a grade."
        />
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {d.classes.map((k) => (
              <li key={k.classId} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="font-semibold">{k.name}</span>
                <Chip tone="info">{subjectName(k.subjectId)}</Chip>
                {k.gradeId ? <Chip>{gradeLabel(d, k.gradeId)}</Chip> : null}
                <span className="text-muted">
                  {teacherName(o, k.teacherId)}
                  {k.teachers
                    .map(
                      (x) =>
                        ` · ${teacherName(o, x.teacherId)} (${t(x.role === "co_teacher" ? "co-teacher" : x.role === "observer" ? "observer" : "student teacher")})`,
                    )
                    .join("")}
                </span>
                <Chip>{t("{n} students", { n: k.learners })}</Chip>
                <span className="flex-1" />
                {o.canManage ? (
                  <button
                    type="button"
                    className="text-xs text-danger underline"
                    onClick={() =>
                      w.mutate({
                        path: `/classes/${encodeURIComponent(k.classId)}`,
                        body: { unlink: true },
                      })
                    }
                  >
                    {t("Unlink")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {o.canManage ? (
        <Card>
          <h2 className="mb-3 font-semibold">{t("Link a class as a subject class")}</h2>
          {d.unlinkedClasses.length === 0 ? (
            <p className="text-sm text-muted">
              {t("Every class is linked. New classes are added under Classes.")}
            </p>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Class">
                <select
                  className={INPUT}
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                >
                  <option value="">—</option>
                  {d.unlinkedClasses.map((k) => (
                    <option key={k.classId} value={k.classId}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Subject">
                <select
                  className={INPUT}
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                >
                  <option value="">—</option>
                  {subjects.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Grade">
                <select
                  className={INPUT}
                  value={gradeId}
                  onChange={(e) => setGradeId(e.target.value)}
                >
                  <option value="">{t("several grades")}</option>
                  {d.programme.grades.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Co-teacher (optional)">
                <TeacherSelect o={o} label="Co-teacher (optional)" value={co} onChange={setCo} />
              </Field>
              <Button
                disabled={w.isPending || !classId || !subjectId}
                onClick={() =>
                  w.mutate(
                    {
                      path: `/classes/${encodeURIComponent(classId)}`,
                      body: {
                        yearId: d.year.id,
                        subjectId,
                        gradeId: gradeId || null,
                        teachers: co ? [{ teacherId: co, role: "co_teacher" }] : [],
                      },
                    },
                    { onSuccess: (r) => r.ok && (setClassId(""), setCo(null)) },
                  )
                }
              >
                {t("Link")}
              </Button>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}

function PromotionTab({ o, d }: { o: SchoolOverview; d: SchoolYearDetail }) {
  const t = useT();
  const w = useSchoolWrite();
  const later = useMemo(
    () => o.years.filter((y) => y.programmeId === d.programme.id && y.startsOn > d.year.startsOn),
    [o.years, d.programme.id, d.year.startsOn],
  );
  const [toYearId, setToYearId] = useState(later[later.length - 1]?.id ?? "");
  const [keep, setKeep] = useState<string[]>([]);
  const [plan, setPlan] = useState<PromotionPlan | null>(null);
  const [sure, setSure] = useState(false);
  const [stale, setStale] = useState(false);
  const [done, setDone] = useState(false);
  const run = (apply: boolean) =>
    w.mutate(
      { path: `/years/${d.year.id}/promote`, body: { toYearId, keep, apply } },
      {
        onSuccess: (r) => {
          if (r.ok && r.plan) {
            setPlan(r.plan);
            setStale(false);
          }
          if (r.ok && apply) setDone(true);
          setSure(false);
        },
      },
    );
  if (d.year.promotedTo && !done) {
    const to = o.years.find((y) => y.id === d.year.promotedTo);
    return (
      <EmptyState
        title={t("{year} was promoted to {to}.", { year: d.year.label, to: to?.label ?? "" })}
      />
    );
  }
  if (later.length === 0)
    return (
      <EmptyState
        title="Add the next school year first."
        hint="Promotion moves the students of this year into the next year of the same programme."
      />
    );
  return (
    <div className="space-y-4">
      <Card>
        <p className="text-sm text-muted">
          {t(
            "Each student moves up one grade; students you tick stay in their grade; the last grade graduates. Homerooms and advisors are set again in the new year. The new year becomes current.",
          )}
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Field label="Into">
            <select
              className={INPUT}
              value={toYearId}
              onChange={(e) => (setToYearId(e.target.value), setPlan(null))}
            >
              {later.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.label}
                </option>
              ))}
            </select>
          </Field>
          <Button
            variant="ghost"
            disabled={w.isPending || !toYearId || done}
            onClick={() => run(false)}
          >
            {t("Preview")}
          </Button>
          {o.canManage && plan && !stale && !done ? (
            sure ? (
              <>
                <Button disabled={w.isPending} onClick={() => run(true)}>
                  {t("Yes, promote now")}
                </Button>
                <Button variant="ghost" onClick={() => setSure(false)}>
                  {t("Cancel")}
                </Button>
              </>
            ) : (
              <Button onClick={() => setSure(true)}>{t("Promote")}</Button>
            )
          ) : null}
          <Problem r={w.data} />
        </div>
      </Card>
      {done ? (
        <p role="status" className="text-sm font-medium text-success-ink">
          {t("Promoted: {moved} moved up, {kept} stayed, {graduated} graduated.", {
            moved: plan?.moved ?? 0,
            kept: plan?.kept ?? 0,
            graduated: plan?.graduated ?? 0,
          })}
        </p>
      ) : null}
      {plan ? (
        <Card>
          {stale ? (
            <p className="mb-2 text-sm text-amber-ink">
              {t("You changed who stays — preview again before promoting.")}
            </p>
          ) : null}
          <div className="mb-2 flex flex-wrap gap-2">
            <Chip tone="info">{t("{n} move up", { n: plan.moved })}</Chip>
            <Chip>{t("{n} stay", { n: plan.kept })}</Chip>
            <Chip tone="success">{t("{n} graduate", { n: plan.graduated })}</Chip>
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="py-1 pr-3">{t("Stays")}</th>
                <th className="py-1 pr-3">{t("Name")}</th>
                <th className="py-1 pr-3">{plan.fromYear}</th>
                <th className="py-1">{plan.toYear}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {plan.lines.map((l) => (
                <tr key={l.learnerId}>
                  <td className="py-1.5 pr-3">
                    <input
                      type="checkbox"
                      aria-label={t("{name} stays in the grade", { name: l.name })}
                      disabled={done || l.action === "already"}
                      checked={keep.includes(l.learnerId)}
                      onChange={(e) => {
                        setKeep((k) =>
                          e.target.checked
                            ? [...k, l.learnerId]
                            : k.filter((x) => x !== l.learnerId),
                        );
                        setStale(true);
                      }}
                    />
                  </td>
                  <td className="py-1.5 pr-3">{l.name}</td>
                  <td className="py-1.5 pr-3">{l.from}</td>
                  <td className="py-1.5">
                    {l.action === "graduates"
                      ? t("graduates")
                      : l.action === "already"
                        ? t("already in the new year")
                        : l.to}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}
