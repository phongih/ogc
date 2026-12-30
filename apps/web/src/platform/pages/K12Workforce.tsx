/*
 * WF-1 (owner 30/12): Workforce for a K-12 school, after EduOS's Workforce › Teacher Load (code and
 * screenshots): periods a week from the timetable against each teacher's standard (school standard
 * × FTE). Tiles, filters by programme, cross-programme, homeroom, band and teaching; a bar per
 * teacher with the minimum and standard marked; a panel with the decision, the reason, the action,
 * the contract, and the classes (A) and other duties (B). Suggest only: nothing is assigned here.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { K12LoadBand, K12TeacherLoad, K12WorkforceView } from "@ogc/contracts";
import { Button, Card, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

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
  const ratio = `${x.periods}p / ${x.standard}p (${x.pct ?? 0}%)`;
  switch (x.band) {
    case "over":
      return {
        title: t("Overloaded"),
        tone: "bg-danger-weak text-danger",
        decision: t("Reduce the load"),
        reason: t("{r} — above the standard", { r: ratio }),
        action: t("Move {n} periods to a teacher with room, or record a higher FTE", {
          n: Math.ceil(x.periods - x.standard),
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
          n: Math.floor(x.standard - x.periods),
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
        style={{ width: w(x.periods), background: BAND[x.band].bar }}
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
  const max = Math.max(st.standard * 1.25, ...v.teachers.map((x) => x.periods));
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
  const tiles: [string, string, string, string][] = [
    [
      t("Utilization"),
      v.utilizationPct === null ? "—" : `${v.utilizationPct}%`,
      t("{a}p of {b}p a week", { a: v.totalPeriods, b: v.totalStandard }),
      "",
    ],
    [t("Overload"), String(v.bands.over), `> ${st.standard}p`, "text-danger"],
    [t("Meet"), String(v.bands.meet), `${st.minimum}–${st.standard}p`, "text-success-ink"],
    [t("Under"), String(v.bands.under), `${st.shortage}–${st.minimum}p`, "text-amber-ink"],
    [t("Shortage"), String(v.bands.shortage), `< ${st.shortage}p`, "text-amber-ink"],
  ];
  return (
    <section className="space-y-4">
      <PageHeader
        title="Workforce"
        subtitle="Teacher load in periods a week, from the timetable, against each teacher's standard. Suggestions only: nothing is assigned here."
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tiles.map(([k, val, h, c]) => (
          <Card key={k}>
            <p className="text-xs uppercase tracking-wide text-muted">{k}</p>
            <p className={`mt-1 text-3xl font-semibold ${c}`}>{val}</p>
            <p className="text-xs text-muted">{h}</p>
          </Card>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        <span>
          {t("Standard {s}p a week (FTE 1.0); meet {m}–{s}p; shortage below {h}p.", {
            s: st.standard,
            m: st.minimum,
            h: st.shortage,
          })}
        </span>
        {v.unscheduled ? (
          <Link to="/school?tab=timetable" className="text-amber-ink underline">
            {t("{n} classes of this year have no period in the timetable", { n: v.unscheduled })}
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
              {chip({ kind: "band", band: "meet" }, `${t("Meet")} ${st.minimum}–${st.standard}`)}
              {chip({ kind: "band", band: "under" }, `${t("Under")} ${st.shortage}–${st.minimum}`)}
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
                      {x.periods}p / {x.standard}p
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${BAND[x.band].chip}`}>
                      {x.pct !== null ? `${x.pct}% · ` : ""}
                      {t(BAND[x.band].label)}
                    </span>
                  </div>
                  <LoadBar x={x} max={max} />
                </button>
              </li>
            ))}
            {!list.length ? <li className="text-sm text-muted">{t("No teacher here.")}</li> : null}
          </ul>
        </div>
        <div>{sel ? <Detail x={sel} v={v} /> : null}</div>
      </div>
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
  const other = x.classes.filter((k) => k.role !== "teacher");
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
              {x.periods}p / {x.standard}p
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
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {(
            [
              [t("Standard"), `${x.standard}p`, t("min {m}p a week", { m: x.minimum })],
              [t("Periods a week"), `${x.periods}p`, t("{n}p a year", { n: x.periodsYear })],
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
      <Card>
        <h3 className="text-xs font-semibold uppercase tracking-wide">B — {t("Other duties")}</h3>
        <ul className="mt-2 space-y-1 text-xs">
          {x.homeroom ? (
            <li>
              🏠 {t("Homeroom")}: {x.homeroom}
            </li>
          ) : null}
          {x.duties.map((dd) => (
            <li key={dd}>⭐ {dd}</li>
          ))}
          {other.map((k) => (
            <li key={k.classId}>
              👥 {t("Co-teaching")}: {k.name} ({k.periods}p)
            </li>
          ))}
          {!x.homeroom && !x.duties.length && !other.length ? (
            <li className="text-muted">{t("None recorded.")}</li>
          ) : null}
        </ul>
        <p className="mt-2 text-[11px] text-muted">
          {t("Shown beside the load; not counted in the periods.")}
        </p>
      </Card>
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
    </Card>
  );
}
