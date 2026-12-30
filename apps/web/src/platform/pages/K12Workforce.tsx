/*
 * WF-1 (owner 30/12): Workforce for a K-12 school, after EduOS's Workforce › Teacher Load (code and
 * screenshots): periods a week from the timetable against each teacher's standard (school standard
 * × FTE). Tiles, filters by programme, cross-programme, homeroom, band and teaching; a bar per
 * teacher with the minimum and standard marked; a panel with the decision, the reason, the action,
 * the contract, and the classes (A) and other duties (B). Suggest only: nothing is assigned here.
 * WF-2a: B in periods at the school's rates (read from OGC or entered by hand), the school's
 * exception counted in A, the rates in the load standard, and the Subject areas view.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  K12DutyLine,
  K12DutyRate,
  K12LoadBand,
  K12TeacherLoad,
  K12WorkforceView,
} from "@ogc/contracts";
import {
  Button,
  Card,
  ErrorState,
  PageHeader,
  SCROLL_ROW,
  Spinner,
  StatFilter,
  StatTile,
} from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { WorkforcePlan } from "./K12WorkforcePlan";
import { WorkforceHiring } from "./K12WorkforceHiring";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const BAND: Record<K12LoadBand, { label: string; chip: string; bar: string }> = {
  over: { label: "Overload", chip: "bg-danger-weak text-danger", bar: "#e5484d" },
  meet: { label: "Meet", chip: "bg-success-weak text-success-ink", bar: "#2f6fed" },
  under: { label: "Under", chip: "bg-amber-weak text-amber-ink", bar: "#f2a600" },
  shortage: { label: "Shortage", chip: "bg-amber-weak text-amber-ink", bar: "#e8590c" },
  none: { label: "Non-teaching", chip: "bg-surface-2 text-muted", bar: "#adb5bd" },
};
type Filter =
  | { kind: "all" }
  | { kind: "band"; band: K12LoadBand }
  | { kind: "programme"; p: string }
  | { kind: "cross" }
  | { kind: "homeroom" }
  | { kind: "teaching" };

function verdict(x: K12TeacherLoad, t: (s: string, v?: Record<string, string | number>) => string) {
  const ratio = `${x.aPeriods}p / ${x.standard}p (${x.pct ?? 0}%)`;
  switch (x.band) {
    case "over":
      return {
        title: t("Overloaded"),
        tone: "bg-danger-weak text-danger",
        decision: t("Reduce the load"),
        reason: t("{r} — above the standard", { r: ratio }),
        action: t("Move {n} periods to a teacher with room, or record a higher FTE", {
          n: Math.ceil(x.aPeriods - x.standard),
        }),
      };
    case "meet":
      return {
        title: t("Healthy"),
        tone: "bg-success-weak text-success-ink",
        decision: t("Keep the current allocation"),
        reason: t("{r} — within the range", { r: ratio }),
        action: t("The load is at the right level"),
      };
    case "under":
      return {
        title: t("Under-loaded"),
        tone: "bg-amber-weak text-amber-ink",
        decision: t("Add teaching"),
        reason: t("{r} — below the minimum of {m}p", { r: ratio, m: x.minimum }),
        action: t("Has room for about {n} periods a week", {
          n: Math.floor(x.standard - x.aPeriods),
        }),
      };
    case "shortage":
      return {
        title: t("Short of load"),
        tone: "bg-amber-weak text-amber-ink",
        decision: t("Review the contract or the timetable"),
        reason: t("{r} — below {m}p", { r: ratio, m: x.shortage }),
        action: t("Check the FTE, missing classes in the timetable, or other duties"),
      };
    default:
      return {
        title: t("Non-teaching"),
        tone: "bg-surface-2 text-muted",
        decision: t("No class period in the timetable"),
        reason: t("No class where this teacher is the class teacher has a period"),
        action: t("Check the timetable, or this is a non-teaching role"),
      };
  }
}

function LoadBar({ x, max }: { x: K12TeacherLoad; max: number }) {
  const w = (n: number) => `${Math.min(100, (n / max) * 100)}%`;
  return (
    <div className="relative mt-2 h-2 rounded-full bg-surface-2">
      <div
        className="h-full rounded-full"
        style={{ width: w(x.aPeriods), background: BAND[x.band].bar }}
      />
      {[x.minimum, x.standard].map((m) => (
        <span
          key={m}
          aria-hidden
          className="absolute -top-1 h-4 w-px"
          style={{ left: w(m), background: "#495057" }}
          title={`${m}p`}
        />
      ))}
    </div>
  );
}

export function K12WorkforcePage({ onHours }: { onHours?: () => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const q = useQuery({ queryKey: ["k12-workforce"], queryFn: () => platformApi.k12Workforce(s) });
  const [find, setFind] = useState("");
  const [filter, setFilter] = useState<Filter>({ kind: "teaching" });
  const [picked, setPicked] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [view, setView] = useState<"load" | "areas" | "plan" | "hiring">("load");
  const v = q.data;
  const programmes = useMemo(
    () => [...new Set((v?.teachers ?? []).flatMap((x) => x.programmes))].sort(),
    [v],
  );
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const st = v.settings;
  const plain = (x: string) =>
    x.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
  const pass = (x: K12TeacherLoad, f: Filter) =>
    f.kind === "all" ||
    (f.kind === "band" && x.band === f.band) ||
    (f.kind === "programme" && x.programmes.includes(f.p)) ||
    (f.kind === "cross" && x.programmes.length > 1) ||
    (f.kind === "homeroom" && !!x.homeroom) ||
    (f.kind === "teaching" && x.band !== "none");
  const list = v.teachers.filter(
    (x) => pass(x, filter) && (!find.trim() || plain(x.name).includes(plain(find.trim()))),
  );
  const sel = v.teachers.find((x) => x.teacherId === picked) ?? list[0] ?? null;
  const max = Math.max(st.standard * 1.25, ...v.teachers.map((x) => x.aPeriods));
  const same = (a: Filter, b: Filter) => JSON.stringify(a) === JSON.stringify(b);
  const chip = (f: Filter, label: string) => {
    const n = v.teachers.filter((x) => pass(x, f)).length;
    return (
      <button
        key={label}
        type="button"
        aria-pressed={same(filter, f)}
        onClick={() => setFilter(same(filter, f) ? { kind: "all" } : f)}
        className={`rounded-full border px-3 py-1 text-xs ${
          same(filter, f)
            ? "border-brand bg-brand-weak font-semibold"
            : "border-border bg-surface text-muted hover:bg-surface-2"
        }`}
      >
        {label} ({n})
      </button>
    );
  };
  return (
    <section className="space-y-4">
      <PageHeader
        title="Workforce"
        subtitle="Teacher load in periods a week, from the timetable, against each teacher's standard. Suggestions only: nothing is assigned here."
      />
      <div className={SCROLL_ROW} role="tablist">
        {(
          [
            ["load", "Teacher load"],
            ["areas", "Subject areas"],
            ...(v.canManage
              ? ([
                  ["plan", "Next year"],
                  ["hiring", "Hiring"],
                ] as const)
              : []),
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={view === k}
            onClick={() => setView(k)}
            className={`shrink-0 rounded-full border px-4 py-1.5 text-sm ${
              view === k
                ? "border-brand bg-brand text-white"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(label)}
            {k === "areas" && v.areas.sole ? (
              <span className="ml-1.5 rounded-full bg-amber-weak px-1.5 text-[11px] text-amber-ink">
                {v.areas.sole}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {view === "hiring" ? (
        <WorkforceHiring />
      ) : view === "plan" ? (
        <WorkforcePlan />
      ) : view === "areas" ? (
        <SubjectAreas v={v} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatTile
              label={t("Utilization")}
              value={v.utilizationPct === null ? "—" : `${v.utilizationPct}%`}
              hint={t("{a}p of {b}p a week", { a: v.totalPeriods, b: v.totalStandard })}
              icon="chart"
              tone="blue"
            />
            {(
              [
                ["over", "Overload", `> ${st.standard}p`, "red"],
                ["meet", "Meet", `${st.minimum}–${st.standard}p`, "green"],
                ["under", "Under", `${st.shortage}–${st.minimum}p`, "orange"],
                ["shortage", "Shortage", `< ${st.shortage}p`, "purple"],
              ] as const
            ).map(([band, label, h, tone]) => (
              <StatFilter
                key={band}
                label={t(label)}
                value={v.bands[band]}
                hint={h}
                icon="users"
                tone={tone}
                pressed={same(filter, { kind: "band", band })}
                onClick={() =>
                  setFilter(
                    same(filter, { kind: "band", band }) ? { kind: "all" } : { kind: "band", band },
                  )
                }
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            <span>
              {t("Standard {s}p a week (FTE 1.0); meet {m}–{s}p; shortage below {h}p.", {
                s: st.standard,
                m: st.minimum,
                h: st.shortage,
              })}{" "}
              {t("Other duties (B): {b}p a week in all, beside A.", { b: v.totalB })}
            </span>
            {v.unscheduled ? (
              <Link to="/school?tab=timetable" className="text-amber-ink underline">
                {t("{n} classes of this year have no period in the timetable", {
                  n: v.unscheduled,
                })}
              </Link>
            ) : null}
            <span className="flex-1" />
            {v.canManage ? (
              <button type="button" className="underline" onClick={() => setSettings(!settings)}>
                {t("Load standard")}
              </button>
            ) : null}
            {onHours ? (
              <button type="button" className="underline" onClick={onHours}>
                {t("Hours from the schedule (next 7 days)")}
              </button>
            ) : null}
          </div>
          {settings ? <Settings v={v} onDone={() => setSettings(false)} /> : null}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="space-y-3">
              <Card className="!p-3">
                <div className="flex flex-wrap gap-2">
                  <input
                    className={`${INPUT} min-w-48 flex-1 rounded-full px-3`}
                    placeholder={t("Search teachers…")}
                    aria-label={t("Search teachers…")}
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                  />
                  <button
                    type="button"
                    className="rounded-full border border-border px-3 py-1 text-xs"
                    onClick={() => {
                      setFind("");
                      setFilter({ kind: "all" });
                    }}
                  >
                    ↻ {t("Reset")}
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {programmes.map((p) => chip({ kind: "programme", p }, p))}
                  {chip({ kind: "cross" }, t("Cross-programme"))}
                  {chip({ kind: "homeroom" }, t("Homeroom"))}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {chip({ kind: "band", band: "over" }, `${t("Overload")} >${st.standard}`)}
                  {chip(
                    { kind: "band", band: "meet" },
                    `${t("Meet")} ${st.minimum}–${st.standard}`,
                  )}
                  {chip(
                    { kind: "band", band: "under" },
                    `${t("Under")} ${st.shortage}–${st.minimum}`,
                  )}
                  {chip({ kind: "band", band: "shortage" }, `${t("Shortage")} <${st.shortage}`)}
                  {chip({ kind: "teaching" }, t("Teaching"))}
                  {chip({ kind: "band", band: "none" }, t("Non-teaching"))}
                </div>
              </Card>
              <ul className="space-y-2">
                {list.map((x) => (
                  <li key={x.teacherId}>
                    <button
                      type="button"
                      aria-pressed={sel?.teacherId === x.teacherId}
                      onClick={() => setPicked(x.teacherId)}
                      className={`w-full rounded-ogc border bg-surface p-3 text-left text-sm shadow-sm ${
                        sel?.teacherId === x.teacherId
                          ? "border-brand ring-2 ring-brand-weak"
                          : "border-border"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{x.name}</span>
                        <span className="text-xs text-muted">
                          {t("{n} classes", {
                            n: x.classes.filter((k) => k.role === "teacher").length,
                          })}
                          {x.programmes.length ? ` · ${x.programmes.join(", ")}` : ""}
                          {x.fte < 1 ? ` · FTE ${x.fte}` : ""}
                        </span>
                        <span className="ml-auto text-xs font-semibold">
                          {x.aPeriods}p / {x.standard}p
                          {x.bPeriods ? (
                            <span className="ml-1 font-normal text-muted">+ B {x.bPeriods}p</span>
                          ) : null}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] ${BAND[x.band].chip}`}
                        >
                          {x.pct !== null ? `${x.pct}% · ` : ""}
                          {t(BAND[x.band].label)}
                        </span>
                      </div>
                      <LoadBar x={x} max={max} />
                    </button>
                  </li>
                ))}
                {!list.length ? (
                  <li className="text-sm text-muted">{t("No teacher here.")}</li>
                ) : null}
              </ul>
            </div>
            <div>{sel ? <Detail key={sel.teacherId} x={sel} v={v} /> : null}</div>
          </div>
        </>
      )}
    </section>
  );
}

function Detail({ x, v }: { x: K12TeacherLoad; v: K12WorkforceView }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [fte, setFte] = useState(String(x.fte));
  const [msg, setMsg] = useState<string | null>(null);
  const d = verdict(x, t);
  const teaching = x.classes.filter((k) => k.role === "teacher");
  return (
    <div className="space-y-3 lg:sticky lg:top-4">
      <Card className="!p-0 overflow-hidden">
        <div className={`flex items-center justify-between px-4 py-3 ${d.tone}`}>
          <div>
            <p className="font-semibold">{d.title}</p>
            <p className="text-xs">{x.name}</p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-semibold">{x.pct !== null ? `${x.pct}%` : "—"}</p>
            <p className="text-xs">
              A {x.aPeriods}p / {x.standard}p
            </p>
          </div>
        </div>
        <ul className="space-y-1 px-4 py-3 text-xs">
          <li>
            <b>{t("Decision")}</b> {d.decision}
          </li>
          <li>
            <b>{t("Reason")}</b> {d.reason}
          </li>
          <li>
            <b>→ {t("Action")}</b> {d.action}
          </li>
        </ul>
      </Card>
      <Card>
        <p className="text-xs text-muted">
          {t("Impact: {c} classes · {n} students", { c: teaching.length, n: x.students })}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          {(
            [
              [t("Standard"), `${x.standard}p`, t("min {m}p a week", { m: x.minimum })],
              [
                "A",
                `${x.aPeriods}p`,
                x.exception
                  ? t("{p}p teaching + {e}p exception", { p: x.periods, e: x.exception.periods })
                  : t("{n}p a year", { n: x.periodsYear }),
              ],
              [
                "B",
                `${x.bPeriods}p`,
                t("A + B = {n}p", { n: Math.round((x.aPeriods + x.bPeriods) * 10) / 10 }),
              ],
              ["FTE", x.fte.toFixed(2), t("periods / {s}", { s: v.settings.standard })],
            ] as const
          ).map(([k, val, h]) => (
            <div key={k} className="rounded-ogc bg-surface-2 p-2">
              <p className="text-[10px] uppercase tracking-wide text-muted">{k}</p>
              <p className="text-lg font-semibold">{val}</p>
              <p className="text-[11px] text-muted">{h}</p>
            </div>
          ))}
        </div>
        {v.canManage ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2">
              FTE
              <input
                className={`${INPUT} w-20`}
                type="number"
                min={0.05}
                max={1}
                step={0.05}
                value={fte}
                onChange={(e) => setFte(e.target.value)}
              />
            </label>
            <Button
              variant="ghost"
              disabled={!(Number(fte) > 0 && Number(fte) <= 1) || Number(fte) === x.fte}
              onClick={async () => {
                const r = await platformApi.k12WorkforceTeacher(s, x.teacherId, {
                  fte: Number(fte),
                });
                setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
                if (r.ok) await qc.invalidateQueries({ queryKey: ["k12-workforce"] });
              }}
            >
              {t("Save FTE")}
            </Button>
            {msg ? <span className="text-xs text-danger">{msg}</span> : null}
          </div>
        ) : null}
      </Card>
      <Card>
        <h3 className="text-xs font-semibold uppercase tracking-wide">
          A — {t("Teaching periods")}
        </h3>
        {teaching.length ? (
          <table className="mt-2 w-full text-xs">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-1">{t("Class")}</th>
                <th>{t("Programme")}</th>
                <th className="text-right">{t("p / week")}</th>
                <th className="text-right">{t("p / year")}</th>
                <th className="text-right">% {x.standard}p</th>
              </tr>
            </thead>
            <tbody>
              {teaching.map((k) => (
                <tr key={k.classId} className="border-t border-border">
                  <td className="py-1 pr-2">
                    <Link
                      to={`/classes/${encodeURIComponent(k.classId)}`}
                      className="hover:underline"
                    >
                      {k.name}
                    </Link>
                  </td>
                  <td>{k.programme}</td>
                  <td className="text-right">{k.periods || "—"}</td>
                  <td className="text-right">{k.periodsYear || "—"}</td>
                  <td className="text-right">
                    {x.standard ? Math.round((k.periods / x.standard) * 100) : 0}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-xs text-muted">{t("No class as the class teacher.")}</p>
        )}
        {teaching.reduce((a, k) => a + k.periods, 0) > x.periods + 0.05 ? (
          <p className="mt-2 text-[11px] text-muted">
            {t("Classes taught together in the same period count once in the total.")}
          </p>
        ) : null}
      </Card>
      <Exception x={x} canManage={v.canManage} />
      <Duties x={x} v={v} />
    </div>
  );
}

function Settings({ v, onDone }: { v: K12WorkforceView; onDone: () => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [standard, setStandard] = useState(String(v.settings.standard));
  const [minimum, setMinimum] = useState(String(v.settings.minimum));
  const [shortage, setShortage] = useState(String(v.settings.shortage));
  const [weeks, setWeeks] = useState(v.settings.weeks === null ? "" : String(v.settings.weeks));
  const [msg, setMsg] = useState<string | null>(null);
  const ok =
    Number(shortage) < Number(minimum) &&
    Number(minimum) <= Number(standard) &&
    Number(standard) > 0;
  return (
    <Card>
      <h3 className="font-semibold">{t("Load standard")}</h3>
      <div className="mt-2 flex flex-wrap items-end gap-3 text-sm">
        {(
          [
            ["Standard (p / week)", standard, setStandard],
            ["Minimum", minimum, setMinimum],
            ["Shortage below", shortage, setShortage],
            ["Teaching weeks (empty: from the year)", weeks, setWeeks],
          ] as const
        ).map(([label, val, set]) => (
          <label key={label} className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t(label)}</span>
            <input
              className={`${INPUT} w-28`}
              type="number"
              value={val}
              onChange={(e) => set(e.target.value)}
            />
          </label>
        ))}
        <Button
          disabled={!ok}
          onClick={async () => {
            const r = await platformApi.k12WorkforceSettings(s, {
              standard: Number(standard),
              minimum: Number(minimum),
              shortage: Number(shortage),
              weeks: weeks.trim() ? Number(weeks) : null,
            });
            setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
            if (r.ok) {
              await qc.invalidateQueries({ queryKey: ["k12-workforce"] });
              onDone();
            }
          }}
        >
          {t("Save")}
        </Button>
      </div>
      {msg ? <p className="mt-2 text-xs text-danger">{msg}</p> : null}
      <Rates v={v} />
    </Card>
  );
}

const UNIT: Record<K12DutyRate["unit"], string> = {
  each: "each",
  student: "per student",
  period: "per co-taught period",
};

/** WF-2a: the school's exception — periods counted in A, with who decided and why */
function Exception({ x, canManage }: { x: K12TeacherLoad; canManage: boolean }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [periods, setPeriods] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const e = x.exception;
  const src = e?.source ? x.dutyLines.find((l) => l.key === e.source) : null;
  const save = async (body: object) => {
    const r = await platformApi.k12WorkforceException(s, x.teacherId, body);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
    if (r.ok) {
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ["k12-workforce"] });
    }
  };
  if (!e && !canManage) return null;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide">{t("Exception in A")}</h3>
        <span className="flex-1" />
        {canManage && !open ? (
          <button
            type="button"
            className="text-xs underline"
            onClick={() => {
              setPeriods(e ? String(e.periods) : "");
              setNote(e?.note ?? "");
              setOpen(true);
            }}
          >
            {e ? t("Change") : t("Add periods to A")}
          </button>
        ) : null}
      </div>
      {e ? (
        <div className="mt-2 rounded-ogc bg-brand-weak p-2 text-xs">
          <p className="font-semibold">
            +{e.periods}p{" "}
            {src ? `· ${t("moved from B")}: ${t(src.label)}` : `· ${t("periods added")}`}
          </p>
          {e.note ? <p className="mt-0.5">{e.note}</p> : null}
          <p className="mt-0.5 text-muted">
            {e.by} · {e.at.slice(0, 10)}
          </p>
          {canManage ? (
            <button
              type="button"
              className="mt-1 underline"
              onClick={() => save({ exception: null })}
            >
              {t("Restore (take out of A)")}
            </button>
          ) : null}
        </div>
      ) : !open ? (
        <p className="mt-2 text-xs text-muted">
          {t("B is not in the band. The school decides case by case what counts in A.")}
        </p>
      ) : null}
      {open ? (
        <div className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Periods a week")}</span>
            <input
              className={`${INPUT} w-24`}
              type="number"
              min={0.5}
              max={40}
              step={0.5}
              value={periods}
              onChange={(ev) => setPeriods(ev.target.value)}
            />
          </label>
          <label className="flex min-w-48 flex-1 flex-col gap-1">
            <span className="text-xs text-muted">{t("Reason (who approved, why)")}</span>
            <input
              className={INPUT}
              value={note}
              maxLength={300}
              onChange={(ev) => setNote(ev.target.value)}
            />
          </label>
          <Button
            disabled={!(Number(periods) > 0 && Number(periods) <= 40) || note.trim().length < 3}
            onClick={() =>
              save({
                exception: {
                  periods: Number(periods),
                  source: e?.source ?? null,
                  note: note.trim(),
                },
              })
            }
          >
            {t("Save")}
          </Button>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {t("Cancel")}
          </Button>
        </div>
      ) : null}
      {msg ? <p className="mt-2 text-xs text-danger">{msg}</p> : null}
    </Card>
  );
}

/** WF-2a: B — other duties in periods a week; read from OGC, or entered by hand */
function Duties({ x, v }: { x: K12TeacherLoad; v: K12WorkforceView }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const manual = v.rates.filter((r) => !r.auto && r.active);
  const [code, setCode] = useState(manual[0]?.code ?? "");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [moving, setMoving] = useState<K12DutyLine | null>(null);
  const [why, setWhy] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const done = async (r: { ok: boolean; reason?: string }) => {
    setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason ?? "" }));
    if (r.ok) await qc.invalidateQueries({ queryKey: ["k12-workforce"] });
    return r.ok;
  };
  const watch = x.classes.filter((k) => k.role === "observer" || k.role === "student_teacher");
  const per = (l: K12DutyLine) =>
    l.unit === "each"
      ? `${l.quantity} × ${l.rate}p`
      : `${l.quantity} × ${l.rate}p (${t(UNIT[l.unit])})`;
  return (
    <Card>
      <div className="flex items-baseline gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide">B — {t("Other duties")}</h3>
        <span className="ml-auto text-sm font-semibold">{x.bPeriods}p</span>
      </div>
      {x.dutyLines.length ? (
        <ul className="mt-2 divide-y divide-border text-xs">
          {x.dutyLines.map((l) => (
            <li
              key={l.key}
              className={`flex flex-wrap items-center gap-x-2 py-1.5 ${l.inA ? "opacity-60" : ""}`}
            >
              <span aria-hidden>{l.source === "auto" ? "🔗" : "✍️"}</span>
              <span className="font-medium">{t(l.label)}</span>
              {l.detail ? (
                <span className="text-muted">
                  {l.code === "homeroom" || l.code === "co_teaching" || !/^\d+$/.test(l.detail)
                    ? l.detail
                    : t("{n} students", { n: l.detail })}
                </span>
              ) : null}
              {l.note ? <span className="text-muted">· {l.note}</span> : null}
              <span className="ml-auto whitespace-nowrap text-muted">{per(l)}</span>
              <span className="w-12 text-right font-semibold">{l.periods}p</span>
              {l.inA ? (
                <span className="w-full text-[11px] text-brand">
                  {t("Counted in A (exception)")}
                </span>
              ) : v.canManage ? (
                <span className="flex w-full gap-3 text-[11px]">
                  {!x.exception ? (
                    <button
                      type="button"
                      className="underline"
                      onClick={() => {
                        setMoving(l);
                        setWhy("");
                      }}
                    >
                      {t("Move into A")}
                    </button>
                  ) : null}
                  {l.source === "manual" ? (
                    <button
                      type="button"
                      className="text-danger underline"
                      onClick={async () =>
                        done(await platformApi.k12WorkforceDutyDelete(s, l.key.slice(5)))
                      }
                    >
                      {t("Remove")}
                    </button>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-muted">{t("None recorded.")}</p>
      )}
      {watch.length ? (
        <p className="mt-2 text-[11px] text-muted">👁 {watch.map((k) => k.name).join(", ")}</p>
      ) : null}
      {moving ? (
        <div className="mt-3 rounded-ogc border border-brand p-2 text-sm">
          <p className="text-xs">
            {t("Move {d} ({p}p) into A. The school approves it case by case.", {
              d: t(moving.label),
              p: moving.periods,
            })}
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <input
              className={`${INPUT} min-w-48 flex-1`}
              placeholder={t("Reason (who approved, why)")}
              aria-label={t("Reason (who approved, why)")}
              value={why}
              maxLength={300}
              onChange={(e) => setWhy(e.target.value)}
            />
            <Button
              disabled={why.trim().length < 3 || moving.periods <= 0}
              onClick={async () => {
                if (
                  await done(
                    await platformApi.k12WorkforceException(s, x.teacherId, {
                      exception: { periods: moving.periods, source: moving.key, note: why.trim() },
                    }),
                  )
                )
                  setMoving(null);
              }}
            >
              {t("Move into A")}
            </Button>
            <Button variant="ghost" onClick={() => setMoving(null)}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {v.canManage && manual.length ? (
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Duty")}</span>
            <select className={INPUT} value={code} onChange={(e) => setCode(e.target.value)}>
              {manual.map((r) => (
                <option key={r.code} value={r.code}>
                  {t(r.label)} ({r.periods}p)
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Quantity")}</span>
            <input
              className={`${INPUT} w-20`}
              type="number"
              min={0.5}
              step={0.5}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </label>
          <label className="flex min-w-32 flex-1 flex-col gap-1">
            <span className="text-xs text-muted">{t("Note")}</span>
            <input
              className={INPUT}
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button
            variant="ghost"
            disabled={!code || !(Number(qty) > 0)}
            onClick={async () => {
              if (
                await done(
                  await platformApi.k12WorkforceDuty(s, x.teacherId, {
                    code,
                    quantity: Number(qty),
                    ...(note.trim() ? { note: note.trim() } : {}),
                  }),
                )
              ) {
                setQty("1");
                setNote("");
              }
            }}
          >
            {t("Add duty")}
          </Button>
        </div>
      ) : null}
      {msg ? <p className="mt-2 text-xs text-danger">{msg}</p> : null}
      <p className="mt-2 text-[11px] text-muted">
        {t(
          "🔗 read from OGC (homerooms, roles, IB advisors, co-teaching) · ✍️ entered by hand. Shown beside A, not in the band.",
        )}
      </p>
    </Card>
  );
}

/** WF-2a: the school's rates for other duties (periods a week per unit) */
function Rates({ v }: { v: K12WorkforceView }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [rows, setRows] = useState<K12DutyRate[]>(v.rates);
  const [msg, setMsg] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (i: number, o: Partial<K12DutyRate>) => {
    setSaved(false);
    setRows(rows.map((r, j) => (j === i ? { ...r, ...o } : r)));
  };
  const codeOk = (c: string) => /^[a-z_]{2,30}$/.test(c);
  const ok =
    rows.every((r) => r.label.trim() && r.periods >= 0 && r.periods <= 20 && codeOk(r.code)) &&
    new Set(rows.map((r) => r.code)).size === rows.length;
  return (
    <div className="mt-4 border-t border-border pt-3">
      <h4 className="text-sm font-semibold">{t("Rates for other duties (B)")}</h4>
      <p className="text-xs text-muted">
        {t(
          "Periods a week for each duty held, each student advised or each co-taught period. EduOS's figures are the defaults.",
        )}
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[520px] text-xs">
          <thead className="text-left text-muted">
            <tr>
              <th className="py-1">{t("Duty")}</th>
              <th>{t("Unit")}</th>
              <th className="text-right">{t("Periods")}</th>
              <th className="text-center">{t("Counted")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border">
                <td className="py-1 pr-2">
                  <div className="flex items-center gap-1">
                    <span aria-hidden>{r.auto ? "🔗" : "✍️"}</span>
                    <input
                      className={`${INPUT} w-full`}
                      aria-label={t("Duty")}
                      value={r.label}
                      maxLength={80}
                      onChange={(e) => set(i, { label: e.target.value })}
                    />
                  </div>
                </td>
                <td className="pr-2">
                  <select
                    className={INPUT}
                    aria-label={t("Unit")}
                    value={r.unit}
                    disabled={r.code === "homeroom" || r.code === "co_teaching"}
                    onChange={(e) => set(i, { unit: e.target.value as K12DutyRate["unit"] })}
                  >
                    {(r.code === "co_teaching"
                      ? (["period", "each"] as const)
                      : (["each", "student"] as const)
                    ).map((u) => (
                      <option key={u} value={u}>
                        {t(UNIT[u])}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="text-right">
                  <input
                    className={`${INPUT} w-20 text-right`}
                    aria-label={t("Periods")}
                    type="number"
                    min={0}
                    max={20}
                    step={0.1}
                    value={r.periods}
                    onChange={(e) => set(i, { periods: Number(e.target.value) })}
                  />
                </td>
                <td className="text-center">
                  <input
                    type="checkbox"
                    aria-label={t("Counted")}
                    checked={r.active}
                    onChange={(e) => set(i, { active: e.target.checked })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            let n = 1;
            while (
              rows.some((r) => r.code === `custom_${"abcdefghijklmnopqrstuvwxyz"[n - 1] ?? "z"}`)
            )
              n++;
            setRows([
              ...rows,
              {
                code: `custom_${"abcdefghijklmnopqrstuvwxyz"[n - 1] ?? "z"}`,
                label: "",
                unit: "each",
                periods: 1,
                active: true,
                auto: false,
              },
            ]);
          }}
        >
          + {t("Add a duty")}
        </Button>
        <Button
          disabled={!ok}
          onClick={async () => {
            const r = await platformApi.k12WorkforceRates(s, {
              rates: rows.map(({ code, label, unit, periods, active }) => ({
                code,
                label: label.trim(),
                unit,
                periods,
                active,
              })),
            });
            setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
            setSaved(r.ok);
            if (r.ok) await qc.invalidateQueries({ queryKey: ["k12-workforce"] });
          }}
        >
          {t("Save rates")}
        </Button>
        {saved ? <span className="text-xs text-success-ink">{t("Saved")}</span> : null}
        {msg ? <span className="text-xs text-danger">{msg}</span> : null}
      </div>
    </div>
  );
}

/** WF-2a: Subject areas — periods each group needs against its teachers; single points */
function SubjectAreas({ v }: { v: K12WorkforceView }) {
  const { t } = useI18n();
  const [prog, setProg] = useState<string | null>(null);
  const [risk, setRisk] = useState(false);
  const a = v.areas;
  const progs = [...new Set(a.areas.map((x) => x.programme))];
  const list = a.areas.filter(
    (x) =>
      (!prog || x.programme === prog) &&
      (!risk || x.unstaffed > 0 || x.subjects.some((s) => s.sole)),
  );
  const demand = Math.round(a.areas.reduce((s, x) => s + x.periods, 0) * 10) / 10;
  const cap = Math.round(a.areas.reduce((s, x) => s + x.capacity, 0) * 10) / 10;
  const tone = (p: number | null) =>
    p === null ? "#adb5bd" : p > 100 ? BAND.over.bar : p >= 80 ? BAND.meet.bar : BAND.under.bar;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("Subject groups")} value={a.areas.length} icon="book" tone="blue" />
        <StatTile
          label={t("Periods needed")}
          value={`${demand}p`}
          hint={t("{c}p of the teachers' standards", { c: cap })}
          icon="clock"
          tone="green"
        />
        <StatFilter
          label={t("One teacher only")}
          value={a.sole}
          hint={t("subjects with nobody to cover")}
          icon="funnel"
          tone="orange"
          pressed={risk}
          onClick={() => setRisk(!risk)}
        />
        <StatTile
          label={t("Without a teacher")}
          value={a.unstaffed}
          hint={t("classes of this year")}
          icon="users"
          tone="red"
        />
      </div>
      {progs.length > 1 ? (
        <div className={SCROLL_ROW}>
          {[null, ...progs].map((p) => (
            <button
              key={p ?? "all"}
              type="button"
              aria-pressed={prog === p}
              onClick={() => setProg(p)}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs ${
                prog === p
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {p ?? t("All programmes")}
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.map((x) => (
          <Card key={x.key}>
            <div className="flex items-start gap-2">
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wide text-muted">{x.programme}</p>
                <p className="truncate font-semibold">{x.group}</p>
              </div>
              <span className="ml-auto text-right">
                <span className="block text-xl font-semibold">
                  {x.utilizationPct === null ? "—" : `${x.utilizationPct}%`}
                </span>
                <span className="text-[11px] text-muted">
                  {x.periods}p / {x.capacity}p
                </span>
              </span>
            </div>
            <div className="mt-2 h-2 rounded-full bg-surface-2">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.min(100, x.utilizationPct ?? 0)}%`,
                  background: tone(x.utilizationPct),
                }}
              />
            </div>
            <p className="mt-2 text-xs text-muted">
              {t("{c} classes · {n} teachers", { c: x.classes, n: x.teachers.length })}
              {x.unstaffed ? (
                <span className="ml-1 text-danger">
                  · {t("{n} without a teacher", { n: x.unstaffed })}
                </span>
              ) : null}
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {x.teachers.map((tt) => (
                <span
                  key={tt.teacherId}
                  className={`rounded-full px-2 py-0.5 text-[11px] ${BAND[tt.band].chip}`}
                  title={t(BAND[tt.band].label)}
                >
                  {tt.name} · {tt.periods}p
                </span>
              ))}
            </div>
            <ul className="mt-2 space-y-0.5 border-t border-border pt-2 text-xs">
              {x.subjects.map((sj) => (
                <li key={sj.subjectId} className="flex gap-2">
                  <span className="min-w-0 flex-1 truncate">{sj.name}</span>
                  <span className="text-muted">
                    {sj.periods}p · {t("{n} teachers", { n: sj.teachers })}
                  </span>
                  {sj.sole ? (
                    <span className="text-amber-ink" title={t("One teacher only")}>
                      ⚠
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {x.subjects.some((sj) => sj.sole) ? (
              <p className="mt-1 text-[11px] text-amber-ink">
                ⚠ {t("One teacher only: nobody to cover a leave or a departure.")}
              </p>
            ) : null}
          </Card>
        ))}
        {!list.length ? <p className="text-sm text-muted">{t("Nothing here.")}</p> : null}
      </div>
      <p className="text-xs text-muted">
        {t(
          "Capacity: each teacher's standard, in the share of their periods in the group. Suggestions only.",
        )}
      </p>
    </div>
  );
}
