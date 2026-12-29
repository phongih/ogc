/*
 * SP-1 (owner 29/12): a learner's profile in a K-12 school — the school's view (staff, academic
 * roles, the homeroom teacher, the learner's teachers) and the family's (the learner, their
 * parents). A header with the four numbers that matter, then tabs: Overview, Parents, Classes.
 * ManageBac's fields are read-only; OGC's own (another name, notes, support needs) are the
 * school side's and are edited here. The school photo is staff-only, as everywhere.
 */
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { StudentProfile } from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useT } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";
import { Avatar } from "../avatars";
import { useChildren } from "../children";

type Tab = "overview" | "parents" | "classes";
const dmy = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const ROLE: Record<StudentProfile["advisers"][number]["role"], string> = {
  homeroom: "Homeroom adviser",
  cas: "CAS adviser",
  pp: "Personal Project supervisor",
  advisor: "Adviser",
};

/** the family's entry: the chosen child (a parent) or oneself (a learner) */
export function MyProfilePage() {
  const s = useSignedIn();
  const { kids, active, loaded } = useChildren(s);
  if (!loaded) return <Spinner label="Loading" />;
  const id = active || kids[0]?.id;
  if (!id) return <EmptyState title="No student to show." />;
  return <StudentProfileView id={id} />;
}

export function StudentProfilePage() {
  const { id = "" } = useParams();
  return <StudentProfileView id={id} />;
}

function StudentPhotoBig({ id, name, show }: { id: string; name: string; show: boolean }) {
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["student-photo", s.orgId, id],
    queryFn: async () => {
      const b = await platformApi.studentPhoto(s, id).catch(() => null);
      return b ? URL.createObjectURL(b) : null;
    },
    enabled: show,
    staleTime: 3_600_000,
    gcTime: 3_600_000,
  });
  return q.data ? (
    <img
      src={q.data}
      alt={name}
      className="h-24 w-24 shrink-0 rounded-full object-cover ring-4 ring-white/40"
    />
  ) : (
    <span className="shrink-0 rounded-full ring-4 ring-white/40">
      <Avatar session={s} id={id} name={name} size={96} fallbackClassName="ogc-tone-solid" />
    </span>
  );
}

function StudentProfileView({ id }: { id: string }) {
  const t = useT();
  const s = useSignedIn();
  const [tab, setTab] = useState<Tab>("overview");
  const q = useQuery({
    queryKey: ["student-profile", id],
    queryFn: () => platformApi.studentProfile(s, id),
    retry: false,
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return <EmptyState title="This student's profile is not available to you." />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const p = q.data;
  const l = p.learner;
  const now = p.enrolments.filter((e) => e.current);
  const k = p.kpis;
  const tiles: { label: string; value: string; hint: string }[] = [
    {
      label: t("Attendance"),
      value: k.attendance.rate === null ? "—" : `${k.attendance.rate.toFixed(1)}%`,
      hint: t("{n} homeroom days recorded", { n: k.attendance.recorded }),
    },
    {
      label: t("Tasks"),
      value: `${k.tasks.graded} / ${k.tasks.due}`,
      hint: t("graded of the tasks due this year"),
    },
    {
      label: t("Behaviour"),
      value: String(k.behaviour.positive + k.behaviour.concern),
      hint: t("{p} positive · {c} to watch, last 30 days", {
        p: k.behaviour.positive,
        c: k.behaviour.concern,
      }),
    },
    {
      label: t("Achievements"),
      value: String(k.achievements),
      hint: t("titles and achievements"),
    },
  ];
  return (
    <section className="space-y-4">
      {p.side === "school" ? (
        <Link to="/students" className="text-sm text-brand-ink underline print:hidden">
          {t("← Students")}
        </Link>
      ) : null}
      <div className="overflow-hidden rounded-ogc-lg bg-gradient-to-br from-brand to-brand-ink p-5 text-white shadow-[0_6px_24px_-6px_rgba(40,70,140,0.18)]">
        <div className="flex flex-wrap items-start gap-5">
          <StudentPhotoBig id={l.id} name={l.name} show={l.photo} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-widest text-white/70">
              {t("Student profile")}
            </p>
            <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">
              {l.name}
              {l.nickname ? (
                <span className="ml-2 text-lg font-normal italic text-white/80">{l.nickname}</span>
              ) : null}
            </h1>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {l.status ? (
                <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-semibold">
                  {t(
                    l.status === "active"
                      ? "Studying"
                      : l.status === "graduated"
                        ? "Graduated"
                        : "Left",
                  )}
                </span>
              ) : null}
              {l.studentNo ? (
                <span className="rounded-full bg-white/15 px-2.5 py-0.5">{l.studentNo}</span>
              ) : null}
              {now.map((e, i) => (
                <span key={i} className="rounded-full bg-white/15 px-2.5 py-0.5">
                  {e.programme}
                  {e.grade ? ` · ${e.grade}` : ""}
                </span>
              ))}
              {p.homeroom ? (
                <span className="rounded-full bg-white/15 px-2.5 py-0.5">
                  {t("Homeroom {h}", { h: p.homeroom.name })}
                </span>
              ) : null}
            </div>
            {l.birthday ? (
              <p className="mt-2 text-sm text-white/80">{t("Born {d}", { d: dmy(l.birthday) })}</p>
            ) : null}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((x) => (
            <div key={x.label} className="rounded-ogc border border-white/20 bg-white/10 p-3">
              <p className="text-xs uppercase tracking-wide text-white/70">{x.label}</p>
              <p className="mt-1 text-2xl font-semibold">{x.value}</p>
              <p className="text-xs text-white/70">{x.hint}</p>
            </div>
          ))}
        </div>
      </div>
      <div
        role="tablist"
        aria-label={t("Student profile")}
        className="flex flex-wrap gap-2 print:hidden"
      >
        {(
          [
            ["overview", "Overview"],
            ["parents", "Parents"],
            ["classes", "Classes"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`rounded-full border px-4 py-1.5 text-sm ${
              tab === key
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(label)}
            {key === "parents" && p.guardians.length ? ` · ${p.guardians.length}` : ""}
            {key === "classes" && p.classes.length ? ` · ${p.classes.length}` : ""}
          </button>
        ))}
      </div>
      {tab === "overview" ? (
        <Overview p={p} />
      ) : tab === "parents" ? (
        <Parents p={p} />
      ) : (
        <Classes p={p} />
      )}
    </section>
  );
}

function Overview({ p }: { p: StudentProfile }) {
  const t = useT();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="font-semibold">{t("Studies")}</h2>
        <dl className="mt-2 grid grid-cols-[10rem_1fr] gap-y-1 text-sm">
          <dt className="text-muted">{t("Student number")}</dt>
          <dd>{p.learner.studentNo ?? "—"}</dd>
          <dt className="text-muted">{t("Date of birth")}</dt>
          <dd>{dmy(p.learner.birthday)}</dd>
          <dt className="text-muted">{t("At the school since")}</dt>
          <dd>{dmy(p.learner.joinedOn)}</dd>
          <dt className="text-muted">{t("Homeroom")}</dt>
          <dd>
            {p.homeroom
              ? `${p.homeroom.name}${p.homeroom.teacher ? ` · ${p.homeroom.teacher}` : ""}`
              : "—"}
          </dd>
          {p.advisers.map((a) => (
            <div key={a.role} className="contents">
              <dt className="text-muted">{t(ROLE[a.role])}</dt>
              <dd>{a.teacher}</dd>
            </div>
          ))}
        </dl>
        <h3 className="mt-4 text-sm font-semibold">{t("Programmes")}</h3>
        <ul className="mt-1 text-sm">
          {p.enrolments.map((e, i) => (
            <li
              key={i}
              className="flex flex-wrap gap-2 border-t border-border py-1 first:border-t-0"
            >
              <span className="font-medium">{e.programme}</span>
              <span className="text-muted">
                {e.grade ? `${e.grade} · ` : ""}
                {e.year}
              </span>
              {e.current ? (
                <span className="text-xs text-success-ink">{t("this year")}</span>
              ) : null}
            </li>
          ))}
          {!p.enrolments.length ? <li className="text-muted">—</li> : null}
        </ul>
      </Card>
      {p.ogc ? <OgcFields p={p} /> : null}
    </div>
  );
}

function OgcFields({ p }: { p: StudentProfile }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({
    nickname: p.learner.nickname ?? "",
    notes: p.ogc?.notes ?? "",
    support: p.ogc?.support ?? "",
  });
  const [msg, setMsg] = useState("");
  const o = p.ogc!;
  return (
    <Card>
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">{t("School notes")}</h2>
        <span className="text-xs text-muted">{t("the school only, never the family")}</span>
        {p.canEdit && !edit ? (
          <button
            type="button"
            className="ml-auto text-sm text-brand hover:underline"
            onClick={() => setEdit(true)}
          >
            {t("Edit")}
          </button>
        ) : null}
      </div>
      {edit ? (
        <div className="mt-2 space-y-2 text-sm">
          <label className="block">
            <span className="text-xs text-muted">{t("Goes by")}</span>
            <input
              className="mt-0.5 w-full rounded-ogc border border-border bg-surface px-2 py-1"
              maxLength={60}
              value={f.nickname}
              onChange={(e) => setF({ ...f, nickname: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="text-xs text-muted">{t("Support needs (health, learning)")}</span>
            <textarea
              className="mt-0.5 w-full rounded-ogc border border-border bg-surface p-2"
              rows={3}
              maxLength={4000}
              value={f.support}
              onChange={(e) => setF({ ...f, support: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="text-xs text-muted">{t("Internal notes")}</span>
            <textarea
              className="mt-0.5 w-full rounded-ogc border border-border bg-surface p-2"
              rows={3}
              maxLength={4000}
              value={f.notes}
              onChange={(e) => setF({ ...f, notes: e.target.value })}
            />
          </label>
          <div className="flex items-center gap-2">
            <Button
              onClick={async () => {
                const r = await platformApi.saveStudentProfile(s, p.learner.id, f);
                if (r.ok) {
                  setEdit(false);
                  setMsg("");
                  await qc.invalidateQueries({ queryKey: ["student-profile", p.learner.id] });
                } else setMsg(t("Could not save: {r}", { r: r.reason }));
              }}
            >
              {t("Save")}
            </Button>
            <Button variant="ghost" onClick={() => setEdit(false)}>
              {t("Cancel")}
            </Button>
            {msg ? <span className="text-xs text-danger">{msg}</span> : null}
          </div>
        </div>
      ) : (
        <dl className="mt-2 space-y-2 text-sm">
          <div>
            <dt className="text-xs text-muted">{t("Support needs (health, learning)")}</dt>
            <dd className="whitespace-pre-line">{o.support ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">{t("Internal notes")}</dt>
            <dd className="whitespace-pre-line">{o.notes ?? "—"}</dd>
          </div>
          {o.updatedBy ? (
            <p className="text-xs text-muted">
              {t("Last changed by {n}", { n: o.updatedBy })}
              {o.updatedAt
                ? ` · ${new Date(o.updatedAt).toLocaleString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).slice(0, 16)}`
                : ""}
            </p>
          ) : null}
        </dl>
      )}
    </Card>
  );
}

function Parents({ p }: { p: StudentProfile }) {
  const t = useT();
  const s = useSignedIn();
  const [shown, setShown] = useState<Record<string, string>>({});
  if (!p.guardians.length)
    return (
      <Card>
        <p className="text-sm text-muted">{t("No parent linked yet.")}</p>
      </Card>
    );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {p.guardians.map((g) => (
        <Card key={g.id}>
          <div className="flex items-center gap-3">
            <Avatar
              session={s}
              id={g.id}
              name={g.name ?? "?"}
              size={44}
              fallbackClassName="ogc-tone-solid"
            />
            <div className="min-w-0">
              <p className="font-semibold">{g.name ?? t("Parent")}</p>
              <p className="text-sm text-muted">
                {shown[g.id] ?? g.phoneMasked ?? t("No phone on record")}
                {g.canReveal && !shown[g.id] ? (
                  <button
                    type="button"
                    className="ml-2 text-xs text-brand hover:underline"
                    onClick={async () => {
                      const r = await platformApi.revealPhone(s, g.id);
                      if (r.ok) setShown((x) => ({ ...x, [g.id]: r.phone }));
                    }}
                  >
                    {t("Show number")}
                  </button>
                ) : null}
              </p>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

function Classes({ p }: { p: StudentProfile }) {
  const t = useT();
  if (!p.classes.length)
    return (
      <Card>
        <p className="text-sm text-muted">{t("No class this year.")}</p>
      </Card>
    );
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {p.classes.map((c) => (
        <Card key={c.classId}>
          <p className="text-xs text-muted">
            {[c.programme, c.grade].filter(Boolean).join(" · ") || t("Class")}
          </p>
          <p className="mt-0.5 font-semibold">{c.subject ?? c.name}</p>
          {c.subject ? <p className="text-xs text-muted">{c.name}</p> : null}
          <p className="mt-2 text-sm">{c.teachers.join(", ") || "—"}</p>
          {p.side === "school" ? (
            <Link
              to={`/classes/${encodeURIComponent(c.classId)}`}
              className="mt-2 inline-block text-xs font-semibold text-brand hover:underline"
            >
              {t("Open the class")}
            </Link>
          ) : null}
        </Card>
      ))}
    </div>
  );
}
