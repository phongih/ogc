/*
 * K12-C1 (owner 30/12): the Classes page of a K-12 school, after ManageBac's "Browse All Classes"
 * and EduOS's class cards (screenshots only): programme tiles, My / All classes, search by class,
 * code, subject or teacher, this year / all years, grade and subject group, grid or list, 24 a
 * page. Each class shows its subject's colour and icon, teachers, year, grade, students, units,
 * tasks and period attendance, with quick links to its gradebook, attendance and units.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { SchoolClassRow } from "@ogc/contracts";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const PAGE = 24;
const INPUT = "rounded-full border border-border bg-surface px-3 py-1.5 text-sm";
const SHORT: Record<string, string> = {
  ib_pyp: "PYP",
  ib_myp: "MYP",
  ib_dp: "DP",
  gdpt_primary: "MOET",
  gdpt_lower: "MOET",
  gdpt_upper: "MOET",
  cambridge: "CAM",
};
const short = (p: SchoolClassRow["programme"]) =>
  SHORT[p.preset] ??
  (/\bAP\b/.test(p.name)
    ? "AP"
    : p.name
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 4)
        .toUpperCase());

/** a subject's look: icon and hue, from its group or name */
const LOOKS: [RegExp, string, string][] = [
  [/music|âm nhạc/i, "🎵", "#d6336c"],
  [/visual|art|mĩ thuật|mỹ thuật|nghệ thuật|drama|theatre|film|dance/i, "🎨", "#d6336c"],
  [/cas|creativity|service/i, "🤝", "#2f9e44"],
  [
    /tok|theory of knowledge|extended essay|\bee\b|personal project|community project|core/i,
    "🧭",
    "#5f3dc4",
  ],
  [/biolog|sinh/i, "🧬", "#0c8599"],
  [/chemi|hoá|hóa/i, "⚗️", "#1098ad"],
  [/physic|vật lí|vật lý/i, "🧲", "#1971c2"],
  [/science|khoa học|tự nhiên/i, "🔬", "#0c8599"],
  [/math|toán/i, "➗", "#3b5bdb"],
  [
    /acquisition|french|chinese|korean|japanese|spanish|german|ngoại ngữ|tiếng anh/i,
    "🗣️",
    "#e8590c",
  ],
  [/literature|language|ngữ văn|vietnamese|english|tiếng việt/i, "📖", "#c92a2a"],
  [/business|econom|kinh tế/i, "💼", "#b08900"],
  [
    /individuals|societ|history|geograph|lịch sử|địa lí|địa lý|giáo dục công dân|psycholog/i,
    "🌏",
    "#2b8a3e",
  ],
  [/design|technolog|công nghệ|tin học|computer|informatics/i, "🛠️", "#7048e8"],
  [/physical|health|pe\b|thể chất|sport/i, "⚽", "#f08c00"],
  [/homeroom|advisory|sinh hoạt|trải nghiệm/i, "🏠", "#868e96"],
];
const lookOf = (k: SchoolClassRow): [string, string] => {
  for (const [re, icon, hue] of LOOKS) if (re.test(`${k.subject} ${k.group}`)) return [icon, hue];
  return ["📘", "#495057"];
};

const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

function QuickLinks({ k }: { k: SchoolClassRow }) {
  const { t } = useI18n();
  const base = `/classes/${encodeURIComponent(k.classId)}`;
  return (
    <span className="flex gap-1.5">
      {(
        [
          ["gradebook", "📊", "Gradebook"],
          ["attendance", "✅", "Attendance"],
          ["units", "🗂️", "Units"],
        ] as const
      ).map(([tab, icon, label]) => (
        <Link
          key={tab}
          to={`${base}?tab=${tab}`}
          title={t(label)}
          aria-label={`${t(label)} · ${k.name}`}
          className="inline-flex h-8 w-8 items-center justify-center rounded-ogc border border-border bg-surface text-sm hover:bg-surface-2"
        >
          {icon}
        </Link>
      ))}
    </span>
  );
}

function ClassCard({ k }: { k: SchoolClassRow }) {
  const { t } = useI18n();
  const [icon, hue] = lookOf(k);
  const main = k.teachers[0];
  return (
    <article className="flex flex-col overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm">
      <header
        className="relative flex items-start gap-3 p-4"
        style={{ background: `linear-gradient(135deg, ${hue}1f, ${hue}0a)` }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute -right-2 -top-3 select-none text-7xl opacity-10"
        >
          {icon}
        </span>
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface text-xl shadow-sm"
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <Link
            to={`/classes/${encodeURIComponent(k.classId)}`}
            className="line-clamp-2 font-semibold hover:underline"
            style={{ color: hue }}
          >
            {k.name}
          </Link>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-full bg-brand px-2 py-0.5 font-semibold text-white">
              {short(k.programme)}
            </span>
            <span className="text-muted">{k.group || k.subject}</span>
          </p>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-center justify-between text-xs text-muted">
          <span>👥 {t("{n} students", { n: k.students })}</span>
          <span className="font-mono">{k.mbId ? `MB ${k.mbId}` : ""}</span>
        </div>
        <div className="grid grid-cols-[1.4fr_1fr_0.8fr] gap-2">
          {(
            [
              [
                "Teacher",
                main
                  ? `${main.name}${k.teachers.length > 1 ? ` +${k.teachers.length - 1}` : ""}`
                  : "—",
              ],
              ["Year", k.year],
              ["Grade", k.grade ?? "—"],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="min-w-0 rounded-ogc bg-surface-2 px-2 py-1.5">
              <p className="text-[10px] uppercase tracking-wide text-muted">{t(label)}</p>
              <p className="truncate" title={value}>
                {value}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-auto flex items-center justify-between gap-2">
          <span className="flex flex-wrap gap-x-3 text-xs text-muted">
            <span>{t("{n} units", { n: k.units })}</span>
            <span title={t("{n} summative", { n: k.summative })}>
              {t("{n} tasks", { n: k.tasks })}
            </span>
            {k.attendance !== null ? (
              <span className={k.attendance < 90 ? "font-semibold text-amber-ink" : ""}>
                {k.attendance.toFixed(1)}%
              </span>
            ) : null}
          </span>
          <QuickLinks k={k} />
        </div>
      </div>
    </article>
  );
}

function ClassRow({ k }: { k: SchoolClassRow }) {
  const { t } = useI18n();
  const [icon, hue] = lookOf(k);
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-ogc border border-border bg-surface p-3 text-sm">
      <span
        aria-hidden
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-ogc text-lg"
        style={{ background: `${hue}1f` }}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <Link
          to={`/classes/${encodeURIComponent(k.classId)}`}
          className="font-medium hover:underline"
        >
          {k.name}
        </Link>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>👥 {t("{n} students", { n: k.students })}</span>
          <span>{k.grade ?? "—"}</span>
          <span>{k.year}</span>
          {k.mbId ? <span className="font-mono">MB {k.mbId}</span> : null}
        </p>
      </div>
      <span className="flex gap-1.5 text-xs">
        <span className="rounded-full border border-border px-2.5 py-1">
          {t("Units ({n})", { n: k.units })}
        </span>
        <span className="rounded-full border border-border px-2.5 py-1">
          {t("Tasks ({n})", { n: k.tasks })}
        </span>
        {k.attendance !== null ? (
          <span
            className={`rounded-full border border-border px-2.5 py-1 ${
              k.attendance < 90 ? "text-amber-ink" : ""
            }`}
          >
            {k.attendance.toFixed(1)}%
          </span>
        ) : null}
      </span>
      <span className="flex -space-x-2" title={k.teachers.map((x) => x.name).join(", ")}>
        {k.teachers.slice(0, 2).map((x) => (
          <span
            key={x.name}
            className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-surface bg-brand-weak text-[11px] font-semibold text-brand-ink"
          >
            {initials(x.name)}
          </span>
        ))}
        {k.teachers.length > 2 ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-surface bg-surface-2 text-[11px]">
            +{k.teachers.length - 2}
          </span>
        ) : null}
      </span>
      <QuickLinks k={k} />
    </li>
  );
}

export function SchoolClasses({ onDirectory }: { onDirectory?: () => void }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [range, setRange] = useState<"current" | "all">("current");
  const [mine, setMine] = useState(false);
  const [programme, setProgramme] = useState("");
  const [grade, setGrade] = useState("");
  const [group, setGroup] = useState("");
  const [find, setFind] = useState("");
  const [grid, setGrid] = useState(true);
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["school-classes", range],
    queryFn: () => platformApi.schoolClasses(s, range),
  });
  const all = useMemo(() => q.data?.classes ?? [], [q.data]);
  const plain = (x: string) =>
    x.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
  const scoped = all.filter((k) => !mine || k.mine);
  const inProgramme = scoped.filter((k) => !programme || k.programme.id === programme);
  const list = inProgramme.filter(
    (k) =>
      (!grade || k.grade === grade) &&
      (!group || (k.group || k.subject) === group) &&
      (!find.trim() ||
        plain(
          `${k.name} ${k.subject} ${k.group} ${k.mbId ?? ""} ${k.teachers.map((x) => x.name).join(" ")}`,
        ).includes(plain(find.trim()))),
  );
  if (q.isLoading) return <Spinner label="Loading classes" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load the classes." onRetry={() => q.refetch()} />;
  const programmes = [...new Map(all.map((k) => [k.programme.id, k.programme] as const)).values()];
  const grades = [...new Set(inProgramme.map((k) => k.grade).filter(Boolean))] as string[];
  const groups = [...new Set(inProgramme.map((k) => k.group || k.subject))].sort();
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = list.slice(at * PAGE, at * PAGE + PAGE);
  const reset = () => setPage(0);
  const tile = (id: string, label: string, n: number) => (
    <button
      key={id || "all"}
      type="button"
      aria-pressed={programme === id}
      onClick={() => {
        setProgramme(id);
        setGrade("");
        setGroup("");
        reset();
      }}
      className={`min-w-28 rounded-ogc-lg border px-4 py-3 text-left shadow-sm ${
        programme === id
          ? "border-brand bg-brand-weak"
          : "border-border bg-surface hover:bg-surface-2"
      }`}
    >
      <span className="block text-xs uppercase tracking-wide text-muted">{label}</span>
      <span className="block text-2xl font-semibold">{n}</span>
    </button>
  );
  return (
    <section className="space-y-4">
      <PageHeader
        title="Classes"
        subtitle="The school's classes by programme, subject and grade. Classes come from ManageBac or are made in OGC."
      />
      <div className="flex flex-wrap gap-3">
        {tile("", t("All"), scoped.length)}
        {programmes.map((p) =>
          tile(p.id, short(p), scoped.filter((k) => k.programme.id === p.id).length),
        )}
      </div>

      <Card className="!p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex rounded-full border border-border p-0.5 text-sm">
            {(
              [
                [false, "All classes"],
                [true, "My classes"],
              ] as const
            ).map(([v, l]) => (
              <button
                key={l}
                type="button"
                aria-pressed={mine === v}
                onClick={() => {
                  setMine(v);
                  reset();
                }}
                className={`rounded-full px-3 py-1 ${mine === v ? "bg-brand font-semibold text-white" : "text-muted"}`}
              >
                {t(l)}
              </button>
            ))}
          </span>
          <input
            aria-label={t("Search a class, code, subject or teacher")}
            placeholder={t("Search a class, code, subject or teacher")}
            className={`${INPUT} min-w-48 flex-1`}
            value={find}
            onChange={(e) => {
              setFind(e.target.value);
              reset();
            }}
          />
          <select
            aria-label={t("Year")}
            className={INPUT}
            value={range}
            onChange={(e) => {
              setRange(e.target.value as "current" | "all");
              reset();
            }}
          >
            <option value="current">{t("This school year")}</option>
            <option value="all">{t("All years")}</option>
          </select>
          <select
            aria-label={t("Grade")}
            className={INPUT}
            value={grade}
            onChange={(e) => {
              setGrade(e.target.value);
              reset();
            }}
          >
            <option value="">{t("All grades")}</option>
            {grades.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Subject group")}
            className={`${INPUT} max-w-56`}
            value={group}
            onChange={(e) => {
              setGroup(e.target.value);
              reset();
            }}
          >
            <option value="">{t("All subject groups")}</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <span className="flex rounded-full border border-border p-0.5">
            {(
              [
                [true, "▦", "Grid"],
                [false, "☰", "List"],
              ] as const
            ).map(([v, icon, l]) => (
              <button
                key={l}
                type="button"
                aria-pressed={grid === v}
                aria-label={t(l)}
                title={t(l)}
                onClick={() => setGrid(v)}
                className={`rounded-full px-2.5 py-1 text-sm ${grid === v ? "bg-brand text-white" : "text-muted"}`}
              >
                {icon}
              </button>
            ))}
          </span>
          {onDirectory ? (
            <button
              type="button"
              className="text-xs text-muted underline"
              onClick={onDirectory}
              title={t("Create classes, set teachers and students by hand")}
            >
              {t("Rosters and new classes")}
            </button>
          ) : null}
        </div>
      </Card>

      {!list.length ? (
        <EmptyState title={t("No class matches.")} />
      ) : grid ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((k) => (
            <ClassCard key={k.classId} k={k} />
          ))}
        </div>
      ) : (
        <ul className="space-y-2">
          {shown.map((k) => (
            <ClassRow key={k.classId} k={k} />
          ))}
        </ul>
      )}

      {list.length > PAGE ? (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">
            {t("Showing {a}–{b} of {n}", {
              a: at * PAGE + 1,
              b: Math.min(list.length, at * PAGE + PAGE),
              n: list.length,
            })}
          </span>
          <span className="flex items-center gap-2">
            <button
              type="button"
              disabled={at === 0}
              className="rounded-full border border-border px-3 py-1 disabled:opacity-40"
              onClick={() => setPage(at - 1)}
            >
              ← {t("Prev")}
            </button>
            <span className="rounded-full bg-brand px-3 py-1 font-semibold text-white">
              {at + 1} / {pages}
            </span>
            <button
              type="button"
              disabled={at >= pages - 1}
              className="rounded-full border border-border px-3 py-1 disabled:opacity-40"
              onClick={() => setPage(at + 1)}
            >
              {t("Next")} →
            </button>
          </span>
        </div>
      ) : null}
    </section>
  );
}
