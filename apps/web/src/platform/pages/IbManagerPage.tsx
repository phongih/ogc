/*
 * IB-1 (owner 30/12): IB Manager — advisors by programme, after ManageBac's "Assigning students to
 * advisors" (help centre): programme tabs, the year group's members with one column per advisor
 * role and a dropdown per student, "the same for everyone shown", coverage per role, each
 * advisor's students, CSV import with a preview. ManageBac's rows are marked; what is set here is
 * never overwritten by ManageBac.
 */
import { Fragment, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ADVISOR_LABEL,
  ADVISOR_SHORT,
  CORE_NAME,
  PROJECT_KINDS,
  PROJECT_NAME,
  PROJECT_PRESET,
  type ProjectKind,
  type CoreKind,
  type AdvisorRole,
  type IbManagerStudent,
  type IbManagerView,
} from "@ogc/contracts";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SCROLL_ROW,
  Spinner,
  StatTile,
  type StatTone,
  useNarrow,
} from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";
import { CoreRosterView } from "./ibCore";
import { ProjectRosterView } from "./ibProjects";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const plain = (x: string) =>
  x.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().trim();
const ROLE_ALIASES: [RegExp, AdvisorRole][] = [
  [/^(homeroom|hr|gvcn|chu nhiem)/, "homeroom"],
  [/^cas/, "cas"],
  [/^(ee|extended)/, "ee"],
  [/^(tok|theory)/, "tok"],
  [/^(ce|community engagement|service|sa\b)/, "ce"],
  [/^(pp|personal)/, "pp"],
  [/^(cp|community project)/, "cp"],
  [/^(exhibition|ex\b)/, "exhibition"],
];
const roleOf = (x: string): AdvisorRole | null => {
  const p = plain(x);
  return ROLE_ALIASES.find(([re]) => re.test(p))?.[1] ?? null;
};

const ROLE_TONE: Record<AdvisorRole, StatTone> = {
  homeroom: "blue",
  cas: "green",
  ce: "green",
  ee: "purple",
  tok: "orange",
  pp: "purple",
  cp: "pink",
  exhibition: "orange",
  advisor: "blue",
};

export function IbManagerPage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const [programme, setProgramme] = useState<string | undefined>(undefined);
  const [tab, setTab] = useState<"members" | "advisors" | "import" | "core" | ProjectKind>(
    "members",
  );
  const q = useQuery({
    queryKey: ["ib-manager", programme ?? ""],
    queryFn: () => platformApi.ibManager(s, programme),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return <EmptyState title={t("IB Manager is for staff and the IB programmes' coordinators.")} />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const preset = v.programmes.find((p) => p.id === v.programmeId)?.preset;
  const core: CoreKind | null = preset === "ib_myp" ? "ce" : preset === "ib_dp" ? "cas" : null;
  const projects = PROJECT_KINDS.filter((k) => PROJECT_PRESET[k] === preset);
  return (
    <section className="space-y-4">
      <PageHeader
        title="IB Manager"
        subtitle="Advisors of the IB programmes: homeroom, CAS, EE and TOK in the DP; Community Engagement, Community and Personal Projects in the MYP; the Exhibition in the PYP."
      />
      {!v.programmes.length ? (
        <EmptyState title={t("No IB programme with a current school year.")} />
      ) : (
        <>
          <div className={SCROLL_ROW}>
            {v.programmes.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={v.programmeId === p.id}
                onClick={() => {
                  setProgramme(p.id);
                  if (tab !== "members" && tab !== "advisors" && tab !== "import")
                    setTab("members");
                }}
                className={`shrink-0 rounded-ogc-lg border px-3 py-2 text-left text-sm shadow-sm sm:px-4 ${
                  v.programmeId === p.id
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border bg-surface hover:bg-surface-2"
                }`}
              >
                <span className="block">{p.name}</span>
                <span className="block text-xs text-muted">{p.year}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
            {v.coverage.map((c) => (
              <StatTile
                key={c.role}
                label={t(ADVISOR_SHORT[c.role])}
                value={`${c.assigned} / ${c.students}`}
                hint={
                  c.assigned < c.students
                    ? t("{n} without one", { n: c.students - c.assigned })
                    : t("everyone has one")
                }
                icon={c.assigned < c.students ? "users" : "check"}
                tone={ROLE_TONE[c.role]}
              />
            ))}
          </div>
          <div role="tablist" className={SCROLL_ROW}>
            {(
              [
                ["members", "Members"],
                ...(core ? ([["core", CORE_NAME[core]]] as const) : []),
                ...projects.map((k) => [k, PROJECT_NAME[k]] as const),
                ["advisors", "Advisors"],
                ...(v.canEdit ? ([["import", "Import CSV"]] as const) : []),
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                role="tab"
                type="button"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-sm ${
                  tab === k
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border bg-surface text-muted hover:bg-surface-2"
                }`}
              >
                {t(l)}
              </button>
            ))}
          </div>
          {tab === "core" && core ? (
            <CoreRosterView key={core} kind={core} />
          ) : projects.includes(tab as ProjectKind) ? (
            <ProjectRosterView key={tab} kind={tab as ProjectKind} />
          ) : tab === "members" ? (
            <Members v={v} />
          ) : tab === "advisors" ? (
            <Advisors v={v} />
          ) : (
            <ImportCsv v={v} />
          )}
        </>
      )}
    </section>
  );
}

function useAssign(v: IbManagerView) {
  const s = useSignedIn();
  const qc = useQueryClient();
  const { t } = useI18n();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const assign = async (role: AdvisorRole, teacherId: string | null, learnerIds: string[]) => {
    setBusy(true);
    try {
      let changed = 0;
      let skipped = 0;
      for (let i = 0; i < learnerIds.length; i += 500) {
        const r = await platformApi.ibAssign(s, {
          yearId: v.yearId,
          role,
          teacherId,
          learnerIds: learnerIds.slice(i, i + 500),
        });
        if (!r.ok) {
          setMsg(t("Could not save: {r}", { r: t(r.reason) }));
          return;
        }
        changed += r.changed;
        skipped += r.skipped.length;
      }
      setMsg(
        skipped
          ? t("{n} saved · {k} left out (the role is not for their grade)", {
              n: changed,
              k: skipped,
            })
          : null,
      );
      await qc.invalidateQueries({ queryKey: ["ib-manager"] });
    } finally {
      setBusy(false);
    }
  };
  return { assign, msg, busy };
}

function Members({ v }: { v: IbManagerView }) {
  const { t } = useI18n();
  const narrow = useNarrow();
  const [grade, setGrade] = useState("");
  const [find, setFind] = useState("");
  const [missing, setMissing] = useState<AdvisorRole | "">("");
  const [bulk, setBulk] = useState<Partial<Record<AdvisorRole, string>>>({});
  const { assign, msg, busy } = useAssign(v);
  const list = v.students.filter(
    (x) =>
      (!grade || x.gradeId === grade) &&
      (!find.trim() || plain(`${x.name} ${x.studentNo ?? ""}`).includes(plain(find))) &&
      (!missing || (x.roles.includes(missing) && !x.advisors[missing])),
  );
  const cell = (x: IbManagerStudent, role: AdvisorRole, wide = false) => {
    if (!x.roles.includes(role)) return <span className="text-xs text-muted">—</span>;
    const a = x.advisors[role];
    return (
      <span className="flex min-w-0 items-center gap-1">
        <select
          className={`${INPUT} ${wide ? "w-full min-w-0" : "min-w-36"} ${a ? "" : "border-amber text-amber-ink"}`}
          aria-label={`${t(ADVISOR_SHORT[role])} · ${x.name}`}
          disabled={!v.canEdit || busy}
          value={a?.teacherId ?? ""}
          onChange={(e) => void assign(role, e.target.value || null, [x.learnerId])}
        >
          <option value="">{t("— none")}</option>
          {v.teachers.map((tt) => (
            <option key={tt.id} value={tt.id}>
              {tt.name}
            </option>
          ))}
        </select>
        {a?.source === "managebac" ? (
          <span
            className="rounded bg-surface-2 px-1 text-[10px] text-muted"
            title={t("From ManageBac")}
          >
            MB
          </span>
        ) : null}
      </span>
    );
  };
  const applyAll = (r: AdvisorRole, teacherId: string | undefined) => {
    if (!teacherId) return;
    const ids = list.filter((x) => x.roles.includes(r)).map((x) => x.learnerId);
    if (
      ids.length &&
      window.confirm(t("Give {n} students this {r}?", { n: ids.length, r: t(ADVISOR_SHORT[r]) }))
    )
      void assign(r, teacherId, ids);
  };
  return (
    <Card className="!p-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={`${INPUT} w-full rounded-full px-3 sm:w-auto sm:min-w-48 sm:flex-1`}
          placeholder={t("Search students…")}
          aria-label={t("Search students…")}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <select
          className={`${INPUT} min-w-0 flex-1 sm:flex-none`}
          aria-label={t("Grade")}
          value={grade}
          onChange={(e) => setGrade(e.target.value)}
        >
          <option value="">{t("All grades")}</option>
          {v.grades.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
        <select
          className={`${INPUT} min-w-0 flex-1 sm:flex-none`}
          aria-label={t("Without an advisor")}
          value={missing}
          onChange={(e) => setMissing(e.target.value as AdvisorRole | "")}
        >
          <option value="">{t("Everyone")}</option>
          {v.roles.map((r) => (
            <option key={r} value={r}>
              {t("Without: {r}", { r: t(ADVISOR_SHORT[r]) })}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted">{t("{n} students", { n: list.length })}</span>
      </div>
      {msg ? <p className="mt-2 text-sm text-amber-ink">{msg}</p> : null}
      {narrow ? (
        <MemberCards v={v} list={list} cell={cell} busy={busy} applyAll={applyAll} />
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-2 pr-3">{t("Student")}</th>
                {v.roles.map((r) => (
                  <th key={r} className="pr-3 align-bottom">
                    <span className="block" title={t(ADVISOR_LABEL[r])}>
                      {t(ADVISOR_SHORT[r])}
                    </span>
                    {v.canEdit ? (
                      <span className="mt-1 flex items-center gap-1">
                        <select
                          className={`${INPUT} max-w-36 text-xs`}
                          aria-label={t("Same {r} for everyone shown", { r: t(ADVISOR_SHORT[r]) })}
                          value={bulk[r] ?? ""}
                          onChange={(e) => setBulk({ ...bulk, [r]: e.target.value })}
                        >
                          <option value="">{t("Everyone shown…")}</option>
                          {v.teachers.map((tt) => (
                            <option key={tt.id} value={tt.id}>
                              {tt.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          title={t("Apply to everyone shown")}
                          aria-label={t("Apply {r} to everyone shown", { r: t(ADVISOR_SHORT[r]) })}
                          disabled={!bulk[r] || busy}
                          className="rounded-ogc border border-border px-1.5 py-0.5 text-xs disabled:opacity-40"
                          onClick={() => applyAll(r, bulk[r])}
                        >
                          ⬇
                        </button>
                      </span>
                    ) : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.learnerId} className="border-t border-border">
                  <td className="py-2 pr-3">
                    <span className="block font-medium">{x.name}</span>
                    <span className="block text-xs text-muted">
                      {[x.grade, x.homeroom, x.studentNo].filter(Boolean).join(" · ")}
                    </span>
                  </td>
                  {v.roles.map((r) => (
                    <td key={r} className="pr-3">
                      {cell(x, r)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length ? <p className="py-3 text-sm text-muted">{t("No student here.")}</p> : null}
        </div>
      )}
    </Card>
  );
}

/** a phone: one card per student, a labelled dropdown per role, 30 at a time */
function MemberCards({
  v,
  list,
  cell,
  busy,
  applyAll,
}: {
  v: IbManagerView;
  list: IbManagerStudent[];
  cell: (x: IbManagerStudent, role: AdvisorRole, wide?: boolean) => ReactNode;
  busy: boolean;
  applyAll: (r: AdvisorRole, teacherId: string | undefined) => void;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(30);
  const [role, setRole] = useState<AdvisorRole>(v.roles[0]!);
  const [teacher, setTeacher] = useState("");
  return (
    <div className="mt-3 space-y-2">
      {v.canEdit ? (
        <details className="rounded-ogc border border-border bg-surface-2 p-2 text-sm">
          <summary className="cursor-pointer text-xs font-medium">
            {t("Same advisor for everyone shown")}
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select
              className={`${INPUT} min-w-0`}
              aria-label={t("Role")}
              value={role}
              onChange={(e) => setRole(e.target.value as AdvisorRole)}
            >
              {v.roles.map((r) => (
                <option key={r} value={r}>
                  {t(ADVISOR_SHORT[r])}
                </option>
              ))}
            </select>
            <select
              className={`${INPUT} min-w-0`}
              aria-label={t("Advisor")}
              value={teacher}
              onChange={(e) => setTeacher(e.target.value)}
            >
              <option value="">{t("Everyone shown…")}</option>
              {v.teachers.map((tt) => (
                <option key={tt.id} value={tt.id}>
                  {tt.name}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              className="col-span-2"
              disabled={!teacher || busy}
              onClick={() => applyAll(role, teacher)}
            >
              {t("Apply to everyone shown")}
            </Button>
          </div>
        </details>
      ) : null}
      <ul className="space-y-2">
        {list.slice(0, shown).map((x) => (
          <li key={x.learnerId} className="rounded-ogc border border-border p-3">
            <p className="font-medium">{x.name}</p>
            <p className="text-xs text-muted">
              {[x.grade, x.homeroom, x.studentNo].filter(Boolean).join(" · ")}
            </p>
            <dl className="mt-2 grid grid-cols-[5.5rem_1fr] items-center gap-x-2 gap-y-1.5 text-sm">
              {v.roles
                .filter((r) => x.roles.includes(r))
                .map((r) => (
                  <Fragment key={r}>
                    <dt className="text-xs text-muted" title={t(ADVISOR_LABEL[r])}>
                      {t(ADVISOR_SHORT[r])}
                    </dt>
                    <dd className="min-w-0">{cell(x, r, true)}</dd>
                  </Fragment>
                ))}
            </dl>
          </li>
        ))}
      </ul>
      {list.length > shown ? (
        <Button variant="ghost" className="w-full" onClick={() => setShown(shown + 30)}>
          {t("Show more ({n} left)", { n: list.length - shown })}
        </Button>
      ) : null}
      {!list.length ? <p className="py-3 text-sm text-muted">{t("No student here.")}</p> : null}
    </div>
  );
}

function Advisors({ v }: { v: IbManagerView }) {
  const { t } = useI18n();
  return (
    <Card>
      {v.load.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {v.roles.map((r) => {
            const rows = v.load.filter((l) => l.role === r);
            if (!rows.length) return null;
            const max = Math.max(...rows.map((x) => x.students));
            return (
              <div key={r}>
                <h3 className="text-sm font-semibold">{t(ADVISOR_LABEL[r])}</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {rows.map((x) => (
                    <li key={x.teacherId}>
                      <div className="flex justify-between">
                        <span>{x.name}</span>
                        <span className="text-muted">{t("{n} students", { n: x.students })}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-surface-2">
                        <div
                          className="h-full rounded-full bg-brand"
                          style={{ width: `${(x.students / max) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-muted">{t("No advisor yet.")}</p>
      )}
    </Card>
  );
}

type Line = {
  learnerId: string;
  name: string;
  role: AdvisorRole;
  teacherId: string | null;
  teacher: string;
};

function ImportCsv({ v }: { v: IbManagerView }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const { assign, msg, busy } = useAssign(v);
  const template = () => {
    const head = ["Student No", "Student", "Grade", "Role", "Advisor"];
    const rows = v.students.flatMap((x) =>
      x.roles.map((r) => [
        x.studentNo ?? "",
        x.name,
        x.grade ?? "",
        ADVISOR_SHORT[r],
        x.advisors[r]?.name ?? "",
      ]),
    );
    const csv = [head, ...rows]
      .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    a.download = "ib-advisors.csv";
    a.click();
  };
  const parse = () => {
    const ok: Line[] = [];
    const bad: string[] = [];
    const rows = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const cells = (l: string) => {
      const sep = l.includes("\t") ? "\t" : l.includes(";") && !l.includes(",") ? ";" : ",";
      const out: string[] = [];
      let cur = "";
      let quoted = false;
      for (let i = 0; i < l.length; i++) {
        const ch = l[i]!;
        if (quoted) {
          if (ch === '"' && l[i + 1] === '"') {
            cur += '"';
            i++;
          } else if (ch === '"') quoted = false;
          else cur += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === sep) {
          out.push(cur.trim());
          cur = "";
        } else cur += ch;
      }
      out.push(cur.trim());
      return out;
    };
    rows.forEach((l, i) => {
      const c = cells(l);
      if (i === 0 && /student/i.test(l)) return;
      const [no = "", name = "", , roleText = "", adv = ""] = c;
      const st =
        v.students.find((x) => no && x.studentNo === no) ??
        v.students.find((x) => plain(x.name) === plain(name));
      const role = roleOf(roleText);
      const teacher = adv ? v.teachers.find((x) => plain(x.name) === plain(adv)) : null;
      if (!st) bad.push(t("Line {n}: no such student", { n: i + 1 }));
      else if (!role) bad.push(t("Line {n}: unknown role", { n: i + 1 }));
      else if (!st.roles.includes(role))
        bad.push(
          t("Line {n}: {r} is not for {g}", {
            n: i + 1,
            r: ADVISOR_SHORT[role],
            g: st.grade ?? "",
          }),
        );
      else if (adv && !teacher) bad.push(t("Line {n}: no teacher named {a}", { n: i + 1, a: adv }));
      else if ((st.advisors[role]?.teacherId ?? null) !== (teacher?.id ?? null))
        ok.push({
          learnerId: st.learnerId,
          name: st.name,
          role,
          teacherId: teacher?.id ?? null,
          teacher: teacher?.name ?? "—",
        });
    });
    return { ok, bad };
  };
  const p = text.trim() ? parse() : { ok: [], bad: [] };
  return (
    <Card>
      <p className="text-sm text-muted">
        {t(
          "Columns: Student No, Student, Grade, Role, Advisor (one row per student and role; an empty advisor removes it). Download the template with today's advisors, change it, paste it here.",
        )}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="ghost" onClick={template}>
          {t("Download the template")}
        </Button>
        <label className="cursor-pointer rounded-full border border-border px-3 py-1.5 text-sm">
          {t("Open a CSV file")}
          <input
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={async (e) => setText((await e.target.files?.[0]?.text()) ?? "")}
          />
        </label>
      </div>
      <textarea
        className={`${INPUT} mt-3 w-full font-mono text-xs`}
        rows={8}
        aria-label={t("CSV")}
        placeholder="Student No,Student,Grade,Role,Advisor"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {text.trim() ? (
        <div className="mt-3 text-sm">
          <p>
            {t("{n} changes", { n: p.ok.length })}
            {p.bad.length ? ` · ${t("{n} lines with a problem", { n: p.bad.length })}` : ""}
          </p>
          {p.bad.length ? (
            <ul className="mt-1 max-h-32 overflow-y-auto text-xs text-danger">
              {p.bad.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
          <ul className="mt-1 max-h-48 overflow-y-auto text-xs">
            {p.ok.map((l) => (
              <li key={`${l.learnerId}-${l.role}`}>
                {l.name} · {t(ADVISOR_SHORT[l.role])} → {l.teacher}
              </li>
            ))}
          </ul>
          <Button
            className="mt-2"
            disabled={!p.ok.length || busy}
            onClick={async () => {
              const groups = new Map<string, Line[]>();
              for (const l of p.ok) {
                const k = `${l.role}|${l.teacherId ?? ""}`;
                groups.set(k, [...(groups.get(k) ?? []), l]);
              }
              for (const ls of groups.values())
                await assign(
                  ls[0]!.role,
                  ls[0]!.teacherId,
                  ls.map((x) => x.learnerId),
                );
              setText("");
            }}
          >
            {t("Save {n} changes", { n: p.ok.length })}
          </Button>
        </div>
      ) : null}
      {msg ? <p className="mt-2 text-sm text-amber-ink">{msg}</p> : null}
    </Card>
  );
}
