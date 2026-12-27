/*
 * K12-R-3 (owner 25/12): a K-12 course's units, written along its programme's unit planner
 * template. Whoever edits the course writes the units; readers see them; the programme's
 * coordinator comments. "At a glance" shows the components the template marks for it.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CourseUnit,
  CourseUnitsView,
  UnitAnswers,
  UnitComponent,
  UnitTemplate,
} from "@ogc/contracts";
import { Button, Card, Chip, EmptyState } from "../../ui";
import { useI18n, useT } from "../../i18n";
import { useCourseStudioApi } from "./courseStudioApi";

const input = "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm";
const REASON: Record<string, string> = {
  stale_revision: "Someone saved this unit meanwhile: reload it, then make your change again.",
  not_allowed: "You cannot do this.",
  invalid: "Something in the unit is not valid.",
  too_many_units: "A course has at most 60 units.",
  no_subject: "Set the course's subject and grade first.",
  from_managebac: "This unit comes from ManageBac: change it there.",
};

export function CourseUnits({ courseRef }: { courseRef: string }) {
  const t = useT();
  const { locale } = useI18n();
  const api = useCourseStudioApi();
  const qc = useQueryClient();
  const key = [...api.key, "units", courseRef];
  const q = useQuery({ queryKey: key, queryFn: () => api.school!.units(courseRef) });
  const [open, setOpen] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState("");
  const v = q.data;
  if (!api.school || !v) return null;
  const step = async (path: string, body: object) => {
    setProblem("");
    const r = await api.school!.unitStep(courseRef, path, body);
    if (!r.ok) setProblem(t(REASON[r.reason] ?? r.reason));
    await qc.invalidateQueries({ queryKey: key });
    return r;
  };
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("Units")}</h2>
        {v.programme ? (
          <span className="text-xs text-muted">
            {t("Planned along the {programme} template", { programme: v.programme })}
          </span>
        ) : null}
      </div>
      {!v.template ? (
        <p className="text-sm text-muted">
          {t("Set the course's subject and grade to plan its units.")}
        </p>
      ) : v.units.length === 0 ? (
        <EmptyState title="No unit yet" />
      ) : (
        <ol className="space-y-2">
          {v.units.map((u, i) => (
            <li key={u.id} className="rounded-ogc border border-border">
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm"
                onClick={() => setOpen(open === u.id ? null : u.id)}
              >
                <span className="font-semibold">
                  {i + 1}. {u.title}
                </span>
                {u.source === "managebac" ? <Chip tone="info">{t("From ManageBac")}</Chip> : null}
                {u.startsOn ? (
                  <span className="text-xs text-muted">
                    {t("from {date}", {
                      date: new Date(`${u.startsOn}T00:00:00Z`).toLocaleDateString(locale, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        timeZone: "UTC",
                      }),
                    })}
                  </span>
                ) : null}
                {u.weeks ? <Chip>{t("{n} weeks", { n: u.weeks })}</Chip> : null}
                {u.comments.length ? (
                  <Chip tone="info">{t("{n} comments", { n: u.comments.length })}</Chip>
                ) : null}
                <span className="ml-auto text-xs text-muted">{u.updatedByName}</span>
              </button>
              {open === u.id ? (
                <UnitPanel v={v} u={u} index={i} step={step} />
              ) : (
                <Glance t={t} template={v.template!} v={v} u={u} />
              )}
            </li>
          ))}
        </ol>
      )}
      {v.canEdit ? (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await step("", { title: title.trim() });
            if (r.ok) {
              setTitle("");
              if (r.id) setOpen(r.id);
            }
          }}
        >
          <input
            className={`${input} max-w-md`}
            placeholder={t("New unit title")}
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button type="submit" disabled={!title.trim()}>
            {t("Add a unit")}
          </Button>
        </form>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {problem}
        </p>
      ) : null}
    </Card>
  );
}

const components = (t: UnitTemplate) =>
  t.sections
    .filter((s) => s.on)
    .flatMap((s) => s.components.filter((c) => c.on).map((c) => ({ s, c })));

function show(v: CourseUnitsView, c: UnitComponent, a: string | string[] | undefined): string {
  if (a === undefined) return "";
  if (typeof a === "string") return a;
  if (c.kind === "standards")
    return a.map((id) => v.standards.find((s) => s.id === id)?.code ?? id).join(", ");
  if (c.kind === "lessons")
    return a.map((id) => v.lessons.find((l) => l.id === id)?.title ?? id).join(" → ");
  return a.join(", ");
}

/** "At a glance": the components the template marks for it, filled in. */
function Glance({
  t,
  template,
  v,
  u,
}: {
  t: ReturnType<typeof useT>;
  template: UnitTemplate;
  v: CourseUnitsView;
  u: CourseUnit;
}) {
  const rows = components(template).filter(({ c }) => c.glance && u.answers[c.key] !== undefined);
  if (!rows.length)
    return <p className="px-3 pb-2 text-xs text-muted">{t("Nothing at a glance yet.")}</p>;
  return (
    <dl className="grid gap-x-4 gap-y-1 px-3 pb-3 text-sm sm:grid-cols-[12rem_1fr]">
      {rows.map(({ c }) => (
        <div key={c.key} className="contents">
          <dt className="text-xs font-semibold text-muted">{c.title}</dt>
          <dd className="whitespace-pre-line">{show(v, c, u.answers[c.key])}</dd>
        </div>
      ))}
    </dl>
  );
}

function UnitPanel({
  v,
  u,
  index,
  step,
}: {
  v: CourseUnitsView;
  u: CourseUnit;
  index: number;
  step: (path: string, body: object) => Promise<{ ok: boolean }>;
}) {
  const t = useT();
  const [title, setTitle] = useState(u.title);
  const [weeks, setWeeks] = useState(u.weeks ? String(u.weeks) : "");
  const [answers, setAnswers] = useState<UnitAnswers>(u.answers);
  // CP-2: the subject's criteria this unit assesses summatively
  const [crit, setCrit] = useState<string[]>(u.summativeCriteria ?? []);
  const criteria = v.criteria ?? [];
  const [comment, setComment] = useState("");
  const [saved, setSaved] = useState(false);
  // K12-MB-4: a ManageBac unit is read-only (ManageBac stays the source); comments stay open
  const mb = u.source === "managebac";
  const edit = v.canEdit && !mb;
  const set = (k: string, x: string | string[]) => {
    setSaved(false);
    setAnswers({ ...answers, [k]: x });
  };
  const toggle = (k: string, x: string) => {
    const cur = (answers[k] as string[] | undefined) ?? [];
    set(k, cur.includes(x) ? cur.filter((y) => y !== x) : [...cur, x]);
  };
  return (
    <div className="space-y-4 border-t border-border p-3 text-sm">
      {mb ? (
        <p className="rounded-ogc bg-surface-2 px-3 py-2 text-xs text-muted">
          {u.planned === false
            ? t("From ManageBac: its planner is still being read.")
            : t("From ManageBac: teachers change it in ManageBac; OGC reads it again every sync.")}
        </p>
      ) : null}
      {edit ? (
        <div className="flex flex-wrap gap-2">
          <input
            className={`${input} max-w-md`}
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label className="flex items-center gap-2 text-xs text-muted">
            {t("Weeks")}
            <input
              className={`${input} w-20`}
              type="number"
              min={1}
              max={52}
              value={weeks}
              onChange={(e) => setWeeks(e.target.value)}
            />
          </label>
        </div>
      ) : null}
      {v
        .template!.sections.filter((s) => s.on)
        .map((s) => (
          <section key={s.key} className="space-y-2">
            <h3 className="font-semibold">{s.title}</h3>
            {s.components
              .filter((c) => c.on)
              .map((c) => (
                <div key={c.key} className="space-y-1">
                  <p className="text-xs font-semibold">
                    {c.title}
                    {c.glance ? (
                      <span className="ml-1 font-normal text-muted">· {t("at a glance")}</span>
                    ) : null}
                  </p>
                  {c.hint ? (
                    <p className="whitespace-pre-line text-xs text-muted">{c.hint}</p>
                  ) : null}
                  {!edit ? (
                    <p className="whitespace-pre-line">{show(v, c, answers[c.key]) || "—"}</p>
                  ) : c.kind === "text" ? (
                    <textarea
                      className={input}
                      rows={3}
                      maxLength={8000}
                      value={(answers[c.key] as string | undefined) ?? ""}
                      onChange={(e) => set(c.key, e.target.value)}
                    />
                  ) : (
                    <div className="flex max-h-48 flex-wrap gap-1.5 overflow-auto">
                      {(c.kind === "checklist"
                        ? (c.options ?? []).map((o) => ({ id: o, label: o }))
                        : c.kind === "standards"
                          ? v.standards.map((x) => ({
                              id: x.id,
                              label: `${x.code} · ${x.text.slice(0, 60)}`,
                            }))
                          : v.lessons.map((x) => ({ id: x.id, label: x.title }))
                      ).map((o) => {
                        const on = ((answers[c.key] as string[] | undefined) ?? []).includes(o.id);
                        return (
                          <button
                            key={o.id}
                            type="button"
                            aria-pressed={on}
                            className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-brand bg-brand text-brand-fg" : "border-border"}`}
                            onClick={() => toggle(c.key, o.id)}
                          >
                            {o.label}
                          </button>
                        );
                      })}
                      {c.kind === "standards" && !v.standards.length ? (
                        <span className="text-xs text-muted">
                          {t("The subject has no standards yet.")}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              ))}
          </section>
        ))}
      {criteria.length ? (
        <section className="space-y-2">
          <h3 className="font-semibold">{t("Criteria assessed summatively")}</h3>
          {edit ? (
            <div className="flex flex-wrap gap-1.5">
              {criteria.map((c) => {
                const on = crit.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-brand bg-brand text-brand-fg" : "border-border"}`}
                    onClick={() => {
                      setSaved(false);
                      setCrit(on ? crit.filter((x) => x !== c.id) : [...crit, c.id]);
                    }}
                  >
                    {c.code} · {c.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <p>
              {criteria
                .filter((c) => crit.includes(c.id))
                .map((c) => `${c.code} · ${c.name}`)
                .join(", ") || "—"}
            </p>
          )}
        </section>
      ) : null}
      {mb && u.more?.length ? (
        <section className="space-y-2">
          <h3 className="font-semibold">{t("More from ManageBac")}</h3>
          {u.more.map((m) => (
            <div key={m.title} className="space-y-1">
              <p className="text-xs font-semibold">{t(m.title)}</p>
              <p className="whitespace-pre-line">{m.text}</p>
            </div>
          ))}
        </section>
      ) : null}
      {edit ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={async () => {
              const r = await step(`/${u.id}`, {
                revision: u.revision,
                title: title.trim() || u.title,
                weeks: weeks ? Number(weeks) : null,
                answers,
                ...(criteria.length ? { summativeCriteria: crit } : {}),
              });
              setSaved(r.ok);
            }}
          >
            {t("Save the unit")}
          </Button>
          {index > 0 ? (
            <Button
              variant="ghost"
              onClick={() => void step(`/${u.id}`, { revision: u.revision, position: index })}
            >
              {t("Move up")}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            onClick={() => {
              if (window.confirm(t("Delete this unit?"))) void step(`/${u.id}/delete`, {});
            }}
          >
            {t("Delete")}
          </Button>
          {saved ? <span className="text-xs text-success">{t("Saved.")}</span> : null}
        </div>
      ) : null}
      <section className="space-y-2 border-t border-border pt-3">
        <h3 className="font-semibold">{t("Comments")}</h3>
        {u.comments.length === 0 ? (
          <p className="text-xs text-muted">{t("No comment yet.")}</p>
        ) : null}
        {u.comments.map((x) => (
          <p key={x.id} className="rounded-ogc bg-surface-muted px-3 py-2">
            <span className="text-xs font-semibold">{x.byName}</span>{" "}
            <span className="text-xs text-muted">{x.at.slice(0, 10)}</span>
            <br />
            <span className="whitespace-pre-line">{x.body}</span>
          </p>
        ))}
        {v.canComment ? (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await step(`/${u.id}/comments`, { body: comment.trim() });
              if (r.ok) setComment("");
            }}
          >
            <textarea
              className={input}
              rows={2}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <Button type="submit" disabled={!comment.trim()}>
              {t("Comment")}
            </Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
