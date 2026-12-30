/*
 * SP-2d (owner 30/12): the "Classes and sessions" tab of a K-12 school's Attendance — every
 * class's period attendance as ManageBac recorded it (read only), the last 30 days or the year;
 * OGC's own session marking one click away. A school that has read nothing from ManageBac keeps
 * OGC's session page.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const fmt = (x: number | null) => (x === null ? "—" : `${x.toFixed(1)}%`);

export function AttendanceClassesView({ sessions }: { sessions: ReactNode }) {
  const t = useT();
  const s = useSignedIn();
  const [range, setRange] = useState<"30d" | "year">("30d");
  const [ogc, setOgc] = useState(false);
  const [find, setFind] = useState("");
  const [programme, setProgramme] = useState("");
  const [sort, setSort] = useState<"rate" | "name">("rate");
  const q = useQuery({
    queryKey: ["attendance-classes", range],
    queryFn: () => platformApi.classesPeriodAttendance(s, range),
  });
  const list = useMemo(() => {
    const f = find.trim().toLowerCase();
    const rows = (q.data?.classes ?? []).filter(
      (c) =>
        (!programme || c.programme === programme) &&
        (!f || `${c.name} ${c.subject ?? ""} ${c.teacher ?? ""}`.toLowerCase().includes(f)),
    );
    return sort === "rate"
      ? [...rows].sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101) || a.name.localeCompare(b.name))
      : rows;
  }, [q.data, find, programme, sort]);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  if (!v.daysRead || ogc)
    return (
      <div className="space-y-3">
        {v.daysRead ? (
          <Button variant="ghost" onClick={() => setOgc(false)}>
            {t("← Period attendance from ManageBac")}
          </Button>
        ) : null}
        {sessions}
      </div>
    );
  const T = v.totals;
  const programmes = [...new Set(v.classes.map((c) => c.programme).filter(Boolean))] as string[];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold">{t("Classes: period attendance")}</h2>
        <span className="text-xs text-muted">
          {t("Read only, from ManageBac's class attendance")}
        </span>
        <span className="ml-auto flex gap-1">
          {(["30d", "year"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={range === k}
              onClick={() => setRange(k)}
              className={`rounded-full border px-3 py-1 text-sm ${range === k ? "border-brand bg-brand-weak font-semibold" : "border-border text-muted"}`}
            >
              {t(k === "30d" ? "Last 30 days" : "School year")}
            </button>
          ))}
          <Button variant="ghost" onClick={() => setOgc(true)}>
            {t("Sessions marked in OGC")}
          </Button>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          [t("Attendance"), fmt(T.rate), t("{n} periods recorded", { n: T.recorded })],
          [t("Unexcused"), String(T.absent), t("periods")],
          [t("Excused"), String(T.excused), t("periods")],
          [t("Late"), String(T.late), t("periods")],
          [t("Classes"), String(T.classes), t("{n} class-days read in all", { n: v.daysRead })],
        ].map(([k, val, h]) => (
          <Card key={k}>
            <p className="text-xs uppercase tracking-wide text-muted">{k}</p>
            <p className="mt-1 text-2xl font-semibold">{val}</p>
            <p className="text-xs text-muted">{h}</p>
          </Card>
        ))}
      </div>
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("Programme")}
            className="rounded-full border border-border bg-surface px-3 py-1 text-sm"
            value={programme}
            onChange={(e) => setProgramme(e.target.value)}
          >
            <option value="">{t("All programmes")}</option>
            {programmes.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Sort")}
            className="rounded-full border border-border bg-surface px-3 py-1 text-sm"
            value={sort}
            onChange={(e) => setSort(e.target.value as "rate" | "name")}
          >
            <option value="rate">{t("Lowest attendance first")}</option>
            <option value="name">{t("By programme and grade")}</option>
          </select>
          <input
            className="ml-auto rounded-full border border-border bg-surface px-3 py-1 text-sm"
            placeholder={t("Search a class, subject or teacher…")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 text-left">{t("Class")}</th>
                <th className="px-2 text-left">{t("Teacher")}</th>
                <th className="px-2 text-left">{t("Attendance")}</th>
                <th className="px-2 text-right">{t("Unexcused")}</th>
                <th className="px-2 text-right">{t("Excused")}</th>
                <th className="px-2 text-right">{t("Late")}</th>
                <th className="px-2 text-right">{t("Latest marks")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.classId} className="border-t border-border">
                  <td className="py-1.5">
                    <Link
                      to={`/classes/${encodeURIComponent(c.classId)}?tab=attendance`}
                      className="font-medium hover:underline"
                    >
                      {c.subject ?? c.name}
                    </Link>
                    <span className="block text-xs text-muted">
                      {[c.programme, c.grade].filter(Boolean).join(" · ")} · {c.name}
                    </span>
                  </td>
                  <td className="px-2 text-xs">{c.teacher ?? "—"}</td>
                  <td className="px-2">
                    <span className="flex items-center gap-2">
                      <span className="relative h-1.5 w-24 rounded-full bg-surface-2">
                        <span
                          className={`absolute inset-y-0 left-0 rounded-full ${c.rate !== null && c.rate < 90 ? "bg-danger" : "bg-success"}`}
                          style={{ width: `${c.rate ?? 0}%` }}
                        />
                      </span>
                      <span
                        className={
                          c.rate !== null && c.rate < 90 ? "font-semibold text-danger" : ""
                        }
                      >
                        {fmt(c.rate)}
                      </span>
                    </span>
                  </td>
                  <td className="px-2 text-right">{c.absent}</td>
                  <td className="px-2 text-right">{c.excused}</td>
                  <td className="px-2 text-right">{c.late}</td>
                  <td className="px-2 text-right text-xs text-muted">
                    {c.lastDate ? c.lastDate.split("-").reverse().join("/") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">
          {t("{n} classes · from {a} to {b}", {
            n: list.length,
            a: v.from.split("-").reverse().join("/"),
            b: v.to.split("-").reverse().join("/"),
          })}
        </p>
      </Card>
    </div>
  );
}
