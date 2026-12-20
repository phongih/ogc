// Center wizard (OGC-ADR-051): info → rooms → staff → courses & first classes → review & open.
// "Open" queues the changes; the directory worker creates the center within about a minute.
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState, PageHeader, Spinner } from "../../ui";
import { useT, type T } from "../../i18n";
import { useSession } from "../App";
import { ApiError, platformApi, type CenterPlanData, type Duty, type SetupView } from "../client";
import {
  CenterInfoFields,
  Field,
  ReviewRow,
  RoomsEditor,
  Wizard,
  centerInfoProblem,
  inputClass,
  roomsProblem,
  useDraft,
  type WizardStep,
} from "./wizard";

const DUTY_LABEL: Record<Duty, string> = { manager: "Center manager", staff: "Staff", teacher: "Teacher" };
export const SETUP_REASON: Record<string, string> = {
  name_taken: "A center with this name already exists.",
  unknown_course: "A chosen course no longer exists.",
  not_a_draft: "This wizard has already been completed.",
  unknown_draft: "This draft no longer exists.",
  iios_unavailable: "The directory is not reachable right now. Try again in a moment.",
  directory_not_configured: "Opening centers is not available on this server yet.",
  invalid: "Some answers are incomplete. Check each step.",
  slug_taken: "This public link is already taken.",
  not_platform_admin: "Only a platform admin can do this.",
  not_admin: "Only an org admin can do this.",
};
export const setupReasonOf = (t: T, e: unknown) =>
  e instanceof ApiError
    ? t(SETUP_REASON[String((e.body as { error?: unknown } | null)?.error)] ?? "Request failed ({status}).", { status: e.status })
    : t("Request failed.");

export function centerSteps(v: SetupView): WizardStep<CenterPlanData>[] {
  const taken = v.centers.map((c) => c.name.toLowerCase());
  const staffPeople = v.people.filter((p) => p.role !== "teacher");
  const teachers = v.people.filter((p) => p.role === "teacher");
  return [
    {
      title: "Center info",
      hint: "The name, address and contact of the new center.",
      problem: (d) => centerInfoProblem(d.info, taken),
      render: (d, set) => <CenterInfoFields info={d.info ?? {}} onChange={(info) => set((x) => ({ ...x, info }))} />,
    },
    {
      title: "Rooms",
      hint: "Classrooms and how many learners each one seats. Optional.",
      problem: (d) => roomsProblem(d.rooms),
      render: (d, set) => <RoomsEditor rooms={d.rooms ?? []} onChange={(rooms) => set((x) => ({ ...x, rooms }))} />,
    },
    {
      title: "Staffing",
      hint: "Who works at this center. New people are added on the Members page first.",
      render: (d, set) => <StaffStep d={d} set={set} staff={staffPeople} teachers={teachers} />,
    },
    {
      title: "Courses & first classes",
      hint: "The courses this center offers, and classes to create when it opens. Optional.",
      problem: (d) => ((d.classes ?? []).some((k) => !k.name.trim()) ? "Every class needs a name." : null),
      render: (d, set) => <CoursesStep d={d} set={set} v={v} />,
    },
    {
      title: "Review & open",
      render: (d) => <CenterReview d={d} v={v} />,
    },
  ];
}

function StaffStep({
  d,
  set,
  staff,
  teachers,
}: {
  d: CenterPlanData;
  set: (c: (d: CenterPlanData) => CenterPlanData) => void;
  staff: SetupView["people"];
  teachers: SetupView["people"];
}) {
  const t = useT();
  const picked = new Map((d.staff ?? []).map((s) => [s.id, s.duty]));
  const toggle = (id: string, duty: Duty) =>
    set((x) => {
      const cur = x.staff ?? [];
      return { ...x, staff: cur.some((s) => s.id === id) ? cur.filter((s) => s.id !== id) : [...cur, { id, duty }] };
    });
  const setDuty = (id: string, duty: Duty) => set((x) => ({ ...x, staff: (x.staff ?? []).map((s) => (s.id === id ? { ...s, duty } : s)) }));
  const group = (title: string, people: SetupView["people"], teacher: boolean) => (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-semibold">{t(title)}</legend>
      {people.length === 0 ? <p className="text-sm text-muted">{t("Nobody yet.")}</p> : null}
      {people.map((p) => {
        const on = picked.has(p.id);
        return (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-ogc border border-border px-3 py-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={on} onChange={() => toggle(p.id, teacher ? "teacher" : "staff")} />
              <span className="font-medium">{p.name}</span>
            </label>
            {on && !teacher ? (
              <select
                aria-label={t("Role of {name} at this center", { name: p.name })}
                className={`${inputClass} w-auto`}
                value={picked.get(p.id)}
                onChange={(e) => setDuty(p.id, e.target.value as Duty)}
              >
                <option value="manager">{t(DUTY_LABEL.manager)}</option>
                <option value="staff">{t(DUTY_LABEL.staff)}</option>
              </select>
            ) : null}
          </div>
        );
      })}
    </fieldset>
  );
  return (
    <div className="space-y-5">
      {group("Admins & staff", staff, false)}
      {group("Teachers", teachers, true)}
      <p className="text-sm text-muted">
        {t("Someone missing?")}{" "}
        <Link to="/members" className="font-medium text-brand-ink underline">
          {t("Add them on the Members page")}
        </Link>
        {" — "}
        {t("this draft is kept.")}
      </p>
    </div>
  );
}

function CoursesStep({ d, set, v }: { d: CenterPlanData; set: (c: (d: CenterPlanData) => CenterPlanData) => void; v: SetupView }) {
  const t = useT();
  const chosen = new Set(d.courses ?? []);
  const classes = d.classes ?? [];
  const teacherIds = new Set((d.staff ?? []).filter((s) => s.duty === "teacher").map((s) => s.id));
  const teachers = v.people.filter((p) => p.role === "teacher");
  const sortedTeachers = [...teachers].sort((a, b) => Number(teacherIds.has(b.id)) - Number(teacherIds.has(a.id)));
  const setClass = (i: number, patch: Partial<{ name: string; course?: string; teacher?: string }>) =>
    set((x) => ({ ...x, classes: (x.classes ?? []).map((k, j) => (j === i ? { ...k, ...patch } : k)) }));
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t("Courses offered here")}</legend>
        {v.courses.length === 0 ? <p className="text-sm text-muted">{t("The organization has no courses yet.")}</p> : null}
        <div className="grid gap-2 sm:grid-cols-2">
          {v.courses.map((c) => (
            <label key={c.id} className="flex items-center gap-2 rounded-ogc border border-border px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={chosen.has(c.id)}
                onChange={() =>
                  set((x) => {
                    const cur = x.courses ?? [];
                    return { ...x, courses: cur.includes(c.id) ? cur.filter((k) => k !== c.id) : [...cur, c.id] };
                  })
                }
              />
              <span>
                <span className="font-medium">{c.code}</span> · {c.name}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-semibold">{t("First classes")}</legend>
        {classes.length === 0 ? <p className="text-sm text-muted">{t("No classes planned. You can create classes later.")}</p> : null}
        {classes.map((k, i) => (
          <div key={i} className="grid gap-2 rounded-ogc border border-border p-3 sm:grid-cols-[1fr_10rem_10rem_auto] sm:items-end">
            <Field label="Class name">
              <input className={inputClass} value={k.name} maxLength={120} onChange={(e) => setClass(i, { name: e.target.value })} />
            </Field>
            <Field label="Course">
              <select className={inputClass} value={k.course ?? ""} onChange={(e) => setClass(i, { course: e.target.value || undefined })}>
                <option value="">{t("— none —")}</option>
                {v.courses
                  .filter((c) => chosen.has(c.id) || c.id === k.course)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Teacher">
              <select className={inputClass} value={k.teacher ?? ""} onChange={(e) => setClass(i, { teacher: e.target.value || undefined })}>
                <option value="">{t("— later —")}</option>
                {sortedTeachers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              variant="ghost"
              type="button"
              aria-label={t("Remove class {name}", { name: k.name || String(i + 1) })}
              onClick={() => set((x) => ({ ...x, classes: (x.classes ?? []).filter((_, j) => j !== i) }))}
            >
              ✕
            </Button>
          </div>
        ))}
        {classes.length < 10 ? (
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              const course = v.courses.find((c) => chosen.has(c.id));
              set((x) => ({ ...x, classes: [...(x.classes ?? []), { name: course ? `${course.code} — ${t("Class {n}", { n: classes.length + 1 })}` : "", ...(course ? { course: course.id } : {}) }] }));
            }}
          >
            + {t("Add a class")}
          </Button>
        ) : null}
      </fieldset>
    </div>
  );
}

function CenterReview({ d, v }: { d: CenterPlanData; v: SetupView }) {
  const t = useT();
  const nameOf = (id: string) => v.people.find((p) => p.id === id)?.name ?? id;
  const courseOf = (id?: string) => (id ? v.courses.find((c) => c.id === id)?.code ?? id : "");
  const info = d.info ?? {};
  return (
    <div className="space-y-4">
      <dl>
        <ReviewRow label="Center name">{info.name}</ReviewRow>
        <ReviewRow label="Address">{info.address || "—"}</ReviewRow>
        <ReviewRow label="Phone">{info.phone || "—"}</ReviewRow>
        <ReviewRow label="Opening hours">{info.hours || "—"}</ReviewRow>
        <ReviewRow label="Rooms">
          {(d.rooms ?? []).length ? (d.rooms ?? []).map((r) => t("{name} ({n} seats)", { name: r.name, n: r.capacity })).join(", ") : "—"}
        </ReviewRow>
        <ReviewRow label="Staffing">
          {(d.staff ?? []).length ? (d.staff ?? []).map((s) => `${nameOf(s.id)} · ${t(DUTY_LABEL[s.duty])}`).join(", ") : "—"}
        </ReviewRow>
        <ReviewRow label="Courses">{(d.courses ?? []).map((c) => courseOf(c)).join(", ") || "—"}</ReviewRow>
        <ReviewRow label="First classes">
          {(d.classes ?? []).length
            ? (d.classes ?? []).map((k) => [k.name, courseOf(k.course), k.teacher ? nameOf(k.teacher) : ""].filter(Boolean).join(" · ")).join("; ")
            : "—"}
        </ReviewRow>
      </dl>
      <p className="rounded-ogc bg-surface-2 p-3 text-sm text-muted">
        {t("Opening creates the center, gives the chosen staff access to it and creates the classes. It takes about a minute; you can leave this page.")}
      </p>
    </div>
  );
}

export function CenterWizardPage() {
  const t = useT();
  const { id = "" } = useParams();
  const { session } = useSession();
  const qc = useQueryClient();
  const setup = useQuery({ queryKey: ["setup", session?.orgId], queryFn: () => platformApi.setup(session!), enabled: !!session });
  const w = useDraft<CenterPlanData>(id);
  const steps = useMemo(() => (setup.data ? centerSteps(setup.data) : []), [setup.data]);
  const [error, setError] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: async () => {
      await w.flush();
      return platformApi.openCenter(session!, id);
    },
    onSuccess: () => {
      setError(null);
      void w.refresh();
      void qc.invalidateQueries({ queryKey: ["setup"] });
    },
    onError: (e) => setError(setupReasonOf(t, e)),
  });

  if (setup.isError || w.query.isError) return <ErrorState message={t("Could not load this wizard.")} onRetry={() => void w.refresh()} />;
  if (!setup.data || !w.draft || !w.data) return <Spinner />;
  if (w.draft.state !== "draft") return <CenterOpened state={w.draft.state} name={w.draft.name} result={w.draft.result} />;

  return (
    <div>
      <PageHeader title="Open a new center" subtitle="Your answers are saved as a draft as you go." />
      <Wizard
        steps={steps}
        data={w.data}
        setData={w.setData}
        step={w.step}
        setStep={w.setStep}
        save={w.save}
        finish={
          <div className="flex flex-wrap items-center gap-3">
            {error ? (
              <span role="alert" className="text-sm text-danger">
                {error}
              </span>
            ) : null}
            <Button type="button" disabled={open.isPending} onClick={() => open.mutate()}>
              {open.isPending ? t("Opening…") : t("Open the center")}
            </Button>
          </div>
        }
      />
    </div>
  );
}

function CenterOpened({ state, name, result }: { state: string; name: string; result: Record<string, unknown> | null }) {
  const t = useT();
  const done = state === "done";
  const planned = Number(result?.classesPlanned ?? 0);
  const queued = Number(result?.classesQueued ?? 0);
  return (
    <div className="mx-auto max-w-xl py-8 text-center">
      <div className={`mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full text-2xl ${done ? "bg-success-weak text-success-ink" : "bg-amber-weak text-amber-ink"}`} aria-hidden="true">
        {done ? "✓" : "…"}
      </div>
      <h1 className="text-2xl font-bold">{done ? t("{name} is open", { name }) : t("Opening {name}…", { name })}</h1>
      <p className="mt-2 text-sm text-muted" role="status">
        {done
          ? t("The center exists and the chosen staff can work there.")
          : t("The server is creating the center. This usually takes about a minute; this page updates by itself.")}
      </p>
      {queued < planned ? <p className="mt-2 text-sm text-danger">{t("Some classes could not be queued. Create them on the Classes page.")}</p> : null}
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link to="/setup" className="rounded-full border border-border px-5 py-2.5 text-sm font-semibold hover:bg-surface-2">
          {t("Back to setup")}
        </Link>
        {done ? (
          <Link to="/classes" className="rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-brand-fg hover:bg-brand-700">
            {t("See classes")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
