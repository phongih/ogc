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
import { Button, Card, ErrorState, Spinner } from "../../ui";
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

export function MakeupBoardView({ teachers }: { teachers: TeacherRef[] }) {
  const t = useT();
  const api = useMakeupApi();
  const q = useQuery({
    queryKey: [...api.key, "makeup-board"],
    queryFn: () => api.getBoard(),
  });
  if (q.isLoading) return <Spinner label="Loading make-up lessons" />;
  if (q.isError)
    return <ErrorState message="Could not load make-up lessons." onRetry={() => q.refetch()} />;
  if (!q.data) return null;
  const { items, counts } = q.data;
  return (
    <section aria-label="Make-up lessons" className="space-y-3">
      <h2 className="text-lg font-medium">{t("Make-up lessons")}</h2>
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
        <Card>
          <p className="text-sm">{t("No missed lessons.")}</p>
        </Card>
      ) : (
        <ul className="space-y-2">
          {items.map((i) => (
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

  return (
    <Card className="space-y-2">
      <div data-makeup={item.id} className="flex flex-wrap items-baseline justify-between gap-2">
        <p>
          <span className="font-medium">{item.learnerName}</span>{" "}
          <span className="text-sm text-muted">· {item.className}</span>
          <br />
          <span className="text-sm">
            {t("Missed {unit} · {date} · due {due}", {
              unit: item.unitTitle,
              date: formatCenterDate(item.missedAt, locale),
              due: formatCenterDate(item.dueAt, locale),
            })}
          </span>
        </p>
        <span
          className={`rounded-full border px-2 py-0.5 text-xs ${
            item.overdue
              ? "border-danger text-danger"
              : item.status === "done"
                ? "border-border text-muted"
                : "border-brand text-brand"
          }`}
        >
          {item.overdue ? `${t("Overdue")} · ` : ""}
          {t(MAKEUP_STATUS[item.status])}
        </span>
      </div>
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
          <Button variant="ghost" onClick={() => setMode("book")}>
            {t(item.status === "open" ? "Find a session · {label}" : "Change booking · {label}", { label })}
          </Button>
          {item.booking?.kind === "selfstudy" ? null : (
            <Button variant="ghost" onClick={() => act.mutate(() => api.assignSelfStudy(item.id))}>
              {t("Assign self-study · {label}", { label })}
            </Button>
          )}
          {item.status !== "open" ? null : (
            <Button
              variant="ghost"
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
              {t("Open a make-up session · {label}", { label })}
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
    </Card>
  );
}
