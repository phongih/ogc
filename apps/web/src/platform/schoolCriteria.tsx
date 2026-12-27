/*
 * CP-1 (owner 27/12): the assessment criteria of each subject, grouped by subject group. Units,
 * tasks and the gradebook (K12-3) refer to them. MYP: the official A–D criteria (names only,
 * levels 0–8) added in one step; PYP: Scope & Sequence strands (5 levels); DP: components (1–7).
 * The programme's coordinator and the subject's Subject Lead change them; everyone else reads.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CRITERION_SCALES,
  type CriteriaSubject,
  type CriterionScale,
  type SchoolCriterion,
  type SchoolOverview,
} from "@ogc/contracts";
import { Button, Card, Chip, ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { INPUT, Problem, useSchoolWrite } from "./schoolKit";

const scaleLabel = (k: CriterionScale) => CRITERION_SCALES.find((x) => x.key === k)?.label ?? k;
const defaultScale = (preset: string): CriterionScale =>
  preset === "ib_pyp" ? "pyp_5" : preset === "ib_dp" ? "dp_1_7" : "myp_0_8";

export function CriteriaTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const s = useSignedIn();
  const programmes = o.programmes;
  const [programme, setProgramme] = useState(
    () =>
      programmes.find((p) => p.preset === "ib_myp")?.id ??
      programmes.find((p) => p.kind === "core")?.id ??
      programmes[0]?.id ??
      "",
  );
  const q = useQuery({
    queryKey: ["school", "criteria", programme],
    queryFn: () => platformApi.schoolCriteria(s, programme),
    enabled: !!programme,
  });
  const preset = useSchoolWrite();
  if (!programmes.length) return <p className="text-sm text-muted">{t("No programme yet.")}</p>;
  const v = q.data;
  const groups = v ? [...new Set(v.subjects.map((x) => x.group.trim()))] : [];
  const canAny = !!v?.subjects.some((x) => x.canEdit);
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 className="font-semibold">{t("Assessment criteria")}</h2>
            <p className="text-sm text-muted">
              {t(
                "The criteria each subject is assessed on. Units, tasks and the gradebook refer to them instead of copying their text. The programme's coordinator and the subject's Subject Lead change them.",
              )}
            </p>
          </div>
          <select
            className={INPUT}
            aria-label={t("Programme")}
            value={programme}
            onChange={(e) => setProgramme(e.target.value)}
          >
            {programmes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        {v?.mypPreset && canAny ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-ogc bg-surface-2 p-3 text-sm">
            <span className="min-w-0 flex-1">
              {t(
                "Add IB's MYP criteria A–D (official names, levels 0–8) to every subject without criteria, by its subject group.",
              )}
            </span>
            <Button
              disabled={preset.isPending}
              onClick={() =>
                preset.mutate({ path: "/criteria/myp-preset", body: { programmeId: programme } })
              }
            >
              {t("Add MYP criteria")}
            </Button>
            {preset.data?.ok ? (
              <span role="status" className="w-full text-xs">
                {t("{n} criteria added to {s} subjects.", {
                  n: preset.data.added ?? 0,
                  s: preset.data.subjects ?? 0,
                })}
                {preset.data.unmatched?.length
                  ? ` ${t("No MYP criteria for the groups: {g}.", { g: preset.data.unmatched.join(", ") })}`
                  : ""}
              </span>
            ) : (
              <Problem r={preset.data} />
            )}
          </div>
        ) : null}
      </Card>
      {q.isLoading ? (
        <Spinner label="Loading" />
      ) : q.isError || !v ? (
        <ErrorState message="Could not load." onRetry={() => q.refetch()} />
      ) : v.subjects.length === 0 ? (
        <p className="text-sm text-muted">{t("No subject in this programme yet.")}</p>
      ) : (
        groups.map((g) => (
          <Card key={g || "-"}>
            <h3 className="mb-2 font-semibold">{g || t("No subject group")}</h3>
            <ul className="divide-y divide-border">
              {v.subjects
                .filter((x) => x.group.trim() === g)
                .map((x) => (
                  <SubjectCriteria key={x.id} x={x} scale={defaultScale(v.preset)} />
                ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}

function SubjectCriteria({ x, scale }: { x: CriteriaSubject; scale: CriterionScale }) {
  const t = useT();
  const save = useSchoolWrite();
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [sc, setSc] = useState<CriterionScale>(scale);
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-40 font-medium">{x.name}</span>
        {x.criteria.length === 0 ? (
          <span className="text-xs text-muted">{t("No criteria yet.")}</span>
        ) : (
          x.criteria.map((c) => <CriterionChip key={c.id} c={c} edit={x.canEdit} />)
        )}
        {x.canEdit && !adding ? (
          <button
            type="button"
            className="text-xs font-semibold text-brand hover:underline"
            onClick={() => {
              setCode(String.fromCharCode(65 + x.criteria.length).slice(0, 1));
              setAdding(true);
            }}
          >
            {t("+ Criterion")}
          </button>
        ) : null}
      </div>
      {adding ? (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              {
                path: "/criteria",
                body: { subjectId: x.id, code: code.trim(), name: name.trim(), scale: sc },
              },
              {
                onSuccess: (r) => {
                  if (r.ok) {
                    setAdding(false);
                    setName("");
                  }
                },
              },
            );
          }}
        >
          <input
            className={`${INPUT} w-20`}
            aria-label={t("Code")}
            value={code}
            maxLength={12}
            onChange={(e) => setCode(e.target.value)}
          />
          <input
            className={`${INPUT} min-w-56 flex-1`}
            aria-label={t("Criterion name")}
            placeholder={t("Criterion name")}
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
          <select
            className={INPUT}
            aria-label={t("Scale")}
            value={sc}
            onChange={(e) => setSc(e.target.value as CriterionScale)}
          >
            {CRITERION_SCALES.map((k) => (
              <option key={k.key} value={k.key}>
                {t(k.label)}
              </option>
            ))}
          </select>
          <Button type="submit" disabled={!code.trim() || !name.trim() || save.isPending}>
            {t("Add")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
            {t("Cancel")}
          </Button>
          <Problem r={save.data} />
        </form>
      ) : null}
    </li>
  );
}

function CriterionChip({ c, edit }: { c: SchoolCriterion; edit: boolean }) {
  const t = useT();
  const save = useSchoolWrite();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(c.name);
  const label = `${c.code} · ${c.name}`;
  if (!open)
    return edit ? (
      <button
        type="button"
        title={t(scaleLabel(c.scale))}
        onClick={() => setOpen(true)}
        className="rounded-full"
      >
        <Chip>{label}</Chip>
      </button>
    ) : (
      <span title={t(scaleLabel(c.scale))}>
        <Chip>{label}</Chip>
      </span>
    );
  return (
    <span className="flex flex-wrap items-center gap-1 rounded-ogc border border-border p-1">
      <span className="text-xs font-semibold">{c.code}</span>
      <input
        className={`${INPUT} min-w-48`}
        aria-label={t("Criterion name")}
        value={name}
        maxLength={120}
        onChange={(e) => setName(e.target.value)}
      />
      <Button
        disabled={!name.trim() || save.isPending}
        onClick={() =>
          save.mutate(
            { path: `/criteria/${c.id}`, body: { name: name.trim() } },
            { onSuccess: (r) => r.ok && setOpen(false) },
          )
        }
      >
        {t("Save")}
      </Button>
      <Button
        variant="ghost"
        disabled={save.isPending}
        onClick={() => save.mutate({ path: `/criteria/${c.id}`, body: { remove: true } })}
      >
        {t("Remove")}
      </Button>
      <Button variant="ghost" onClick={() => setOpen(false)}>
        {t("Cancel")}
      </Button>
      <Problem r={save.data} />
    </span>
  );
}
