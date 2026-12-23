/*
 * P2 · Make-up lessons (staff). "No learner loses a lesson" (owner, 21/11): every absence in a
 * learner's own class is listed here until the learner attends a make-up — join another class's
 * session of the same unit, or a make-up session opened for everyone missing that unit.
 * Deadline 14 days; overdue items come first.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MakeupItem, MakeupResult, TeacherRef } from "@ogc/contracts";
import {
  centerLocalToIso,
  formatCenterDate,
  formatCenterDateTime,
  isoToCenterLocal,
} from "../../lib/centerTime";
import { Button, ErrorState, Spinner, StatTile, type StatIconName, type StatTone } from "../../ui";
import { MAKEUP_STATUS, bookingText } from "../operations/makeupText";
import { useMakeupApi } from "./makeupApi";
import { useI18n, useT } from "../../i18n";

const REFUSAL: Record<string, string> = {
  not_staff: "Only center staff can arrange make-ups.",
  access_policy: "Your access policy does not allow this here.",
  not_found: "That make-up item no longer exists (the absence may have been corrected).",
  already_done: "Already made up.",
  not_an_option: "That session is not a make-up option for this unit.",
  in_past: "Pick a time in the future (center time).",
  unknown_teacher: "Unknown teacher.",
  nothing_open: "Nobody is still missing this unit.",
  not_self_study: "That make-up is not self-study.",
  not_submitted: "Nothing submitted yet.",
  note_required: "Add a short note.",
  clash: "That teacher is already teaching then:",
};

type Filter = "" | "overdue" | "open" | "booked" | "toConfirm" | "done";
const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

export function MakeupBoardView({ teachers }: { teachers: TeacherRef[] }) {
  const t = useT();
  const api = useMakeupApi();
  const [filter, setFilter] = useState<Filter>("");
  const q = useQuery({
    queryKey: [...api.key, "makeup-board"],
    queryFn: () => api.getBoard(),
  });
  if (q.isLoading) return <Spinner label="Loading make-up lessons" />;
  if (q.isError)
    return <ErrorState message="Could not load make-up lessons." onRetry={() => q.refetch()} />;
  if (!q.data) return null;
  const { items, counts } = q.data;
  const shown = items.filter((i) =>
    !filter
      ? true
      : filter === "overdue"
        ? i.overdue && i.status !== "done"
        : filter === "open"
          ? i.status === "open"
          : filter === "booked"
            ? i.status === "booked"
            : filter === "toConfirm"
              ? i.status === "to_confirm"
              : i.status === "done",
  );
  const tile = (f: Filter, tone: StatTone, icon: StatIconName, label: string, n: number) => (
    <button
      type="button"
      aria-pressed={filter === f}
      onClick={() => setFilter((x) => (x === f ? "" : f))}
      className={`rounded-ogc-lg text-left ${filter === f ? "ring-2 ring-brand" : ""}`}
    >
      <StatTile tone={tone} icon={icon} label={t(label)} value={n} />
    </button>
  );
  return (
    <section aria-label="Make-up lessons" className="space-y-4">
      {/* UI-7 (owner 23/12): tiles that filter, a toned card per missed lesson */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tile("overdue", counts.overdue ? "red" : "green", "clock", "Overdue", counts.overdue)}
        {tile("open", "orange", "pointer", "To arrange", counts.open)}
        {tile("booked", "blue", "book", "Booked", counts.booked)}
        {tile("toConfirm", "purple", "users", "Waiting for teacher", counts.toConfirm)}
        {tile("done", "green", "check", "Made up", counts.done)}
      </div>
      <h2 className="text-lg font-semibold">{t("Make-up lessons")}</h2>
      <p className="text-xs text-muted">
        {t("Every absence stays here until the learner attends a make-up · deadline 14 days.")}{" "}
        <span data-testid="makeup-counts">
          {t("{overdue} overdue · {open} to arrange · {booked} booked · {toConfirm} waiting for teacher · {done} made up", {
            overdue: counts.overdue,
            open: counts.open,
            booked: counts.booked,
            toConfirm: counts.toConfirm,
            done: counts.done,
          })}
        </span>
      </p>
      {items.length === 0 ? (
        <div className="flex items-center gap-3 rounded-ogc-lg border border-border bg-surface p-5 shadow-sm">
          <span className="text-3xl" aria-hidden="true">
            🎉
          </span>
          <div>
            <p className="font-semibold">{t("No missed lessons.")}</p>
            <p className="text-sm text-muted">
              {t("When a learner is marked absent, the lesson appears here until it is made up.")}
            </p>
          </div>
        </div>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted">
          {t("Nothing here.")}{" "}
          <button type="button" className="font-medium text-brand hover:underline" onClick={() => setFilter("")}>
            {t("Show everything")}
          </button>
        </p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {shown.map((i) => (
            <li key={i.id}>
              <MakeupCard item={i} teachers={teachers} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MakeupCard({ item, teachers }: { item: MakeupItem; teachers: TeacherRef[] }) {
  const { t, locale } = useI18n();
  const api = useMakeupApi();
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: (run: () => Promise<MakeupResult>) => run(),
    onSuccess: () => api.onChanged(qc),
  });
  const [mode, setMode] = useState<null | "book" | "open">(null);
  const [choice, setChoice] = useState("");
  const [when, setWhen] = useState("");
  const [teacherId, setTeacherId] = useState(teachers[0]?.id ?? "");
  const options = useQuery({
    queryKey: [...api.key, "makeup-options", item.id],
    queryFn: () => api.listOptions(item.id),
    enabled: mode === "book",
  });
  const label = `${item.learnerName} · ${item.unitTitle}`;

  const tone = item.overdue && item.status !== "done" ? "red" : item.status === "done" ? 3 : item.status === "open" ? 1 : 0;
  return (
    <article
      data-tone={tone}
      className="ogc-tone flex h-full flex-col overflow-hidden rounded-ogc-lg border border-border bg-surface shadow-sm"
    >
      <div
        data-makeup={item.id}
        className="ogc-tone-head relative isolate flex flex-wrap items-center justify-between gap-3 p-4"
      >
        <svg
          className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
          width={120}
          height={120}
          viewBox="0 0 140 140"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.2}
          aria-hidden="true"
        >
          {[20, 34, 48, 62].map((r) => (
            <circle key={r} cx={70} cy={70} r={r} />
          ))}
        </svg>
        <span
          className="ogc-tone-solid inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold"
          aria-hidden="true"
        >
          {initialsOf(item.learnerName)}
        </span>
        <p className="min-w-0 flex-1">
          <span className="font-semibold">{item.learnerName}</span>{" "}
          <span className="text-sm text-muted">· {item.className}</span>
          <br />
          <span className="text-sm">
            {t(
              Date.parse(item.missedAt) > Date.now()
                ? "Will miss {unit} · {date} · due {due}"
                : "Missed {unit} · {date} · due {due}",
              {
                unit: item.unitTitle,
                date: formatCenterDate(item.missedAt, locale),
                due: formatCenterDate(item.dueAt, locale),
              },
            )}
          </span>
          {item.excused ? (
            <span className="ml-1.5 rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-brand-ink">
              📝 {t("Excused")}
            </span>
          ) : null}
        </p>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            item.overdue && item.status !== "done"
              ? "bg-danger-weak text-danger"
              : item.status === "done"
                ? "bg-success-weak text-success-ink"
                : "bg-brand-weak text-brand-ink"
          }`}
        >
          {item.overdue ? `${t("Overdue")} · ` : ""}
          {t(MAKEUP_STATUS[item.status])}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4 pt-3">
      {item.missedMakeup ? (
        <p className="text-sm text-danger">{t("Absent from the booked make-up too — arrange another.")}</p>
      ) : null}
      {item.booking ? (
        <p className="text-sm">
          <span className="text-muted">{t(item.status === "done" ? "Made up:" : "Arranged:")}</span>{" "}
          {bookingText(item, t, locale)}
        </p>
      ) : null}
      {item.status !== "done" && !mode ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={item.status === "open" ? "primary" : "ghost"}
            aria-label={t(item.status === "open" ? "Find a session · {label}" : "Change booking · {label}", { label })}
            onClick={() => setMode("book")}
          >
            {t(item.status === "open" ? "Find a session" : "Change booking")}
          </Button>
          {item.booking?.kind === "selfstudy" ? null : (
            <Button
              variant="ghost"
              aria-label={t("Assign self-study · {label}", { label })}
              onClick={() => act.mutate(() => api.assignSelfStudy(item.id))}
            >
              {t("Assign self-study")}
            </Button>
          )}
          {item.status !== "open" ? null : (
            <Button
              variant="ghost"
              aria-label={t("Open a make-up session · {label}", { label })}
              onClick={() => {
                setWhen(
                  isoToCenterLocal(new Date(Date.now() + 2 * 86_400_000).toISOString()).slice(
                    0,
                    11,
                  ) + "14:00", // mid-afternoon: clear of the seeded 09:00 / 18:00 classes
                );
                setMode("open");
              }}
            >
              {t("Open a make-up session")}
            </Button>
          )}
        </div>
      ) : null}
      {mode === "book" ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate(() => api.book(item.id, choice), {
              onSuccess: (r) => r.ok && setMode(null),
            });
          }}
        >
          {options.isLoading ? (
            <Spinner label="Finding sessions" />
          ) : options.data && options.data.length > 0 ? (
            <label className="text-sm">
              <span className="block text-muted">{t("Same unit, still ahead")}</span>
              <select
                aria-label={`Make-up session for ${label}`}
                className="mt-1 rounded-ogc border border-border bg-surface p-1.5"
                value={choice}
                onChange={(e) => setChoice(e.target.value)}
              >
                <option value="">{t("Choose…")}</option>
                {options.data.map((o) => (
                  <option key={o.sessionId} value={o.sessionId}>
                    {o.kind === "join" ? t("Join {name}", { name: o.className }) : t("Make-up session")} ·{" "}
                    {formatCenterDateTime(o.at, locale)}
                    {o.teacherName ? ` · ${o.teacherName}` : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-sm text-muted">
              {t("No other session teaches {unit} — open a make-up session.", { unit: item.unitTitle })}
            </p>
          )}
          <Button type="submit" disabled={!choice || act.isPending}>
            {t("Book")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode(null)}>
            {t("Back")}
          </Button>
        </form>
      ) : null}
      {mode === "open" ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate(
              () => api.openMakeupSession(item.id, centerLocalToIso(when) ?? "", teacherId),
              {
                onSuccess: (r) => r.ok && setMode(null),
              },
            );
          }}
        >
          <label className="text-sm">
            <span className="block text-muted">{t("When (center time)")}</span>
            <input
              type="datetime-local"
              aria-label={`Make-up time for ${label}`}
              className="mt-1 rounded-ogc border border-border bg-surface p-1.5"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
              required
            />
          </label>
          <label className="text-sm">
            <span className="block text-muted">{t("Teacher")}</span>
            <select
              aria-label={`Make-up teacher for ${label}`}
              className="mt-1 rounded-ogc border border-border bg-surface p-1.5"
              value={teacherId}
              onChange={(e) => setTeacherId(e.target.value)}
            >
              {teachers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={!when || act.isPending}>
            {t("Open and book everyone missing {unit}", { unit: item.unitTitle })}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode(null)}>
            {t("Back")}
          </Button>
        </form>
      ) : null}
      {act.data && !act.data.ok ? (
        <div role="alert" className="text-sm text-danger">
          <p>{t(REFUSAL[act.data.reason] ?? "Could not arrange the make-up.")}</p>
          {act.data.clashes?.length ? (
            <ul className="list-disc pl-5">
              {act.data.clashes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      </div>
    </article>
  );
}
