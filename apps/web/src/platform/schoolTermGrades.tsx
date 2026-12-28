/*
 * K12-3c (owner 28/12): the coordinator's view of a term — which classes have set and finalised
 * their term grades — and the year's MYP boundaries (the four criteria's total → 1–7).
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { GradeBoundary, SchoolOverview } from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { ApiError, platformApi } from "./client";
import { useSignedIn } from "./App";
import { INPUT, Problem, useSchoolWrite } from "./schoolKit";

export function TermGradesTab({ o }: { o: SchoolOverview }) {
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
  const [term, setTerm] = useState("");
  const q = useQuery({
    queryKey: ["school", "term-grades", yearId, term],
    queryFn: () => platformApi.schoolTermGrades(s, yearId, term),
    enabled: !!yearId,
    retry: false,
  });
  if (!years.length) return <p className="text-sm text-muted">{t("No school year yet.")}</p>;
  const v = q.data;
  const done = v ? v.classes.filter((c) => c.learners && c.final >= c.learners).length : 0;
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 className="font-semibold">{t("Term grades")}</h2>
            <p className="text-sm text-muted">
              {t(
                "Which classes have set and finalised their term grades. Teachers set them in their class's Gradebook → Term grades.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              className={INPUT}
              aria-label={t("School year")}
              value={yearId}
              onChange={(e) => {
                setYearId(e.target.value);
                setTerm("");
              }}
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </select>
            {v?.terms.length ? (
              <select
                className={INPUT}
                aria-label={t("Term")}
                value={v.term ?? ""}
                onChange={(e) => setTerm(e.target.value)}
              >
                {v.terms.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        </div>
        {v ? (
          <p className="mt-2 text-xs text-muted">
            {t("{d} of {n} classes finalised", { d: done, n: v.classes.length })}
          </p>
        ) : null}
      </Card>
      {q.isLoading ? (
        <Spinner label="Loading" />
      ) : q.error instanceof ApiError && q.error.status === 403 ? (
        <EmptyState title="The programme's coordinator, the academic manager and QA see this." />
      ) : q.isError || !v ? (
        <ErrorState message="Could not load." onRetry={() => q.refetch()} />
      ) : (
        <>
          {v.boundaries ? (
            <Boundaries yearId={v.yearId} b={v.boundaries} edit={v.canSetBoundaries} />
          ) : null}
          {!v.classes.length ? (
            <EmptyState title="No subject class in this year yet." />
          ) : (
            <Card>
              <ul>
                {v.classes.map((c) => (
                  <li
                    key={c.classId}
                    className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-sm first:border-t-0"
                  >
                    <Link
                      className="min-w-64 font-medium text-brand underline"
                      to={`/classes/${c.classId}?tab=gradebook`}
                    >
                      {c.name}
                    </Link>
                    <span className="text-xs text-muted">
                      {c.subject}
                      {c.teachers.length ? ` · ${c.teachers.join(", ")}` : ""}
                    </span>
                    <span
                      className={`ml-auto rounded-full px-2 py-0.5 text-xs ${
                        c.learners && c.final >= c.learners
                          ? "bg-success-weak text-success-ink"
                          : c.final || c.draft
                            ? "bg-amber-weak text-amber-ink"
                            : "bg-surface-2 text-muted"
                      }`}
                    >
                      {t("{f} final · {d} draft · {n} learners", {
                        f: c.final,
                        d: c.draft,
                        n: c.learners,
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Boundaries({ yearId, b, edit }: { yearId: string; b: GradeBoundary[]; edit: boolean }) {
  const t = useT();
  const save = useSchoolWrite();
  const [rows, setRows] = useState(() => [...b].sort((x, y) => Number(x.grade) - Number(y.grade)));
  return (
    <Card>
      <h3 className="font-semibold">{t("MYP grade boundaries")}</h3>
      <p className="text-xs text-muted">
        {t(
          "The four criteria's total (0–32) gives the 1–7 grade: the lowest total for each grade.",
        )}
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {rows.map((r, i) => (
          <label key={r.grade} className="flex items-center gap-1 text-sm">
            <span className="font-semibold">{r.grade}</span>≥
            <input
              className={`${INPUT} w-16`}
              type="number"
              min={0}
              max={32}
              disabled={!edit}
              aria-label={t("Lowest total for {g}", { g: r.grade })}
              value={r.min}
              onChange={(e) =>
                setRows(rows.map((x, j) => (j === i ? { ...x, min: Number(e.target.value) } : x)))
              }
            />
          </label>
        ))}
        {edit ? (
          <Button
            disabled={save.isPending}
            onClick={() => save.mutate({ path: "/boundaries", body: { yearId, bands: rows } })}
          >
            {t("Save the boundaries")}
          </Button>
        ) : null}
        {save.data?.ok ? <span className="text-xs text-success">{t("Saved")}</span> : null}
        <Problem r={save.data} />
      </div>
    </Card>
  );
}
