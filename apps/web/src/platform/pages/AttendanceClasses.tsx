/*
 * SP-2d (owner 30/12): the "Classes and sessions" tab of a K-12 school's Attendance — every
 * class's period attendance as ManageBac recorded it (read only), the last 30 days or the year;
 * OGC's own session marking one click away. A school that has read nothing from ManageBac keeps
 * OGC's session page.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, ErrorState, Spinner, StatTile, useNarrow } from "../../ui";
import { useT } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const fmt = (x: number | null) => (x === null ? "—" : `${x.toFixed(1)}%`);

export function AttendanceClassesView({ sessions }: { sessions: ReactNode }) {
  const t = useT();
  const s = useSignedIn();
  const narrow = useNarrow();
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
      <div>
        <h2 className="text-xl font-semibold">{t("Classes: period attendance")}</h2>
        <p className="text-sm text-muted">{t("Read only, from ManageBac's class attendance")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {(["30d", "year"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={range === k}
            onClick={() => setRange(k)}
            className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-sm ${range === k ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface text-muted hover:bg-surface-2"}`}
          >
            {t(k === "30d" ? "Last 30 days" : "School year")}
          </button>
        ))}
        <Button
          variant="ghost"
          className="shrink-0 whitespace-nowrap !py-1.5 sm:ml-auto"
          onClick={() => setOgc(true)}
        >
          {t("Sessions marked in OGC")}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile
          label={t("Attendance")}
          value={fmt(T.rate)}
          hint={t("{n} periods recorded", { n: T.recorded })}
          icon="chart"
          tone="green"
        />
        <StatTile
          label={t("Unexcused")}
          value={T.absent}
          hint={t("periods")}
          icon="clock"
          tone="red"
        />
        <StatTile
          label={t("Excused")}
          value={T.excused}
          hint={t("periods")}
          icon="check"
          tone="blue"
        />
        <StatTile label={t("Late")} value={T.late} hint={t("periods")} icon="clock" tone="orange" />
        <StatTile
          label={t("Classes")}
          value={T.classes}
          hint={t("{n} class-days read in all", { n: v.daysRead })}
          icon="book"
          tone="purple"
        />
      </div>
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("Programme")}
            className="min-w-0 flex-1 rounded-full border border-border bg-surface px-3 py-1 text-sm sm:flex-none"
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
            className="min-w-0 flex-1 rounded-full border border-border bg-surface px-3 py-1 text-sm sm:flex-none"
            value={sort}
            onChange={(e) => setSort(e.target.value as "rate" | "name")}
          >
            <option value="rate">{t("Lowest attendance first")}</option>
            <option value="name">{t("By programme and grade")}</option>
          </select>
          <input
            className="w-full rounded-full border border-border bg-surface px-3 py-1 text-sm sm:ml-auto sm:w-72"
            placeholder={t("Search a class, subject or teacher…")}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </div>
        {narrow ? (
          <ul className="mt-3 space-y-2">
            {list.map((c) => {
              const low = c.rate !== null && c.rate < 90;
              return (
                <li key={c.classId} className="rounded-ogc border border-border p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/classes/${encodeURIComponent(c.classId)}?tab=attendance`}
                        className="font-medium hover:underline"
                      >
                        {c.subject ?? c.name}
                      </Link>
                      <p className="truncate text-xs text-muted">
                        {[c.programme, c.grade].filter(Boolean).join(" · ")} · {c.name}
                      </p>
                      {c.teacher ? <p className="truncate text-xs">{c.teacher}</p> : null}
                    </div>
                    <span className={`shrink-0 font-semibold ${low ? "text-danger" : ""}`}>
                      {fmt(c.rate)}
                    </span>
                  </div>
                  <span className="relative mt-2 block h-1.5 rounded-full bg-surface-2">
                    <span
                      className={`absolute inset-y-0 left-0 rounded-full ${low ? "bg-danger" : "bg-success"}`}
                      style={{ width: `${c.rate ?? 0}%` }}
                    />
                  </span>
                  <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-muted">
                    <span>
                      {t("Unexcused")}: {c.absent}
                    </span>
                    <span>
                      {t("Excused")}: {c.excused}
                    </span>
                    <span>
                      {t("Late")}: {c.late}
                    </span>
                    <span>{c.lastDate ? c.lastDate.split("-").reverse().join("/") : "—"}</span>
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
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
        )}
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
