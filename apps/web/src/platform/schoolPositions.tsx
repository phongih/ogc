/*
 * K12-R-1 (owner 25/12): the academic roles of an international K-12 school. The school's
 * administrator appoints the academic manager; the academic manager appoints the coordinators
 * (PYP, MYP, DP…, and MOET for every GDPT 2018 programme). A coordinator changes their programme
 * only; the academic manager everything academic.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SchoolOverview, SchoolPosition } from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT, Problem, useSchoolWrite } from "./schoolKit";

const titleOf = (p: SchoolPosition, t: (k: string) => string) =>
  p.kind === "subject_lead"
    ? `${p.programmeName ?? ""} ${t("Subject Lead")} · ${p.subjectGroup ?? p.subjectName ?? ""}`
    : p.kind === "academic_manager"
      ? t("Academic Manager")
      : p.kind === "qa"
        ? t("QA (quality assurance)")
        : p.moet
          ? t("MOET Coordinator")
          : `${p.programmeName ?? ""} Coordinator`;

export function PositionsTab({ o }: { o: SchoolOverview }) {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["school", "positions"],
    queryFn: () => platformApi.schoolPositions(s),
  });
  const save = useSchoolWrite();
  const [who, setWho] = useState("");
  const [what, setWhat] = useState("");
  // CP-1: what a Subject Lead leads: "g:<group>" or "s:<subject id>"
  const [led, setLed] = useState("");
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const core = o.programmes.filter((p) => p.kind === "core");
  const ib = core.filter((p) => !p.preset.startsWith("gdpt"));
  const hasMoet = core.some((p) => p.preset.startsWith("gdpt"));
  const choices = [
    ...(v.canAppointManager
      ? [
          { id: "am", label: t("Academic Manager") },
          { id: "qa", label: t("QA (quality assurance)") },
        ]
      : []),
    ...(v.canAppointCoordinators
      ? [
          ...ib.map((p) => ({ id: `p:${p.id}`, label: `${p.name} Coordinator` })),
          ...(hasMoet
            ? [{ id: "moet", label: t("MOET Coordinator (every GDPT 2018 programme)") }]
            : []),
        ]
      : []),
    ...o.programmes
      .filter((p) => (v.subjectLeadProgrammes ?? []).includes(p.id))
      .map((p) => ({ id: `sl:${p.id}`, label: `${p.name} ${t("Subject Lead")}` })),
  ];
  const slProgramme = what.startsWith("sl:") ? what.slice(3) : "";
  const slSubjects = o.subjects.filter((x) => x.active && x.programmeId === slProgramme);
  const slGroups = [...new Set(slSubjects.map((x) => x.group.trim()).filter(Boolean))].sort();
  const body = () =>
    slProgramme
      ? {
          principal: who,
          kind: "subject_lead",
          programme: slProgramme,
          ...(led.startsWith("g:") ? { group: led.slice(2) } : { subject: led.slice(2) }),
        }
      : what === "am"
        ? { principal: who, kind: "academic_manager" }
        : what === "qa"
          ? { principal: who, kind: "qa" }
          : what === "moet"
            ? { principal: who, kind: "coordinator", moet: true }
            : { principal: who, kind: "coordinator", programme: what.slice(2) };
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="mb-1 font-semibold">{t("Academic roles")}</h2>
        <p className="mb-3 text-sm text-muted">
          {t(
            "The Academic Manager is responsible for everything academic in the school and appoints the coordinators. A coordinator changes their own programme: subjects, grades, standards, subject classes, homerooms, bell schedules, timetables and sessions. School years, enrolment, promotion and ManageBac stay with the Academic Manager and the school's administrators. A role goes to a teacher or a staff member, on top of their account.",
          )}{" "}
          {t(
            "A coordinator appoints the Subject Leads of their programme: a Subject Lead leads a subject group or a subject, changes its assessment criteria, reads its courses and comments its units.",
          )}
        </p>
        {v.positions.length === 0 ? (
          <p className="text-sm text-muted">{t("No academic role yet.")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {v.positions.map((p) => {
              const mayEnd =
                p.kind === "subject_lead"
                  ? (v.subjectLeadProgrammes ?? []).includes(p.programmeId ?? "")
                  : p.kind !== "coordinator"
                    ? v.canAppointManager
                    : v.canAppointCoordinators;
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <span className="min-w-48 font-semibold">{titleOf(p, t)}</span>
                  <span className="flex-1">
                    {p.name}
                    {p.role ? (
                      <span className="ml-2 text-xs text-muted">
                        · {t(p.role === "staff" ? "Staff" : "Teacher")}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-xs text-muted">
                    {t("appointed {date} by {who}", {
                      date: p.appointedAt.slice(0, 10),
                      who: p.appointedBy,
                    })}
                  </span>
                  {mayEnd ? (
                    <Button
                      variant="ghost"
                      disabled={save.isPending}
                      onClick={() => save.mutate({ path: `/positions/${p.id}/end`, body: {} })}
                    >
                      {t("End")}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {choices.length ? (
        <Card>
          <h3 className="mb-2 font-semibold">{t("Appoint")}</h3>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ path: "/positions", body: body() });
            }}
          >
            <Field label="Role">
              <select
                className={INPUT}
                value={what}
                onChange={(e) => {
                  setWhat(e.target.value);
                  setLed("");
                }}
              >
                <option value="">—</option>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            {slProgramme ? (
              <Field label="Subject group or subject">
                <select className={INPUT} value={led} onChange={(e) => setLed(e.target.value)}>
                  <option value="">—</option>
                  {slGroups.length ? (
                    <optgroup label={t("Subject groups")}>
                      {slGroups.map((g) => (
                        <option key={g} value={`g:${g}`}>
                          {g}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  <optgroup label={t("Subjects")}>
                    {slSubjects.map((x) => (
                      <option key={x.id} value={`s:${x.id}`}>
                        {x.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </Field>
            ) : null}
            <Field label="Teacher or staff member">
              <select className={INPUT} value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">—</option>
                {v.people.map((p) => (
                  <option key={`${p.role}:${p.id}`} value={p.id}>
                    {p.name} · {t(p.role === "staff" ? "Staff" : "Teacher")}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              type="submit"
              disabled={!who || !what || (!!slProgramme && !led) || save.isPending}
            >
              {t("Appoint")}
            </Button>
            <Problem r={save.data} />
          </form>
        </Card>
      ) : null}
    </div>
  );
}
