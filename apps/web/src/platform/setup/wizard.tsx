// Setup wizards (OGC-ADR-051): a step-by-step frame shared by the center and organization wizards.
// The answers are a draft on the server: every change is saved shortly after it is made, and on
// every step change, so the wizard can be closed and resumed on any device.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "../../ui";
import { useT } from "../../i18n";
import { useSession } from "../App";
import { platformApi, type Draft } from "../client";

export type SaveState = "idle" | "saving" | "saved" | "error";

/** A draft: loaded once, edited locally, saved to the server 800 ms after the last change. */
export function useDraft<D extends object>(id: string) {
  const { session } = useSession();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["setup-draft", id],
    queryFn: () => platformApi.draft<D>(session!, id),
    enabled: !!session && !!id,
    // once opened, look again until the server has finished
    refetchInterval: (x) => ((x.state.data as Draft<D> | undefined)?.state === "submitted" ? 5000 : false),
  });
  const [data, setDataState] = useState<D | null>(null);
  const [step, setStepState] = useState(0);
  const [save, setSave] = useState<SaveState>("idle");
  const dirty = useRef(false);
  const latest = useRef<{ data: D | null; step: number }>({ data: null, step: 0 });

  useEffect(() => {
    if (q.data && latest.current.data === null) {
      const d = (q.data.data ?? {}) as D;
      latest.current = { data: d, step: q.data.step };
      setDataState(d);
      setStepState(q.data.step);
    }
  }, [q.data]);

  const flush = useCallback(async () => {
    if (!session || !dirty.current || latest.current.data === null) return;
    dirty.current = false;
    setSave("saving");
    try {
      await platformApi.saveDraft(session, id, latest.current.step, latest.current.data);
      setSave("saved");
    } catch {
      dirty.current = true;
      setSave("error");
    }
  }, [session, id]);

  useEffect(() => {
    if (!dirty.current) return undefined;
    const t = window.setTimeout(() => void flush(), 800);
    return () => window.clearTimeout(t);
  }, [data, step, flush]);

  const setData = useCallback((change: (d: D) => D) => {
    setDataState((prev) => {
      const next = change((prev ?? ({} as D)) as D);
      latest.current = { ...latest.current, data: next };
      dirty.current = true;
      return next;
    });
  }, []);
  const setStep = useCallback((n: number) => {
    latest.current = { ...latest.current, step: n };
    dirty.current = true;
    setStepState(n);
  }, []);
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ["setup-draft", id] }), [qc, id]);

  return { query: q, draft: q.data, data, setData, step, setStep, save, flush, refresh };
}

export interface WizardStep<D> {
  title: string;
  hint?: string;
  /** Why the step cannot be left yet (a translation key), or null. */
  problem?: (d: D) => string | null;
  render: (d: D, set: (change: (d: D) => D) => void) => ReactNode;
}

function SaveBadge({ state }: { state: SaveState }) {
  const t = useT();
  const text = { idle: "", saving: "Saving…", saved: "Draft saved", error: "Not saved — will retry" }[state];
  if (!text) return null;
  return (
    <span role="status" className={`text-xs ${state === "error" ? "text-danger" : "text-muted"}`}>
      {t(text)}
    </span>
  );
}

/**
 * The frame: a numbered stepper, the current step, Back / Next. The last step is the review,
 * whose action (open / submit) the page provides.
 */
export function Wizard<D>({
  steps,
  data,
  setData,
  step,
  setStep,
  save,
  finish,
}: {
  steps: WizardStep<D>[];
  data: D;
  setData: (change: (d: D) => D) => void;
  step: number;
  setStep: (n: number) => void;
  save: SaveState;
  finish: ReactNode;
}) {
  const t = useT();
  const last = steps.length - 1;
  const current = Math.min(Math.max(step, 0), last);
  // a step can be reached when every step before it is complete
  const firstProblem = steps.findIndex((s) => !!s.problem?.(data));
  const reachable = firstProblem === -1 ? last : firstProblem;
  const problem = steps[current]!.problem?.(data) ?? null;
  const heading = useRef<HTMLHeadingElement>(null);
  const go = (n: number) => {
    setStep(n);
    window.requestAnimationFrame(() => heading.current?.focus());
  };

  return (
    <div className="mx-auto max-w-3xl">
      <ol className="mb-5 flex flex-wrap gap-2" aria-label={t("Steps")}>
        {steps.map((s, i) => {
          const done = i < current && !s.problem?.(data);
          const state = i === current ? "current" : done ? "done" : "todo";
          return (
            <li key={s.title} className="shrink-0">
              <button
                type="button"
                disabled={i > reachable}
                aria-current={i === current ? "step" : undefined}
                onClick={() => go(i)}
                className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  state === "current"
                    ? "border-brand bg-brand-weak font-semibold text-fg"
                    : "border-border bg-surface text-muted hover:bg-surface-2"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${
                    state === "done" ? "bg-success text-white" : state === "current" ? "bg-brand text-brand-fg" : "bg-surface-2"
                  }`}
                >
                  {state === "done" ? "✓" : i + 1}
                </span>
                <span className={i === current ? "" : "hidden sm:inline"}>{t(s.title)}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <Card>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted">
              {t("Step {n} of {total}", { n: current + 1, total: steps.length })}
            </p>
            <h2 ref={heading} tabIndex={-1} className="text-xl font-bold focus:outline-none">
              {t(steps[current]!.title)}
            </h2>
            {steps[current]!.hint ? <p className="mt-1 text-sm text-muted">{t(steps[current]!.hint!)}</p> : null}
          </div>
          <SaveBadge state={save} />
        </div>

        {steps[current]!.render(data, setData)}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <Button variant="ghost" type="button" disabled={current === 0} onClick={() => go(current - 1)}>
            {t("Back")}
          </Button>
          {current < last ? (
            <div className="flex flex-wrap items-center gap-3">
              {problem ? <span className="text-sm text-muted">{t(problem)}</span> : null}
              <Button type="button" disabled={!!problem} onClick={() => go(current + 1)}>
                {t("Next")}
              </Button>
            </div>
          ) : (
            finish
          )}
        </div>
      </Card>
    </div>
  );
}

export const inputClass =
  "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-weak";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const t = useT();
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="font-medium">{t(label)}</span>
      {children}
      {hint ? <span className="text-xs text-muted">{t(hint)}</span> : null}
    </label>
  );
}

/** Rooms: name + capacity rows (shared by the center step and the organization's first center). */
export function RoomsEditor({
  rooms,
  onChange,
}: {
  rooms: { name: string; capacity: number }[];
  onChange: (rooms: { name: string; capacity: number }[]) => void;
}) {
  const t = useT();
  const set = (i: number, r: Partial<{ name: string; capacity: number }>) => onChange(rooms.map((x, j) => (j === i ? { ...x, ...r } : x)));
  return (
    <div className="space-y-3">
      {rooms.length === 0 ? <p className="text-sm text-muted">{t("No rooms yet. You can add them now or later.")}</p> : null}
      {rooms.map((r, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="flex-1">
            <Field label="Room name">
              <input className={inputClass} value={r.name} maxLength={40} onChange={(e) => set(i, { name: e.target.value })} />
            </Field>
          </div>
          <div className="w-28">
            <Field label="Seats">
              <input
                className={inputClass}
                type="number"
                inputMode="numeric"
                min={1}
                max={200}
                value={Number.isFinite(r.capacity) ? r.capacity : ""}
                onChange={(e) => set(i, { capacity: Number(e.target.value) })}
              />
            </Field>
          </div>
          <Button variant="ghost" type="button" aria-label={t("Remove room {name}", { name: r.name || String(i + 1) })} onClick={() => onChange(rooms.filter((_, j) => j !== i))}>
            ✕
          </Button>
        </div>
      ))}
      {rooms.length < 20 ? (
        <Button variant="ghost" type="button" onClick={() => onChange([...rooms, { name: t("Room {n}", { n: rooms.length + 1 }), capacity: 12 }])}>
          + {t("Add a room")}
        </Button>
      ) : null}
    </div>
  );
}

/** Problem with a rooms list (a translation key) or null. */
export function roomsProblem(rooms: { name: string; capacity: number }[] | undefined): string | null {
  const rs = rooms ?? [];
  if (rs.some((r) => !r.name.trim())) return "Every room needs a name.";
  if (rs.some((r) => !Number.isInteger(r.capacity) || r.capacity < 1 || r.capacity > 200)) return "Seats must be a whole number from 1 to 200.";
  if (new Set(rs.map((r) => r.name.trim().toLowerCase())).size !== rs.length) return "Two rooms have the same name.";
  return null;
}

/** Problem with a center's basic info (a translation key) or null. */
export function centerInfoProblem(info: { name?: string; phone?: string } | undefined, taken: string[] = []): string | null {
  const name = (info?.name ?? "").trim();
  if (name.length < 2) return "Enter the center's name.";
  if (taken.includes(name.toLowerCase())) return "A center with this name already exists.";
  if (!/^[0-9 +().-]{0,20}$/.test(info?.phone ?? "")) return "The phone number may only contain digits, spaces and + ( ) - .";
  return null;
}

/** The center info fields (shared). */
export function CenterInfoFields({
  info,
  onChange,
}: {
  info: { name?: string; address?: string; phone?: string; hours?: string };
  onChange: (info: { name?: string; address?: string; phone?: string; hours?: string }) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Center name" hint="As learners and parents know it, e.g. Anh Ngữ London — Thủ Đức.">
          <input className={inputClass} value={info.name ?? ""} maxLength={80} autoFocus onChange={(e) => onChange({ ...info, name: e.target.value })} />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label="Address">
          <input className={inputClass} value={info.address ?? ""} maxLength={200} onChange={(e) => onChange({ ...info, address: e.target.value })} />
        </Field>
      </div>
      <Field label="Phone">
        <input className={inputClass} type="tel" inputMode="tel" value={info.phone ?? ""} maxLength={20} onChange={(e) => onChange({ ...info, phone: e.target.value })} />
      </Field>
      <Field label="Opening hours" hint="e.g. Mon–Sat 8:00–21:00">
        <input className={inputClass} value={info.hours ?? ""} maxLength={120} onChange={(e) => onChange({ ...info, hours: e.target.value })} />
      </Field>
    </div>
  );
}

/** One line of the review. */
export function ReviewRow({ label, children }: { label: string; children: ReactNode }) {
  const t = useT();
  return (
    <div className="grid gap-1 border-b border-border py-2 text-sm last:border-0 sm:grid-cols-[12rem_1fr]">
      <dt className="text-muted">{t(label)}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
