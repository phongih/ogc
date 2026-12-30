/*
 * WF-2b (owner 30/12): Workforce › Next year, after EduOS's Forecast & Simulation (code only).
 * Scenarios: students by grade (retention + new students), classes of each grade × subject (OGC
 * suggests from this year; the school sets its own), teachers leaving or changing FTE, planned
 * hires; the gap of each subject group in periods and FTE. Only staff with workforce:manage.
 * Edits are kept in a draft and recalculated by the server on Save. Suggestions only.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { K12PlanArea, K12PlanView, K12ScenarioInput } from "@ogc/contracts";
import { Button, Card, ErrorState, SCROLL_ROW, Spinner, StatTile } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const NUM = `${INPUT} w-16 text-right`;
const fmt = (n: number) => (n > 0 ? `+${n}` : String(n));

export function WorkforcePlan() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["k12-scenarios"],
    queryFn: () => platformApi.k12Scenarios(s),
  });
  const [picked, setPicked] = useState<string | null>(null);
  const [naming, setNaming] = useState<null | { copyOf?: string }>(null);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const items = list.data?.scenarios ?? [];
  const id = picked && items.some((x) => x.id === picked) ? picked : (items[0]?.id ?? null);
  const create = async () => {
    const r = await platformApi.k12ScenarioCreate(s, {
      name: name.trim(),
      ...(naming?.copyOf ? { copyOf: naming.copyOf } : {}),
    });
    if (!r.ok) return setMsg(t("Could not save: {r}", { r: r.reason }));
    setMsg(null);
    setNaming(null);
    setName("");
    await qc.invalidateQueries({ queryKey: ["k12-scenarios"] });
    setPicked(r.id);
  };
  if (list.isLoading) return <Spinner label="Loading" />;
  if (list.isError) return <ErrorState message="Could not load." onRetry={() => list.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className={`${SCROLL_ROW} min-w-0 flex-1`}>
          {items.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={x.id === id}
              onClick={() => setPicked(x.id)}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs ${
                x.id === id
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {x.chosen ? "★ " : ""}
              {x.name}
              <span
                className={`ml-1.5 rounded-full px-1.5 text-[11px] ${
                  x.fte >= 0.5
                    ? "bg-danger-weak text-danger"
                    : x.fte > 0
                      ? "bg-amber-weak text-amber-ink"
                      : "bg-success-weak text-success-ink"
                }`}
              >
                {fmt(x.fte)} FTE
              </span>
            </button>
          ))}
        </div>
        {!naming ? (
          <>
            <Button variant="ghost" onClick={() => setNaming({})}>
              + {t("New scenario")}
            </Button>
            {id ? (
              <Button variant="ghost" onClick={() => setNaming({ copyOf: id })}>
                {t("Copy this scenario")}
              </Button>
            ) : null}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={`${INPUT} w-56`}
              placeholder={t("Scenario name")}
              aria-label={t("Scenario name")}
              value={name}
              maxLength={80}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
            <Button disabled={!name.trim()} onClick={create}>
              {naming.copyOf ? t("Copy") : t("Create")}
            </Button>
            <Button variant="ghost" onClick={() => setNaming(null)}>
              {t("Cancel")}
            </Button>
          </div>
        )}
      </div>
      {msg ? <p className="text-xs text-danger">{msg}</p> : null}
      {id ? (
        <Scenario key={id} id={id} />
      ) : (
        <Card>
          <p className="font-semibold">{t("Plan next year")}</p>
          <p className="mt-1 text-sm text-muted">
            {t(
              "A scenario starts from this year: students move up a grade, classes follow the number of students, every teacher stays. Change what you expect, and OGC shows the periods each subject group needs against the teachers you will have.",
            )}
          </p>
          <Button className="mt-3" onClick={() => setNaming({})}>
            + {t("New scenario")}
          </Button>
        </Card>
      )}
    </div>
  );
}

const draftOf = (v: K12PlanView): K12ScenarioInput => ({
  name: v.scenario.name,
  note: v.scenario.note,
  retention: v.scenario.retention,
  intake: { ...v.scenario.intake },
  lines: v.scenario.lines.map((l) => ({ ...l })),
  staff: v.scenario.staff.map((x) => ({ ...x })),
  hires: v.scenario.hires.map((x) => ({ ...x })),
  chosen: v.scenario.chosen,
});

function Scenario({ id }: { id: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["k12-scenario", id],
    queryFn: () => platformApi.k12Scenario(s, id),
  });
  const [d, setD] = useState<K12ScenarioInput | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [onlyShort, setOnlyShort] = useState(false);
  const v = q.data;
  useEffect(() => {
    if (v && !dirty) setD(draftOf(v));
  }, [v, dirty]);
  const edit = (f: (x: K12ScenarioInput) => K12ScenarioInput) => {
    setDirty(true);
    setD((x) => (x ? f(x) : x));
  };
  const plain = (x: string) =>
    x.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
  const progs = useMemo(() => [...new Set((v?.grades ?? []).map((g) => g.programme))], [v]);
  if (q.isLoading || !d) return <Spinner label="Loading" />;
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const save = async () => {
    setBusy(true);
    const r = await platformApi.k12ScenarioSave(s, id, d);
    setBusy(false);
    if (!r.ok) return setMsg(t("Could not save: {r}", { r: r.reason }));
    setMsg(null);
    setDirty(false);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["k12-scenario", id] }),
      qc.invalidateQueries({ queryKey: ["k12-scenarios"] }),
    ]);
  };
  const remove = async () => {
    if (!window.confirm(t("Delete this scenario?"))) return;
    const r = await platformApi.k12ScenarioDelete(s, id);
    if (!r.ok) return setMsg(t("Could not save: {r}", { r: r.reason }));
    await qc.invalidateQueries({ queryKey: ["k12-scenarios"] });
  };
  const T = v.totals;
  const staffOf = (tid: string) => d.staff.find((x) => x.teacherId === tid);
  const setStaff = (tid: string, o: { leaving?: boolean; fte?: number | null }) =>
    edit((x) => {
      const cur = x.staff.find((y) => y.teacherId === tid) ?? {
        teacherId: tid,
        leaving: false,
        fte: null,
      };
      const next = { ...cur, ...o };
      return { ...x, staff: [...x.staff.filter((y) => y.teacherId !== tid), next] };
    });
  const areas = v.areas.filter((a) => !onlyShort || a.fte >= 0.5);
  const teachers = v.teachers.filter(
    (x) => x.periods > 0 && (!find.trim() || plain(x.name).includes(plain(find.trim()))),
  );
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex min-w-48 flex-1 flex-col gap-1">
            <span className="text-xs text-muted">{t("Scenario name")}</span>
            <input
              className={INPUT}
              value={d.name}
              maxLength={80}
              onChange={(e) => edit((x) => ({ ...x, name: e.target.value }))}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Students who go on (%)")}</span>
            <input
              className={`${INPUT} w-24`}
              type="number"
              min={0}
              max={100}
              value={d.retention}
              onChange={(e) => edit((x) => ({ ...x, retention: Number(e.target.value) }))}
            />
          </label>
          <label className="flex items-center gap-2 pb-1">
            <input
              type="checkbox"
              checked={d.chosen}
              onChange={(e) => edit((x) => ({ ...x, chosen: e.target.checked }))}
            />
            {t("The chosen plan")}
          </label>
          <button type="button" className="pb-1 text-xs text-danger underline" onClick={remove}>
            {t("Delete")}
          </button>
        </div>
        <textarea
          className={`${INPUT} mt-2 w-full`}
          rows={2}
          maxLength={1000}
          placeholder={t("Note (assumptions, decisions)")}
          aria-label={t("Note (assumptions, decisions)")}
          value={d.note ?? ""}
          onChange={(e) => edit((x) => ({ ...x, note: e.target.value || null }))}
        />
        <p className="mt-1 text-[11px] text-muted">
          {t("Last saved by {n} · {d}", {
            n: v.scenario.updatedBy,
            d: v.scenario.updatedAt.slice(0, 10),
          })}
        </p>
      </Card>
      {dirty || msg ? (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-ogc border border-brand bg-surface p-2 shadow">
          <span className="flex-1 text-sm">
            {msg ?? t("Unsaved changes: the numbers below are from the last save.")}
          </span>
          <Button disabled={busy || !d.name.trim()} onClick={save}>
            {t("Save and recalculate")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setDirty(false);
              setMsg(null);
              setD(draftOf(v));
            }}
          >
            {t("Discard")}
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={t("Students next year")}
          value={T.students}
          hint={t("{n} this year", { n: T.studentsNow })}
          icon="users"
          tone="blue"
        />
        <StatTile
          label={t("Periods needed")}
          value={`${T.demand}p`}
          hint={t("{n}p this year", { n: T.demandNow })}
          icon="clock"
          tone="purple"
        />
        <StatTile
          label={t("Teachers next year")}
          value={`${Math.round((T.supply + T.hired) * 10) / 10}p`}
          hint={t("{l} leaving · {h} FTE hired", { l: T.leaving, h: T.hireFte })}
          icon="users"
          tone="green"
        />
        <StatTile
          label={T.fte > 0 ? t("Teachers short") : t("Teachers spare")}
          value={`${Math.abs(T.fte)} FTE`}
          hint={`${t("{n} groups short of half a teacher or more", { n: T.short })} · ${t(
            "this year: {n}",
            {
              n:
                T.fteNow > 0
                  ? t("short {n} FTE", { n: T.fteNow })
                  : t("spare {n} FTE", { n: -T.fteNow }),
            },
          )}`}
          icon="chart"
          tone={T.fte >= 0.5 ? "red" : "green"}
        />
      </div>

      <Card>
        <h3 className="font-semibold">{t("Students by grade")}</h3>
        <p className="text-xs text-muted">
          {t(
            "Next year = this year's grade below × the share who go on, plus new students. A programme's first grade continues from the one before it (PYP → MYP → DP); a first grade with no grade before it takes new students only (empty: as many as this year). ≈: kept from this year where the grade below has no enrolment.",
          )}
        </p>
        <div className="mt-2 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {progs.map((p) => (
            <div key={p} className="rounded-ogc border border-border">
              <p className="border-b border-border px-3 py-1.5 text-xs font-semibold">{p}</p>
              <table className="w-full text-xs">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="px-3 py-1">{t("Grade")}</th>
                    <th className="text-right">{t("Now")}</th>
                    <th className="text-right">{t("New")}</th>
                    <th className="px-3 text-right">{t("Next year")}</th>
                  </tr>
                </thead>
                <tbody>
                  {v.grades
                    .filter((g) => g.programme === p)
                    .map((g) => (
                      <tr key={g.gradeId} className="border-t border-border">
                        <td className="px-3 py-1">{g.label}</td>
                        <td className="text-right">{g.now}</td>
                        <td className="text-right">
                          <input
                            className={`${INPUT} my-0.5 w-14 text-right`}
                            type="number"
                            min={0}
                            aria-label={t("New students in {g}", { g: g.label })}
                            value={d.intake[g.gradeId] ?? ""}
                            placeholder={String(g.intake)}
                            title={
                              g.entry
                                ? t(
                                    "First grade: all its students are new. Empty: as many as this year.",
                                  )
                                : undefined
                            }
                            onChange={(e) =>
                              edit((x) => ({
                                ...x,
                                intake: {
                                  ...Object.fromEntries(
                                    Object.entries(x.intake).filter(([k]) => k !== g.gradeId),
                                  ),
                                  ...(e.target.value === ""
                                    ? {}
                                    : { [g.gradeId]: Math.max(0, Number(e.target.value) || 0) }),
                                },
                              }))
                            }
                          />
                        </td>
                        <td
                          className="px-3 text-right font-semibold"
                          title={
                            g.estimated
                              ? t("Estimated: kept from this year (no enrolment to carry over)")
                              : undefined
                          }
                        >
                          {g.estimated ? "≈ " : ""}
                          {g.next}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t("Subject groups next year")}</h3>
          <span className="flex-1" />
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={onlyShort}
              onChange={(e) => setOnlyShort(e.target.checked)}
            />
            {t("Only groups short of teachers")}
          </label>
        </div>
        <ul className="mt-2 divide-y divide-border">
          {areas.map((a) => (
            <AreaRow
              key={a.key}
              a={a}
              d={d}
              open={open === a.key}
              onToggle={() => setOpen(open === a.key ? null : a.key)}
              edit={edit}
            />
          ))}
          {!areas.length ? <li className="py-2 text-sm text-muted">{t("Nothing here.")}</li> : null}
        </ul>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t("Teachers next year")}</h3>
          <span className="flex-1" />
          <input
            className={`${INPUT} w-56 rounded-full px-3`}
            placeholder={t("Search teachers…")}
            aria-label={t("Search teachers…")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </div>
        <p className="text-xs text-muted">
          {t(
            "Mark who leaves, or another FTE next year. Only staff who manage the workforce see this.",
          )}
        </p>
        <ul className="mt-2 max-h-[28rem] divide-y divide-border overflow-y-auto text-sm">
          {teachers.map((x) => {
            const own = staffOf(x.teacherId);
            const leaving = own?.leaving ?? false;
            return (
              <li key={x.teacherId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <span className={`min-w-40 flex-1 ${leaving ? "text-muted line-through" : ""}`}>
                  {x.name}
                  <span className="ml-2 text-xs text-muted">
                    {x.periods}p · {x.areas.slice(0, 2).join(", ")}
                    {x.areas.length > 2 ? ` +${x.areas.length - 2}` : ""}
                  </span>
                </span>
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={leaving}
                    onChange={(e) => setStaff(x.teacherId, { leaving: e.target.checked })}
                  />
                  {t("Leaving")}
                </label>
                <label className="flex items-center gap-1 text-xs">
                  FTE
                  <input
                    className={NUM}
                    type="number"
                    min={0.05}
                    max={1}
                    step={0.05}
                    disabled={leaving}
                    placeholder={String(x.fte)}
                    aria-label={t("FTE next year of {n}", { n: x.name })}
                    value={own?.fte ?? ""}
                    onChange={(e) =>
                      setStaff(x.teacherId, {
                        fte:
                          e.target.value === ""
                            ? null
                            : Math.min(1, Math.max(0.05, Number(e.target.value))),
                      })
                    }
                  />
                </label>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="text-xs text-muted">
        {t("Suggestions only: nothing is assigned, published or sent from this plan.")}
      </p>
    </div>
  );
}

function AreaRow({
  a,
  d,
  open,
  onToggle,
  edit,
}: {
  a: K12PlanArea;
  d: K12ScenarioInput;
  open: boolean;
  onToggle: () => void;
  edit: (f: (x: K12ScenarioInput) => K12ScenarioInput) => void;
}) {
  const { t } = useI18n();
  const [label, setLabel] = useState("");
  const [fte, setFte] = useState("1");
  const have = a.supply + a.hired;
  const max = Math.max(a.demand, have, 1);
  const short = a.fte >= 0.5;
  const lineOf = (gid: string | null, sid: string) =>
    d.lines.find((l) => l.gradeId === gid && l.subjectId === sid);
  const setLine = (gid: string | null, sid: string, classes: number, periods: number) =>
    edit((x) => ({
      ...x,
      lines: [
        ...x.lines.filter((l) => !(l.gradeId === gid && l.subjectId === sid)),
        { gradeId: gid, subjectId: sid, classes, periods },
      ],
    }));
  const hires = d.hires.filter((h) => h.area === a.key);
  return (
    <li className="py-2">
      <button type="button" className="w-full text-left" aria-expanded={open} onClick={onToggle}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-[11px] uppercase tracking-wide text-muted">{a.programme}</span>
          <span className="font-medium">{a.group}</span>
          <span className="ml-auto text-xs text-muted">
            {t("{d}p needed · {h}p teachers", { d: a.demand, h: Math.round(have * 10) / 10 })}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] ${
              short
                ? "bg-danger-weak text-danger"
                : a.fte > 0
                  ? "bg-amber-weak text-amber-ink"
                  : "bg-success-weak text-success-ink"
            }`}
          >
            {a.fte > 0
              ? t("short {n} FTE", { n: a.fte })
              : a.fte < 0
                ? t("spare {n} FTE", { n: -a.fte })
                : t("balanced")}
          </span>
          <span aria-hidden className="text-muted">
            {open ? "▾" : "▸"}
          </span>
        </div>
        <div className="relative mt-1.5 h-2 rounded-full bg-surface-2">
          <div
            className="absolute h-full rounded-full"
            style={{ width: `${(have / max) * 100}%`, background: "#2f6fed" }}
          />
          <span
            aria-hidden
            className="absolute -top-1 h-4 w-0.5"
            style={{ left: `${Math.min(99.5, (a.demand / max) * 100)}%`, background: "#212529" }}
            title={t("{d}p needed", { d: a.demand })}
          />
        </div>
      </button>
      {open ? (
        <div className="mt-3 space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-xs">
              <thead className="text-left text-muted">
                <tr>
                  <th className="py-1">{t("Grade")}</th>
                  <th>{t("Subject")}</th>
                  <th className="text-right">{t("Classes now")}</th>
                  <th className="text-right">{t("Classes next year")}</th>
                  <th className="text-right">{t("p / class")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {a.lines.map((l) => {
                  const own = lineOf(l.gradeId, l.subjectId);
                  const classes = own?.classes ?? l.classes;
                  const periods = own?.periods ?? l.periods;
                  return (
                    <tr key={`${l.gradeId}|${l.subjectId}`} className="border-t border-border">
                      <td className="py-1 pr-2">{l.grade}</td>
                      <td className="pr-2">{l.subject}</td>
                      <td className="text-right">{l.classesNow}</td>
                      <td className="text-right">
                        <input
                          className={NUM}
                          type="number"
                          min={0}
                          max={60}
                          aria-label={t("Classes next year of {s} {g}", {
                            s: l.subject,
                            g: l.grade,
                          })}
                          value={classes}
                          onChange={(e) =>
                            setLine(
                              l.gradeId,
                              l.subjectId,
                              Math.max(0, Math.round(Number(e.target.value) || 0)),
                              periods,
                            )
                          }
                        />
                      </td>
                      <td className="text-right">
                        <input
                          className={NUM}
                          type="number"
                          min={0}
                          max={40}
                          step={0.5}
                          aria-label={t("Periods a class of {s} {g}", { s: l.subject, g: l.grade })}
                          value={periods}
                          onChange={(e) =>
                            setLine(
                              l.gradeId,
                              l.subjectId,
                              classes,
                              Math.max(0, Number(e.target.value) || 0),
                            )
                          }
                        />
                      </td>
                      <td className="pl-2 text-[11px] text-muted">
                        {own ? (
                          <button
                            type="button"
                            className="underline"
                            onClick={() =>
                              edit((x) => ({
                                ...x,
                                lines: x.lines.filter(
                                  (y) => !(y.gradeId === l.gradeId && y.subjectId === l.subjectId),
                                ),
                              }))
                            }
                          >
                            ↺ {t("back to OGC's {n}", { n: l.suggested })}
                          </button>
                        ) : (
                          t("suggested")
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-1">
            {a.teachers.map((x) => (
              <span
                key={x.teacherId}
                className={`rounded-full bg-surface-2 px-2 py-0.5 text-[11px] ${x.leaving ? "text-muted line-through" : ""}`}
              >
                {x.name} · {x.periods}p
              </span>
            ))}
          </div>
          <div className="rounded-ogc bg-surface-2 p-2">
            <p className="text-xs font-semibold">{t("Planned hires")}</p>
            <ul className="mt-1 space-y-1 text-xs">
              {hires.map((h) => (
                <li key={h.id} className="flex items-center gap-2">
                  <span className="flex-1">
                    {h.label || t("New teacher")} · FTE {h.fte}
                  </span>
                  <button
                    type="button"
                    className="text-danger underline"
                    onClick={() =>
                      edit((x) => ({ ...x, hires: x.hires.filter((y) => y.id !== h.id) }))
                    }
                  >
                    {t("Remove")}
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                className={`${INPUT} min-w-40 flex-1`}
                placeholder={t("Position (e.g. Chemistry teacher)")}
                aria-label={t("Position (e.g. Chemistry teacher)")}
                value={label}
                maxLength={80}
                onChange={(e) => setLabel(e.target.value)}
              />
              <input
                className={NUM}
                type="number"
                min={0.05}
                max={1}
                step={0.05}
                aria-label="FTE"
                value={fte}
                onChange={(e) => setFte(e.target.value)}
              />
              <Button
                variant="ghost"
                disabled={!(Number(fte) > 0 && Number(fte) <= 1)}
                onClick={() => {
                  edit((x) => ({
                    ...x,
                    hires: [
                      ...x.hires,
                      {
                        id: `h${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
                        area: a.key,
                        label: label.trim(),
                        fte: Number(fte),
                      },
                    ],
                  }));
                  setLabel("");
                }}
              >
                + {t("Add a hire")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </li>
  );
}
