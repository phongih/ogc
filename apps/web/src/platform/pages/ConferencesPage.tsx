/*
 * PTC-1 (owner 02/01/2027): parent–teacher conferences. The school side: the list with its
 * numbers, a conference's settings, teachers and slots, the schedule, bookings (check-in, notes
 * shared with the family) and analytics. Families book on their own page (FamilyConferences).
 * Learners see none of it.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ConferenceBooking,
  ConferenceBookingState,
  ConferenceDetail,
  ConferenceEntry,
  ConferenceInvitePreview,
  ConferenceKind,
  ConferenceSlot,
  ConferenceSummary,
} from "@ogc/contracts";
import {
  Breadcrumbs,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  PageHeader,
  ProgressBar,
  Spinner,
  StatTile,
} from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { FamilyConferences } from "./FamilyConferences";
import {
  BOOKING_LABEL,
  BOOKING_TONE,
  ENTRY_LABEL,
  INPUT,
  KIND_LABEL,
  OWNER_LABEL,
  REASON,
  STATE_LABEL,
  STATE_TONE,
  dayLabel,
  toIso,
  vnDate,
  vnTime,
  whenText,
  windowsText,
} from "./conferenceShared";

export function ConferencesPage() {
  const s = useSignedIn();
  return s.role === "guardian" ? <FamilyConferences /> : <SchoolConferences />;
}

function SchoolConferences() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ["conf", "list"], queryFn: () => platformApi.conferences(s) });
  const [creating, setCreating] = useState(false);
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Parent–teacher conferences"
          subtitle="Conferences, teachers' slots and families' bookings. Students do not see this page."
        />
        {v.canCreate && !creating ? (
          <Button onClick={() => setCreating(true)}>+ {t("New conference")}</Button>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("Open now")} value={v.stats.openNow} icon="clock" />
        <StatTile label={t("Total slots")} value={v.stats.slots} icon="chart" />
        <StatTile label={t("Booked")} value={v.stats.booked} icon="users" />
        <StatTile label={t("Filled (%)")} value={`${v.stats.filledPct}%`} icon="check" />
      </div>
      {creating ? (
        <Card>
          <h2 className="mb-3 text-lg font-semibold">{t("New conference")}</h2>
          <SettingsForm
            programmes={v.programmes}
            onCancel={() => setCreating(false)}
            onSaved={(id) => nav(`/conferences/${id}`)}
          />
        </Card>
      ) : null}
      {v.conferences.length === 0 ? (
        <EmptyState
          title="No conferences yet"
          hint={v.canCreate ? "Open one with “New conference”." : "The school has not opened one."}
        />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border">
            {v.conferences.map((c) => (
              <ConferenceRow key={c.id} c={c} locale={locale} />
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function ConferenceRow({ c, locale }: { c: ConferenceSummary; locale: string }) {
  const { t } = useI18n();
  const first = [...c.windows].sort((a, b) => a.start.localeCompare(b.start))[0];
  const last = [...c.windows].sort((a, b) => b.end.localeCompare(a.end))[0];
  return (
    <li>
      <Link
        to={`/conferences/${c.id}`}
        className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 hover:bg-surface-2"
      >
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{c.name}</p>
          <p className="mt-0.5 text-sm text-muted">
            {t(KIND_LABEL[c.kind])}
            {first && last
              ? ` · ${dayLabel(first.start, locale)}${vnDate(first.start) !== vnDate(last.end) ? ` – ${dayLabel(last.end, locale)}` : ""} · ${vnTime(first.start)}–${vnTime(last.end)}`
              : ""}
            {` · ${t("{n} min/slot", { n: c.slotMin })}`}
          </p>
        </div>
        <div className="flex items-center gap-6 text-sm">
          <span className="text-center">
            <span className="block text-lg font-semibold">{c.slots}</span>
            <span className="text-muted">{t("slots")}</span>
          </span>
          <span className="text-center">
            <span className="block text-lg font-semibold">{c.booked}</span>
            <span className="text-muted">{t("booked")}</span>
          </span>
          <span className="flex flex-col items-end gap-1">
            <Chip tone={STATE_TONE[c.state]}>{t(STATE_LABEL[c.state])}</Chip>
            {c.mine ? <Chip tone="accent">{t("You take part")}</Chip> : null}
          </span>
        </div>
      </Link>
    </li>
  );
}

// ── settings ─────────────────────────────────────────────────────────────────────────────────
type WinRow = { date: string; from: string; to: string };
const local = (iso: string | null) => (iso ? `${vnDate(iso)}T${vnTime(iso)}` : "");

function SettingsForm({
  programmes,
  initial,
  onSaved,
  onCancel,
}: {
  programmes: { id: string; name: string }[];
  initial?: ConferenceDetail["conference"];
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<ConferenceKind>(initial?.kind ?? "parent_teacher");
  const [progs, setProgs] = useState<string[]>(
    initial?.programmeIds ?? (programmes.length === 1 ? [programmes[0]!.id] : []),
  );
  const [wins, setWins] = useState<WinRow[]>(
    initial?.windows.map((w) => ({
      date: vnDate(w.start),
      from: vnTime(w.start),
      to: vnTime(w.end),
    })) ?? [{ date: "", from: "08:00", to: "11:30" }],
  );
  const [slotMin, setSlotMin] = useState(initial?.slotMin ?? 15);
  const [bufferMin, setBufferMin] = useState(initial?.bufferMin ?? 5);
  const [opens, setOpens] = useState(local(initial?.opensAt ?? null));
  const [closes, setCloses] = useState(local(initial?.closesAt ?? null));
  const [cap, setCap] = useState(initial?.maxPerLearner ? String(initial.maxPerLearner) : "");
  const [respect, setRespect] = useState(initial?.respectTimetable ?? true);
  const [mail, setMail] = useState(initial?.notifyEmail ?? true);
  const [note, setNote] = useState(initial?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const locked = initial?.locked ?? false;
  const save = async () => {
    setErr("");
    if (!name.trim() || wins.some((w) => !w.date || !w.from || !w.to)) {
      setErr(t("Please check the fields."));
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        kind,
        programmeIds: progs,
        windows: wins.map((w) => ({ start: toIso(w.date, w.from), end: toIso(w.date, w.to) })),
        slotMin,
        bufferMin,
        opensAt: opens ? new Date(`${opens}:00+07:00`).toISOString() : null,
        closesAt: closes ? new Date(`${closes}:00+07:00`).toISOString() : null,
        maxPerLearner: cap ? Number(cap) : null,
        respectTimetable: respect,
        notifyEmail: mail,
        note: note.trim() || null,
      };
      const r = await platformApi.conferencesWrite(s, initial ? `/${initial.id}` : "", body);
      if (!r.ok) {
        setErr(t(REASON[r.reason] ?? "Could not save."));
        return;
      }
      await qc.invalidateQueries({ queryKey: ["conf"] });
      onSaved(initial?.id ?? r.id!);
    } finally {
      setBusy(false);
    }
  };
  const perTeacher = useMemo(() => {
    let n = 0;
    for (const w of wins) {
      if (!w.date || !w.from || !w.to) continue;
      const span = (Date.parse(toIso(w.date, w.to)) - Date.parse(toIso(w.date, w.from))) / 60_000;
      if (span >= slotMin) n += Math.floor((span + bufferMin) / (slotMin + bufferMin));
    }
    return n;
  }, [wins, slotMin, bufferMin]);
  return (
    <div className="space-y-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          {t("Name")}
          <input
            className={INPUT}
            value={name}
            maxLength={120}
            placeholder={t("e.g. Parent–teacher conferences, Semester 1")}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("Kind")}
          <select
            className={INPUT}
            value={kind}
            disabled={locked}
            onChange={(e) => setKind(e.target.value as ConferenceKind)}
          >
            {(["parent_teacher", "three_way"] as const).map((k) => (
              <option key={k} value={k}>
                {t(KIND_LABEL[k])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="space-y-1.5">
        <legend className="mb-1">{t("Programmes invited")}</legend>
        <div className="flex flex-wrap gap-2">
          {programmes.map((p) => (
            <label
              key={p.id}
              className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1"
            >
              <input
                type="checkbox"
                disabled={locked}
                checked={progs.includes(p.id)}
                onChange={(e) =>
                  setProgs(e.target.checked ? [...progs, p.id] : progs.filter((x) => x !== p.id))
                }
              />
              {p.name}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted">{t("None ticked: every programme of the school.")}</p>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="mb-1">{t("Days and times (school time)")}</legend>
        {wins.map((w, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label={t("Date")}
              className={INPUT}
              value={w.date}
              onChange={(e) =>
                setWins(wins.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))
              }
            />
            <input
              type="time"
              aria-label={t("Start time")}
              className={INPUT}
              value={w.from}
              onChange={(e) =>
                setWins(wins.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))
              }
            />
            <span aria-hidden="true">–</span>
            <input
              type="time"
              aria-label={t("End time")}
              className={INPUT}
              value={w.to}
              onChange={(e) =>
                setWins(wins.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))
              }
            />
            {wins.length > 1 ? (
              <button
                type="button"
                className="text-xs text-danger underline"
                onClick={() => setWins(wins.filter((_, j) => j !== i))}
              >
                {t("Remove")}
              </button>
            ) : null}
          </div>
        ))}
        {wins.length < 10 ? (
          <button
            type="button"
            className="text-xs text-brand underline"
            onClick={() =>
              setWins([
                ...wins,
                { date: wins[wins.length - 1]?.date ?? "", from: "13:30", to: "16:30" },
              ])
            }
          >
            + {t("Add a day or time")}
          </button>
        ) : null}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          {t("Minutes per slot")}
          <input
            type="number"
            min={5}
            max={60}
            className={INPUT}
            value={slotMin}
            disabled={locked}
            onChange={(e) => setSlotMin(Number(e.target.value))}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("Break between slots (min)")}
          <input
            type="number"
            min={0}
            max={30}
            className={INPUT}
            value={bufferMin}
            disabled={locked}
            onChange={(e) => setBufferMin(Number(e.target.value))}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("Bookings per student (empty: no limit)")}
          <input
            type="number"
            min={1}
            max={20}
            className={INPUT}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-muted">
        {t("About {n} slots per teacher.", { n: perTeacher })}
        {locked ? ` ${t(REASON.locked!)}` : ""}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          {t("Booking opens")}
          <input
            type="datetime-local"
            className={INPUT}
            value={opens}
            onChange={(e) => setOpens(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("Booking closes")}
          <input
            type="datetime-local"
            className={INPUT}
            value={closes}
            onChange={(e) => setCloses(e.target.value)}
          />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={respect} onChange={(e) => setRespect(e.target.checked)} />
        {t("Skip the times a teacher is teaching (timetable)")}
      </label>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={mail}
          onChange={(e) => setMail(e.target.checked)}
        />
        <span>
          {t("E-mail families")}
          <span className="block text-xs text-muted">
            {t(
              "Confirmation and cancellation of each booking, a reminder the day before, and a note when the teacher sends notes (never the notes themselves).",
            )}
          </span>
        </span>
      </label>
      <label className="flex flex-col gap-1">
        {t("Message to families")}
        <textarea
          className={`${INPUT} min-h-20`}
          maxLength={1000}
          value={note}
          placeholder={t("e.g. Please come 5 minutes early; parking at gate 2.")}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {err ? (
        <p role="alert" className="text-danger">
          {err}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button onClick={save} disabled={busy}>
          {t(initial ? "Save" : "Create")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

// ── one conference ───────────────────────────────────────────────────────────────────────────
type Tab = "overview" | "teachers" | "schedule" | "bookings" | "analytics";
type Act = (
  path: string,
  body: object,
) => Promise<{
  ok: true;
  created?: number;
  removed?: number;
  busy?: number;
  families?: number;
  learners?: number;
  cancelled?: number;
} | null>;

export function ConferencePage() {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const id = useParams<{ id: string }>().id ?? "";
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["conf", "one", id],
    queryFn: () => platformApi.conference(s, id),
  });
  const [tab, setTab] = useState<Tab | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const act: Act = async (path, body) => {
    setMsg(null);
    const r = await platformApi.conferencesWrite(s, path, body);
    await qc.invalidateQueries({ queryKey: ["conf"] });
    if (!r.ok) {
      setMsg({ ok: false, text: t(REASON[r.reason] ?? "Could not save.") });
      return null;
    }
    return r;
  };
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const d = q.data;
  const c = d.conference;
  const tabs: Tab[] = d.access.manage
    ? ["overview", "teachers", "schedule", "bookings", "analytics"]
    : ["schedule", "bookings"];
  const cur = tab && tabs.includes(tab) ? tab : tabs[0]!;
  const TAB_LABEL: Record<Tab, string> = {
    overview: "Overview",
    teachers: "Teachers",
    schedule: d.access.manage || d.access.desk ? "Slots by teacher" : "My conference slots",
    bookings: "Bookings",
    analytics: "Analytics",
  };
  const slot = open ? d.slots.find((x) => x.id === open) : undefined;
  const filled = c.slots ? Math.round((c.booked / c.slots) * 100) : 0;
  return (
    <section className="space-y-5">
      <Breadcrumbs items={[{ label: t("Conferences"), to: "/conferences" }, { label: c.name }]} />
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{c.name}</h1>
          <Chip tone={STATE_TONE[c.state]}>{t(STATE_LABEL[c.state])}</Chip>
          <Chip>{t(KIND_LABEL[c.kind])}</Chip>
        </div>
        <p className="text-sm text-muted">
          {windowsText(c.windows, locale)} · {t("{n} min/slot", { n: c.slotMin })}
        </p>
        {c.opensAt || c.closesAt ? (
          <p className="text-sm text-muted">
            {c.opensAt ? `${t("Booking opens")} ${whenText(c.opensAt, locale)}` : ""}
            {c.opensAt && c.closesAt ? " · " : ""}
            {c.closesAt ? `${t("Booking closes")} ${whenText(c.closesAt, locale)}` : ""}
          </p>
        ) : null}
      </header>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("Teachers")} value={c.teachers} icon="users" />
        <StatTile label={t("Total slots")} value={c.slots} icon="chart" />
        <StatTile label={t("Booked")} value={c.booked} icon="check" />
        <StatTile label={t("Filled (%)")} value={`${filled}%`} icon="clock" />
      </div>
      <div role="tablist" aria-label={t("Conference")} className="flex flex-wrap gap-2">
        {tabs.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={cur === k}
            onClick={() => setTab(k)}
            className={`rounded-full border px-4 py-1.5 text-sm ${
              cur === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {t(TAB_LABEL[k])}
          </button>
        ))}
      </div>
      {msg ? (
        <p
          role={msg.ok ? "status" : "alert"}
          className={msg.ok ? "text-success-ink" : "text-danger"}
        >
          {msg.text}
        </p>
      ) : null}
      {cur === "overview" ? <OverviewTab d={d} act={act} /> : null}
      {cur === "teachers" ? (
        <TeachersTab d={d} act={act} onDone={(text) => setMsg({ ok: true, text })} />
      ) : null}
      {cur === "schedule" ? <ScheduleTab d={d} act={act} onOpen={setOpen} /> : null}
      {cur === "bookings" ? <BookingsTab d={d} act={act} onOpen={setOpen} /> : null}
      {cur === "analytics" && d.analytics ? <AnalyticsTab d={d} /> : null}
      {slot ? <SlotDrawer d={d} slot={slot} act={act} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

function OverviewTab({ d, act }: { d: ConferenceDetail; act: Act }) {
  const { t, locale } = useI18n();
  const c = d.conference;
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const moves: { to: string; label: string; ghost?: boolean }[] =
    c.state === "draft"
      ? [{ to: "open", label: "Open booking" }]
      : c.state === "open"
        ? [
            { to: "closed", label: "Close booking" },
            { to: "completed", label: "Mark completed", ghost: true },
          ]
        : c.state === "closed"
          ? [
              { to: "open", label: "Reopen booking" },
              { to: "completed", label: "Mark completed", ghost: true },
            ]
          : [];
  const live = c.state !== "completed" && c.state !== "cancelled";
  if (editing)
    return (
      <Card>
        <SettingsForm
          programmes={d.programmes}
          initial={c}
          onCancel={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      </Card>
    );
  const progNames = c.programmeIds.length
    ? d.programmes
        .filter((p) => c.programmeIds.includes(p.id))
        .map((p) => p.name)
        .join(", ")
    : t("Every programme");
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <Card>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted">{t("Kind")}</dt>
          <dd>{t(KIND_LABEL[c.kind])}</dd>
          <dt className="text-muted">{t("Programmes invited")}</dt>
          <dd>{progNames}</dd>
          <dt className="text-muted">{t("Days and times (school time)")}</dt>
          <dd>{windowsText(c.windows, locale)}</dd>
          <dt className="text-muted">{t("Slots")}</dt>
          <dd>
            {t("{n} min/slot", { n: c.slotMin })}
            {c.bufferMin ? ` · ${t("{n} min break", { n: c.bufferMin })}` : ""}
            {c.respectTimetable ? ` · ${t("teachers' lessons skipped")}` : ""}
          </dd>
          <dt className="text-muted">{t("Bookings per student")}</dt>
          <dd>{c.maxPerLearner ?? t("No limit")}</dd>
          <dt className="text-muted">{t("Message to families")}</dt>
          <dd className="whitespace-pre-line">{c.note || "—"}</dd>
        </dl>
        {live ? (
          <Button variant="ghost" className="mt-4" onClick={() => setEditing(true)}>
            {t("Edit settings")}
          </Button>
        ) : null}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">{t("Status")}</h2>
        <p className="text-sm text-muted">
          {t(
            c.state === "draft"
              ? "Families do not see a draft. Add teachers, generate slots, then open booking."
              : c.state === "open"
                ? "Families of the invited students can book now (within the booking window)."
                : c.state === "closed"
                  ? "Families can no longer book; the school can still book for them."
                  : c.state === "completed"
                    ? "The conference is over. Notes stay with the bookings."
                    : "The conference was cancelled; its bookings were cancelled.",
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {moves.map((m) => (
            <Button
              key={m.to}
              variant={m.ghost ? "ghost" : "primary"}
              onClick={() => act(`/${c.id}/state`, { state: m.to })}
            >
              {t(m.label)}
            </Button>
          ))}
        </div>
        {live ? (
          confirm ? (
            <div className="space-y-2 rounded-ogc bg-danger-weak p-3 text-sm">
              <p>{t("Cancel the conference and every booking in it?")}</p>
              <div className="flex gap-2">
                <Button onClick={() => act(`/${c.id}/state`, { state: "cancelled" })}>
                  {t("Yes, cancel it")}
                </Button>
                <Button variant="ghost" onClick={() => setConfirm(false)}>
                  {t("Keep it")}
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="text-sm text-danger underline"
              onClick={() => setConfirm(true)}
            >
              {t("Cancel conference")}
            </button>
          )
        ) : null}
      </Card>
      {d.mail ? <MailCard d={d} act={act} /> : null}
    </div>
  );
}

/** PTC-2: e-mails to families — invite those without a booking; what was sent */
function MailCard({ d, act }: { d: ConferenceDetail; act: Act }) {
  const { t, locale } = useI18n();
  const c = d.conference;
  const m = d.mail!;
  const s = useSignedIn();
  const [done, setDone] = useState<string>("");
  const [ask, setAsk] = useState<ConferenceInvitePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = d.analytics ? d.analytics.learners - d.analytics.withBooking : null;
  const recent = c.invitedAt ? Date.now() - Date.parse(c.invitedAt) < 12 * 3_600_000 : false;
  return (
    <Card className="space-y-3 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("E-mail to families")}</h2>
        <Chip tone={c.notifyEmail ? "success" : "plain"}>{t(c.notifyEmail ? "On" : "Off")}</Chip>
      </div>
      {!c.notifyEmail ? (
        <p className="text-sm text-muted">
          {t("E-mails are off for this conference. Turn them on in Edit settings.")}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">
            {t(
              "Families get a confirmation and cancellation of each booking, a reminder the day before, and a note when the teacher sends notes. Each verified parent is written to at their sign-in e-mail.",
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              disabled={c.state !== "open" || recent || waiting === 0 || !!ask || busy}
              onClick={async () => {
                setDone("");
                setBusy(true);
                try {
                  setAsk(await platformApi.conferenceInvitePreview(s, c.id));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("E-mail families without a booking")}
            </Button>
            <span className="text-xs text-muted">
              {c.state !== "open"
                ? t("Open booking first.")
                : waiting !== null
                  ? t("{n} students have no booking yet.", { n: waiting })
                  : ""}
              {c.invitedAt
                ? ` · ${t("Last invited")} ${whenText(c.invitedAt, locale)}${recent ? ` · ${t("again after 12 hours")}` : ""}`
                : ""}
            </span>
          </div>
          {ask ? (
            <div
              role="alertdialog"
              aria-label={t("E-mail families without a booking")}
              className="space-y-2 rounded-ogc border border-amber/40 bg-amber-weak p-3 text-sm"
            >
              {ask.blocked ? (
                <p>{t(REASON[ask.blocked] ?? "That step is not possible now.")}</p>
              ) : ask.families === 0 ? (
                <p>{t(REASON.nobody_to_invite!)}</p>
              ) : (
                <>
                  <p className="font-semibold">
                    {t("Send invitations to {a} families ({b} students) now?", {
                      a: ask.families,
                      b: ask.learners,
                    })}
                  </p>
                  <p className="text-muted">
                    {t(
                      "They go out within about 5 minutes. Until then you can still take them back; once sent, they cannot be recalled.",
                    )}
                    {ask.noParent
                      ? ` ${t("{n} students have no linked parent and get nothing.", { n: ask.noParent })}`
                      : ""}
                  </p>
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {!ask.blocked && ask.families > 0 ? (
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const r = await act(`/${c.id}/invite`, {});
                        setAsk(null);
                        if (r)
                          setDone(
                            t("Invitations queued for {a} families ({b} students).", {
                              a: r.families ?? 0,
                              b: r.learners ?? 0,
                            }),
                          );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {t("Send now")}
                  </Button>
                ) : null}
                <Button variant="ghost" onClick={() => setAsk(null)}>
                  {t(!ask.blocked && ask.families > 0 ? "Don't send" : "Close")}
                </Button>
              </div>
            </div>
          ) : null}
          {m.invitesQueued ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>{t("{n} invitations are waiting to go out.", { n: m.invitesQueued })}</span>
              <Button
                variant="ghost"
                className="px-4 py-1.5 text-danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await act(`/${c.id}/invite/cancel`, {});
                    if (r)
                      setDone(
                        t("{n} invitations taken back; none of them was sent.", {
                          n: r.cancelled ?? 0,
                        }),
                      );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t("Take back invitations not sent yet")}
              </Button>
            </div>
          ) : null}
          {done ? (
            <p role="status" className="text-sm text-success-ink">
              {done}
            </p>
          ) : null}
        </>
      )}
      <ul className="flex flex-wrap gap-2 text-sm">
        <li>
          <Chip>
            {t("Sent")}: {m.sent}
          </Chip>
        </li>
        <li>
          <Chip>
            {t("Waiting")}: {m.queued}
          </Chip>
        </li>
        {m.noAddress ? (
          <li>
            <Chip tone="warn">
              {t("No e-mail address")}: {m.noAddress}
            </Chip>
          </li>
        ) : null}
        {m.failed ? (
          <li>
            <Chip tone="danger">
              {t("Failed")}: {m.failed}
            </Chip>
          </li>
        ) : null}
      </ul>
      <p className="text-xs text-muted">
        {t(
          "Not sent on purpose (booked in the meantime, cancelled, no address) counts as skipped: {n}.",
          { n: m.skipped },
        )}
      </p>
    </Card>
  );
}

function PlaceEditor({
  conferenceId,
  row,
  act,
}: {
  conferenceId: string;
  row: ConferenceDetail["teachers"][number];
  act: Act;
}) {
  const { t } = useI18n();
  const [room, setRoom] = useState(row.room ?? "");
  const [url, setUrl] = useState(row.meetingUrl ?? "");
  const [saved, setSaved] = useState(false);
  useEffect(() => setSaved(false), [room, url]);
  const dirty = room !== (row.room ?? "") || url !== (row.meetingUrl ?? "");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        className={`${INPUT} w-28`}
        aria-label={t("Room")}
        placeholder={t("Room")}
        maxLength={80}
        value={room}
        onChange={(e) => setRoom(e.target.value)}
      />
      <input
        className={`${INPUT} min-w-0 flex-1 sm:w-64`}
        aria-label={t("Online link (https)")}
        placeholder="https://meet…"
        maxLength={500}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      {dirty ? (
        <Button
          variant="ghost"
          className="px-3 py-1.5"
          onClick={async () => {
            const r = await act(`/${conferenceId}/teachers/${encodeURIComponent(row.teacherId)}`, {
              room: room.trim() || null,
              meetingUrl: url.trim() || null,
            });
            if (r) setSaved(true);
          }}
        >
          {t("Save")}
        </Button>
      ) : saved ? (
        <span className="text-xs text-success-ink">{t("Saved")}</span>
      ) : null}
    </div>
  );
}

function TeachersTab({
  d,
  act,
  onDone,
}: {
  d: ConferenceDetail;
  act: Act;
  onDone: (text: string) => void;
}) {
  const { t } = useI18n();
  const c = d.conference;
  const [pick, setPick] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const [onlyTheirs, setOnlyTheirs] = useState(true);
  const live = c.state !== "completed" && c.state !== "cancelled";
  const list = d.candidates.filter(
    (x) =>
      (!onlyTheirs || x.what) &&
      (!find.trim() || x.name.toLowerCase().includes(find.trim().toLowerCase())),
  );
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            {t("Teachers taking part ({n})", { n: d.teachers.length })}
          </h2>
          {live && d.teachers.length ? (
            <Button
              onClick={async () => {
                const r = await act(`/${c.id}/generate`, {});
                if (r)
                  onDone(
                    t("Slots: {a} created, {b} removed, {c} skipped for lessons.", {
                      a: r.created ?? 0,
                      b: r.removed ?? 0,
                      c: r.busy ?? 0,
                    }),
                  );
              }}
            >
              {t("Generate slots")}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted">
          {t(
            "Generating again is safe: booked slots stay; times that clash with a teacher's lessons or their other conferences are skipped.",
          )}
        </p>
        {d.teachers.length === 0 ? (
          <p className="text-sm text-muted">{t("No teachers yet — add them below.")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {d.teachers.map((row) => (
              <li key={row.teacherId} className="flex flex-wrap items-center gap-3 py-3">
                <div className="w-40 min-w-0">
                  <p className="truncate font-medium">{row.name}</p>
                  <p className="text-xs text-muted">
                    {t("{a} slots · {b} booked", { a: row.slots, b: row.booked })}
                    {row.blocked ? ` · ${t("{n} blocked", { n: row.blocked })}` : ""}
                  </p>
                </div>
                <div className="min-w-0 flex-1">
                  <PlaceEditor conferenceId={c.id} row={row} act={act} />
                </div>
                {live && row.booked === 0 ? (
                  <button
                    type="button"
                    className="text-xs text-danger underline"
                    onClick={() => act(`/${c.id}/teachers`, { remove: [row.teacherId] })}
                  >
                    {t("Remove")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {live ? (
        <Card className="space-y-3">
          <h2 className="font-semibold">{t("Add teachers")}</h2>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <input
              className={`${INPUT} min-w-56`}
              placeholder={t("Type a name…")}
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={onlyTheirs}
                onChange={(e) => setOnlyTheirs(e.target.checked)}
              />
              {t("Only the invited students' teachers")}
            </label>
            {list.length ? (
              <button
                type="button"
                className="text-xs text-brand underline"
                onClick={() => setPick([...new Set([...pick, ...list.map((x) => x.id)])])}
              >
                {t("Select all shown")}
              </button>
            ) : null}
          </div>
          <ul className="grid max-h-72 gap-1 overflow-y-auto sm:grid-cols-2">
            {list.map((x) => (
              <li key={x.id}>
                <label className="flex items-start gap-2 rounded-ogc px-2 py-1.5 text-sm hover:bg-surface-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={pick.includes(x.id)}
                    onChange={(e) =>
                      setPick(e.target.checked ? [...pick, x.id] : pick.filter((p) => p !== x.id))
                    }
                  />
                  <span>
                    <span className="font-medium">{x.name}</span>
                    {x.what ? (
                      <span className="block text-xs text-muted">
                        {x.what.replace("Homeroom", t("Homeroom"))}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button
            disabled={!pick.length}
            onClick={async () => {
              if (await act(`/${c.id}/teachers`, { add: pick })) setPick([]);
            }}
          >
            {t("Add {n} teachers", { n: pick.length })}
          </Button>
        </Card>
      ) : null}
    </div>
  );
}

function slotTone(sl: ConferenceSlot): string {
  if (sl.state === "blocked" && !sl.booking)
    return "border-dashed border-border bg-surface-2 text-muted line-through";
  if (!sl.booking) return "border-success/50 bg-surface text-fg hover:bg-success-weak";
  const st: ConferenceBookingState = sl.booking.state;
  return st === "completed"
    ? "border-transparent bg-success-weak text-success-ink"
    : st === "checked_in"
      ? "border-transparent bg-amber-weak text-amber-ink"
      : st === "no_show"
        ? "border-transparent bg-danger-weak text-danger"
        : "border-transparent bg-brand-weak text-brand-ink";
}

function ScheduleTab({
  d,
  act,
  onOpen,
}: {
  d: ConferenceDetail;
  act: Act;
  onOpen: (slotId: string) => void;
}) {
  const { t, locale } = useI18n();
  const days = [...new Set(d.slots.map((x) => vnDate(x.start)))].sort();
  const [day, setDay] = useState("");
  const [who, setWho] = useState("");
  const curDay = days.includes(day) ? day : (days[0] ?? "");
  const mine = d.access.teacherId
    ? d.teachers.find((x) => x.teacherId === d.access.teacherId)
    : null;
  const rows = d.teachers.filter(
    (x) =>
      (d.access.manage || d.access.desk || x.teacherId === d.access.teacherId) &&
      (!who || x.teacherId === who),
  );
  return (
    <div className="space-y-4">
      {mine && !d.access.manage ? (
        <Card className="space-y-2">
          <h2 className="font-semibold">{t("My room and online link")}</h2>
          <PlaceEditor conferenceId={d.conference.id} row={mine} act={act} />
        </Card>
      ) : null}
      {d.slots.length === 0 ? (
        <EmptyState
          title="No slots yet"
          hint={
            d.access.manage ? "Add teachers and generate slots on the Teachers tab." : undefined
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {days.length > 1
              ? days.map((x) => (
                  <button
                    key={x}
                    type="button"
                    onClick={() => setDay(x)}
                    className={`rounded-full px-3 py-1 text-sm ${curDay === x ? "bg-brand text-white" : "bg-surface-2 text-muted"}`}
                  >
                    {dayLabel(`${x}T05:00:00Z`, locale)}
                  </button>
                ))
              : null}
            {rows.length > 1 || who ? (
              <select
                className={`${INPUT} ml-auto`}
                aria-label={t("Teacher")}
                value={who}
                onChange={(e) => setWho(e.target.value)}
              >
                <option value="">{t("All teachers")}</option>
                {d.teachers.map((x) => (
                  <option key={x.teacherId} value={x.teacherId}>
                    {x.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
          <Legend />
          <div className="space-y-3">
            {rows.map((x) => {
              const sl = d.slots.filter(
                (y) => y.teacherId === x.teacherId && vnDate(y.start) === curDay,
              );
              return (
                <Card key={x.teacherId} className="p-4">
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold">{x.name}</p>
                    <p className="text-xs text-muted">
                      {[x.room, x.meetingUrl ? t("online") : null].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  {sl.length === 0 ? (
                    <p className="text-sm text-muted">{t("No slots this day.")}</p>
                  ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
                      {sl.map((y) => (
                        <button
                          key={y.id}
                          type="button"
                          onClick={() => onOpen(y.id)}
                          className={`rounded-ogc border px-2 py-1.5 text-left text-xs transition ${slotTone(y)}`}
                        >
                          <span className="block font-semibold">{vnTime(y.start)}</span>
                          <span className="block truncate">
                            {y.booking
                              ? y.booking.learnerName
                              : y.state === "blocked"
                                ? t("Blocked")
                                : t("Free slot")}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function Legend() {
  const { t } = useI18n();
  const items: [string, string][] = [
    ["border-success/50 bg-surface", "Free slot"],
    ["bg-brand-weak", "Booked"],
    ["bg-amber-weak", "Checked in"],
    ["bg-success-weak", "Met"],
    ["bg-danger-weak", "No-show"],
    ["border-dashed bg-surface-2", "Blocked"],
  ];
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-muted">
      {items.map(([cls, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span className={`inline-block h-3 w-3 rounded border border-border ${cls}`} />
          {t(label)}
        </li>
      ))}
    </ul>
  );
}

function BookingsTab({
  d,
  act,
  onOpen,
}: {
  d: ConferenceDetail;
  act: Act;
  onOpen: (slotId: string) => void;
}) {
  const { t, locale } = useI18n();
  const [st, setSt] = useState<ConferenceBookingState | "">("");
  const [find, setFind] = useState("");
  const all = d.slots.flatMap((x) => (x.booking ? [x.booking] : []));
  const needle = find.trim().toLowerCase();
  const list = all.filter(
    (b) =>
      (!st || b.state === st) &&
      (!needle ||
        b.learnerName.toLowerCase().includes(needle) ||
        b.teacherName.toLowerCase().includes(needle) ||
        (b.homeroom ?? "").toLowerCase().includes(needle)),
  );
  const count = (k: ConferenceBookingState) => all.filter((b) => b.state === k).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {(["", "booked", "checked_in", "completed", "no_show"] as const).map((k) => (
          <button
            key={k || "all"}
            type="button"
            onClick={() => setSt(k)}
            className={`rounded-full px-3 py-1 text-sm ${st === k ? "bg-brand text-white" : "bg-surface-2 text-muted"}`}
          >
            {k ? `${t(BOOKING_LABEL[k])} (${count(k)})` : `${t("All")} (${all.length})`}
          </button>
        ))}
        <input
          className={`${INPUT} ml-auto min-w-48`}
          placeholder={t("Student, teacher or class…")}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      </div>
      {list.length === 0 ? (
        <EmptyState title="No bookings" />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2">{t("Time")}</th>
                <th className="px-4 py-2">{t("Student")}</th>
                <th className="px-4 py-2">{t("Teacher")}</th>
                <th className="px-4 py-2">{t("How")}</th>
                <th className="px-4 py-2">{t("Status")}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.map((b) => (
                <tr key={b.id} className="hover:bg-surface-2">
                  <td className="whitespace-nowrap px-4 py-2">
                    {dayLabel(b.start, locale)} <b>{vnTime(b.start)}</b>
                  </td>
                  <td className="px-4 py-2">
                    <button
                      type="button"
                      className="text-left font-medium underline-offset-2 hover:underline"
                      onClick={() => onOpen(b.slotId)}
                    >
                      {b.learnerName}
                    </button>
                    {b.homeroom ? (
                      <span className="ml-1 text-xs text-muted">{b.homeroom}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2">{b.teacherName}</td>
                  <td className="px-4 py-2 text-xs text-muted">
                    {t(b.mode === "online" ? "Online" : "In person")} ·{" "}
                    {t(CHANNEL_LABEL[b.channel])}
                  </td>
                  <td className="px-4 py-2">
                    <Chip tone={BOOKING_TONE[b.state]}>{t(BOOKING_LABEL[b.state])}</Chip>
                  </td>
                  <td className="px-4 py-2 text-right">
                    {b.state === "booked" ? (
                      <Button
                        variant="ghost"
                        className="px-3 py-1"
                        onClick={() => act(`/bookings/${b.id}`, { action: "check_in" })}
                      >
                        {t("Check in")}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

const CHANNEL_LABEL: Record<ConferenceBooking["channel"], string> = {
  web: "Web",
  miniapp: "Zalo Mini App",
  staff: "By the school",
};

function AnalyticsTab({ d }: { d: ConferenceDetail }) {
  const { t } = useI18n();
  const a = d.analytics!;
  const pct = a.learners ? Math.round((a.withBooking / a.learners) * 100) : 0;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("Students invited")} value={a.learners} icon="users" />
        <StatTile
          label={t("With a booking")}
          value={`${a.withBooking}`}
          hint={`${pct}%`}
          icon="check"
        />
        <StatTile label={t("Met")} value={a.byState.completed} icon="star" />
        <StatTile label={t("No-show")} value={a.byState.no_show} icon="clock" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="font-semibold">{t("By homeroom")}</h2>
          <ul className="space-y-2 text-sm">
            {a.byHomeroom.map((h) => {
              const p = h.learners ? Math.round((h.withBooking / h.learners) * 100) : 0;
              return (
                <li key={h.homeroom ?? "-"}>
                  <div className="flex justify-between">
                    <span>{h.homeroom ?? t("No homeroom")}</span>
                    <span className="text-muted">
                      {h.withBooking}/{h.learners} · {p}%
                    </span>
                  </div>
                  <ProgressBar pct={p} label={`${h.homeroom ?? ""} ${p}%`} />
                </li>
              );
            })}
          </ul>
          <h2 className="pt-2 font-semibold">{t("How families booked")}</h2>
          <ul className="flex flex-wrap gap-2 text-sm">
            {(["web", "miniapp", "staff"] as const).map((k) => (
              <li key={k}>
                <Chip>
                  {t(CHANNEL_LABEL[k])}: {a.byChannel[k]}
                </Chip>
              </li>
            ))}
            <li>
              <Chip>
                {t("Cancelled")}: {a.byState.cancelled}
              </Chip>
            </li>
          </ul>
        </Card>
        <Card className="space-y-2">
          <h2 className="font-semibold">
            {t("Students without a booking ({n})", { n: a.notBooked.length })}
          </h2>
          {a.notBooked.length === 0 ? (
            <p className="text-sm text-muted">{t("Every invited student has a booking.")}</p>
          ) : (
            <ul className="max-h-96 divide-y divide-border overflow-y-auto text-sm">
              {a.notBooked.map((l) => (
                <li key={l.learnerId} className="flex justify-between py-1.5">
                  <span>{l.name}</span>
                  <span className="text-muted">{l.homeroom ?? ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

// ── a slot or booking, in a side panel ───────────────────────────────────────────────────────
function Drawer({
  title,
  onClose,
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label={t("Close")}
        className="absolute inset-0 bg-black/30"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        className="relative flex h-full w-full max-w-md flex-col overflow-y-auto bg-surface p-5 shadow-xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">{title}</div>
          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="rounded-full px-2 text-xl leading-none text-muted hover:bg-surface-2"
          >
            ×
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}

function SlotDrawer({
  d,
  slot,
  act,
  onClose,
}: {
  d: ConferenceDetail;
  slot: ConferenceSlot;
  act: Act;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const teacher = d.teachers.find((x) => x.teacherId === slot.teacherId);
  const own = d.access.manage || d.access.teacherId === slot.teacherId;
  const [reason, setReason] = useState("");
  const live = d.conference.state === "open" || d.conference.state === "closed";
  return (
    <Drawer
      onClose={onClose}
      title={
        <>
          <p className="text-sm text-muted">{teacher?.name}</p>
          <h2 className="text-lg font-semibold">
            {dayLabel(slot.start, locale)} · {vnTime(slot.start)}–{vnTime(slot.end)}
          </h2>
        </>
      }
    >
      {slot.booking ? (
        <BookingPanel d={d} b={slot.booking} act={act} />
      ) : slot.state === "blocked" ? (
        <div className="space-y-3 text-sm">
          <p>
            {t("Blocked")}
            {slot.blockedReason ? `: ${slot.blockedReason}` : ""}
          </p>
          {own ? (
            <Button onClick={() => act(`/slots/${slot.id}`, { action: "open" })}>
              {t("Open this slot")}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-5 text-sm">
          {live && (d.access.manage || d.access.desk || own) ? (
            <BookFor d={d} slot={slot} act={act} />
          ) : null}
          {own ? (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="font-medium">{t("Not available at this time?")}</p>
              <input
                className={`${INPUT} w-full`}
                placeholder={t("Reason (optional)")}
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <Button
                variant="ghost"
                onClick={() =>
                  act(`/slots/${slot.id}`, {
                    action: "block",
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  })
                }
              >
                {t("Block this slot")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}

function BookFor({ d, slot, act }: { d: ConferenceDetail; slot: ConferenceSlot; act: Act }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [find, setFind] = useState("");
  const [who, setWho] = useState("");
  const [mode, setMode] = useState<"in_person" | "online">("in_person");
  const teacher = d.teachers.find((x) => x.teacherId === slot.teacherId);
  const q = useQuery({
    queryKey: ["conf", "eligible", d.conference.id, slot.teacherId, find],
    queryFn: () => platformApi.conferenceEligible(s, d.conference.id, slot.teacherId, find),
  });
  return (
    <div className="space-y-2">
      <p className="font-medium">{t("Book for a family")}</p>
      <input
        className={`${INPUT} w-full`}
        placeholder={t("Student or class…")}
        value={find}
        onChange={(e) => setFind(e.target.value)}
      />
      <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-ogc border border-border">
        {(q.data ?? []).map((l) => (
          <li key={l.learnerId}>
            <label
              className={`flex items-center gap-2 px-3 py-1.5 ${l.booked ? "text-muted" : "hover:bg-surface-2"}`}
            >
              <input
                type="radio"
                name="learner"
                disabled={l.booked}
                checked={who === l.learnerId}
                onChange={() => setWho(l.learnerId)}
              />
              <span className="flex-1">{l.name}</span>
              <span className="text-xs text-muted">
                {l.booked ? t("already booked") : (l.homeroom ?? "")}
              </span>
            </label>
          </li>
        ))}
        {q.data && q.data.length === 0 ? (
          <li className="px-3 py-2 text-muted">{t("No students found.")}</li>
        ) : null}
      </ul>
      {teacher?.meetingUrl ? (
        <div className="flex gap-4">
          {(["in_person", "online"] as const).map((m) => (
            <label key={m} className="flex items-center gap-1.5">
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />
              {t(m === "online" ? "Online" : "In person")}
            </label>
          ))}
        </div>
      ) : null}
      <Button
        disabled={!who}
        onClick={() => act(`/${d.conference.id}/book`, { slotId: slot.id, learnerId: who, mode })}
      >
        {t("Book this time")}
      </Button>
    </div>
  );
}

function BookingPanel({ d, b, act }: { d: ConferenceDetail; b: ConferenceBooking; act: Act }) {
  const { t, locale } = useI18n();
  const teacherSide = d.access.manage || d.access.teacherId === b.teacherId;
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-base font-semibold">{b.learnerName}</p>
          {b.homeroom ? <Chip>{b.homeroom}</Chip> : null}
          <Chip tone={BOOKING_TONE[b.state]}>{t(BOOKING_LABEL[b.state])}</Chip>
        </div>
        <p className="mt-1 text-muted">
          {t(b.mode === "online" ? "Online" : "In person")}
          {b.room ? ` · ${b.room}` : ""} ·{" "}
          {t("booked by {who} ({how})", { who: b.bookedBy, how: t(CHANNEL_LABEL[b.channel]) })}
        </p>
        {b.meetingUrl ? (
          <a className="text-brand underline" href={b.meetingUrl} target="_blank" rel="noreferrer">
            {t("Online meeting link")}
          </a>
        ) : null}
        {b.checkedInAt ? (
          <p className="text-muted">
            {t("Checked in")} {whenText(b.checkedInAt, locale)}
          </p>
        ) : null}
      </div>
      {b.question ? (
        <div className="rounded-ogc bg-surface-2 p-3">
          <p className="text-xs font-medium text-muted">{t("The family's question")}</p>
          <p className="whitespace-pre-line">{b.question}</p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {b.state === "booked" ? (
          <Button onClick={() => act(`/bookings/${b.id}`, { action: "check_in" })}>
            {t("Check in")}
          </Button>
        ) : null}
        {teacherSide && (b.state === "booked" || b.state === "checked_in") ? (
          <Button variant="ghost" onClick={() => act(`/bookings/${b.id}`, { action: "complete" })}>
            {t("Mark met")}
          </Button>
        ) : null}
        {teacherSide && b.state === "booked" ? (
          <Button variant="ghost" onClick={() => act(`/bookings/${b.id}`, { action: "no_show" })}>
            {t("No-show")}
          </Button>
        ) : null}
        {teacherSide && b.state !== "booked" ? (
          <Button variant="ghost" onClick={() => act(`/bookings/${b.id}`, { action: "reopen" })}>
            {t("Undo")}
          </Button>
        ) : null}
      </div>
      {b.state === "booked" ? (
        cancelling ? (
          <div className="space-y-2 rounded-ogc bg-danger-weak p-3">
            <input
              className={`${INPUT} w-full`}
              placeholder={t("Reason (optional)")}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="flex gap-2">
              <Button
                onClick={() =>
                  act(`/bookings/${b.id}`, {
                    action: "cancel",
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  })
                }
              >
                {t("Cancel booking")}
              </Button>
              <Button variant="ghost" onClick={() => setCancelling(false)}>
                {t("Keep it")}
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="text-danger underline"
            onClick={() => setCancelling(true)}
          >
            {t("Cancel booking")}
          </button>
        )
      ) : null}
      {b.entries ? <Entries b={b} act={act} /> : null}
    </div>
  );
}

function Entries({ b, act }: { b: ConferenceBooking; act: Act }) {
  const { t, locale } = useI18n();
  const [kind, setKind] = useState<ConferenceEntry["kind"]>("note");
  const [body, setBody] = useState("");
  const [shared, setShared] = useState(false);
  const [owner, setOwner] = useState<"school" | "family" | "learner">("family");
  const [due, setDue] = useState("");
  const list = b.entries ?? [];
  const anyShared = list.some((e) => e.shared);
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <h3 className="font-semibold">{t("Notes and actions")}</h3>
      <p className="text-xs text-muted">
        {t(
          "Only this booking's teacher and the conference's managers see these. The family sees the ones marked “shared” once you send them.",
        )}
      </p>
      <ul className="space-y-2">
        {list.map((e) => (
          <li key={e.id} className="rounded-ogc border border-border p-3">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
              <Chip tone={e.kind === "action" ? "accent" : "plain"}>{t(ENTRY_LABEL[e.kind])}</Chip>
              {e.kind === "action" && e.owner ? (
                <span className="text-muted">
                  {t(OWNER_LABEL[e.owner])}
                  {e.dueOn ? ` · ${t("due")} ${dayLabel(`${e.dueOn}T05:00:00Z`, locale)}` : ""}
                </span>
              ) : null}
              <button
                type="button"
                aria-pressed={e.shared}
                className={`ml-auto rounded-full px-2 py-0.5 ${e.shared ? "bg-success-weak text-success-ink" : "bg-surface-2 text-muted"}`}
                onClick={() => act(`/entries/${e.id}`, { shared: !e.shared })}
              >
                {t(e.shared ? "Shared with family" : "School only")}
              </button>
            </div>
            <p className={`whitespace-pre-line ${e.doneAt ? "text-muted line-through" : ""}`}>
              {e.body}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span>
                {e.authorName} · {whenText(e.at, locale)}
              </span>
              {e.kind === "action" ? (
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={!!e.doneAt}
                    onChange={(ev) => act(`/entries/${e.id}`, { done: ev.target.checked })}
                  />
                  {t("Done")}
                </label>
              ) : null}
              {e.mine ? (
                <button
                  type="button"
                  className="underline"
                  onClick={() => act(`/entries/${e.id}`, { hide: true })}
                >
                  {t("Delete")}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {b.state !== "cancelled" ? (
        <div className="space-y-2 rounded-ogc bg-surface-2 p-3">
          <div className="flex flex-wrap gap-2">
            {(["note", "parent_view", "action"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`rounded-full px-3 py-1 text-xs ${kind === k ? "bg-brand text-white" : "bg-surface text-muted"}`}
              >
                {t(ENTRY_LABEL[k])}
              </button>
            ))}
          </div>
          <textarea
            className={`${INPUT} min-h-20 w-full`}
            maxLength={4000}
            aria-label={t("Write")}
            placeholder={t(
              kind === "note"
                ? "What was discussed…"
                : kind === "parent_view"
                  ? "What the family said…"
                  : "What will be done, by whom…",
            )}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          {kind === "action" ? (
            <div className="flex flex-wrap gap-2">
              <select
                className={INPUT}
                aria-label={t("Who does it")}
                value={owner}
                onChange={(e) => setOwner(e.target.value as typeof owner)}
              >
                {(["family", "learner", "school"] as const).map((o) => (
                  <option key={o} value={o}>
                    {t(OWNER_LABEL[o])}
                  </option>
                ))}
              </select>
              <input
                type="date"
                className={INPUT}
                aria-label={t("Due date")}
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </div>
          ) : null}
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            {t("Share with the family")}
          </label>
          <Button
            className="px-4 py-1.5"
            disabled={!body.trim()}
            onClick={async () => {
              const r = await act(`/bookings/${b.id}/entries`, {
                kind,
                body: body.trim(),
                shared,
                ...(kind === "action" ? { owner, dueOn: due || null } : {}),
              });
              if (r) {
                setBody("");
                setDue("");
              }
            }}
          >
            {t("Add")}
          </Button>
        </div>
      ) : null}
      {anyShared ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => act(`/bookings/${b.id}/share`, {})}>
            {t(b.sharedAt ? "Send again to the family" : "Send to the family")}
          </Button>
          {b.sharedAt ? (
            <span className="text-xs text-muted">
              {t("Sent")} {whenText(b.sharedAt, locale)}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
