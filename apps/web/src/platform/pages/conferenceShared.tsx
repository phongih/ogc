/*
 * PTC-1: what the school-side and family conference pages share — times in school time
 * (Asia/Ho_Chi_Minh), labels, the reasons a write was refused, and a booking's notes.
 */
import type {
  ConferenceBookingState,
  ConferenceEntry,
  ConferenceKind,
  ConferenceState,
  ConferenceWindow,
} from "@ogc/contracts";
import type { ChipTone } from "../../ui";

export const TZ = "Asia/Ho_Chi_Minh";
export const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1.5 text-sm";

/** YYYY-MM-DD in school time */
export const vnDate = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });
/** HH:mm in school time */
export const vnTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
export const dayLabel = (iso: string, locale: string) =>
  new Date(iso).toLocaleDateString(locale, {
    timeZone: TZ,
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
/** a school-time date and time as an ISO instant */
export const toIso = (date: string, time: string) =>
  new Date(`${date}T${time}:00+07:00`).toISOString();
export const whenText = (iso: string, locale: string) =>
  `${dayLabel(iso, locale)} · ${vnTime(iso)}`;

/** "Wed 20/01/2027 08:00–10:00 · Thu 21/01/2027 13:30–16:00" */
export function windowsText(ws: ConferenceWindow[], locale: string) {
  return [...ws]
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((w) => `${dayLabel(w.start, locale)} ${vnTime(w.start)}–${vnTime(w.end)}`)
    .join(" · ");
}

export const KIND_LABEL: Record<ConferenceKind, string> = {
  parent_teacher: "Parent–teacher",
  three_way: "Three-way (with the student)",
};
export const STATE_LABEL: Record<ConferenceState, string> = {
  draft: "Draft",
  open: "Open for booking",
  closed: "Booking closed",
  completed: "Completed",
  cancelled: "Cancelled",
};
export const STATE_TONE: Record<ConferenceState, ChipTone> = {
  draft: "plain",
  open: "success",
  closed: "warn",
  completed: "info",
  cancelled: "danger",
};
export const BOOKING_LABEL: Record<ConferenceBookingState, string> = {
  booked: "Booked",
  checked_in: "Checked in",
  completed: "Met",
  no_show: "No-show",
  cancelled: "Cancelled",
};
export const BOOKING_TONE: Record<ConferenceBookingState, ChipTone> = {
  booked: "info",
  checked_in: "warn",
  completed: "success",
  no_show: "danger",
  cancelled: "plain",
};
export const ENTRY_LABEL: Record<ConferenceEntry["kind"], string> = {
  note: "Note",
  parent_view: "Parent's view",
  action: "Action item",
};
export const OWNER_LABEL: Record<"school" | "family" | "learner", string> = {
  school: "School",
  family: "Family",
  learner: "Student",
};

/** why the API refused a write, in words for people */
export const REASON: Record<string, string> = {
  not_allowed: "You may not do this.",
  not_found: "Not found — it may have been changed. Reload the page.",
  invalid: "Please check the fields.",
  windows_overlap: "Two time windows overlap.",
  no_slots: "There are no slots yet: add teachers and generate slots first.",
  too_many_slots: "Too many slots for one teacher (at most 400). Shorten the windows.",
  closes_before_opens: "Booking must close after it opens.",
  locked: "Families have booked: the kind, programmes, slot length and buffer stay as they are.",
  closed: "This conference is completed or cancelled.",
  bad_move: "That step is not possible now.",
  has_bookings: "This teacher has bookings; cancel them first.",
  unknown_teacher: "A teacher was not found.",
  no_teachers: "Add teachers first.",
  booked: "This slot is booked; cancel the booking first.",
  overlap: "That time overlaps another booking of the family (or another slot).",
  not_open: "Booking is not open.",
  not_open_yet: "Booking has not opened yet.",
  booking_closed: "Booking has closed. Please contact the school.",
  slot_blocked: "That time is no longer available.",
  slot_past: "That time has passed.",
  slot_taken: "Someone has just booked that time. Please choose another.",
  not_invited: "This student is not invited to this conference.",
  not_a_teacher_of_learner: "This teacher does not teach this student this year.",
  already_booked: "There is already a booking with this teacher.",
  limit_reached: "The limit of bookings per student is reached.",
  no_online: "This teacher has no online meeting link.",
  too_late: "It is too late to cancel online. Please contact the school.",
  cancelled: "This booking was cancelled.",
  not_booked: "Only a booking that is not yet checked in can be changed this way.",
  nothing_shared: "Mark at least one note as shared first.",
  not_taking_part: "This teacher does not take part.",
  not_an_action: "Only actions can be marked done.",
  email_off: "E-mails are off for this conference.",
  invited_recently: "Families were invited less than 12 hours ago.",
  nobody_to_invite: "Every invited student has a booking, or no parent is linked.",
};
