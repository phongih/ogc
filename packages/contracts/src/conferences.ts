/*
 * PTC-1 (owner 02/01/2027): parent–teacher conferences of a K-12 school. The school opens a
 * conference over time windows; taking-part teachers get slots (their lessons skipped); a
 * verified guardian books one of their child's teachers (GVCN or subject teacher), or staff book
 * for them; the teacher checks in, completes, writes notes, the parent's view and actions, and
 * shares the ones they choose with the family. Learners see none of it.
 */
export type ConferenceKind = "parent_teacher" | "three_way";
export type ConferenceState = "draft" | "open" | "closed" | "completed" | "cancelled";
export type ConferenceBookingState =
  "booked" | "checked_in" | "completed" | "no_show" | "cancelled";
export type ConferenceMode = "in_person" | "online";
export type ConferenceEntryKind = "note" | "parent_view" | "action";
export type ConferenceActionOwner = "school" | "family" | "learner";

export interface ConferenceWindow {
  /** ISO instants */
  start: string;
  end: string;
}

export interface ConferenceSummary {
  id: string;
  name: string;
  kind: ConferenceKind;
  state: ConferenceState;
  windows: ConferenceWindow[];
  slotMin: number;
  bufferMin: number;
  opensAt: string | null;
  closesAt: string | null;
  programmeIds: string[];
  teachers: number;
  /** slots a family may book or has booked (blocked and empty ones left out) */
  slots: number;
  booked: number;
  /** the caller takes part as a teacher */
  mine: boolean;
}

export interface ConferencesOverview {
  /** may open a new conference (the school's administrators, the academic manager, coordinators) */
  canCreate: boolean;
  /** the programmes the caller may open a conference for */
  programmes: { id: string; name: string }[];
  conferences: ConferenceSummary[];
  stats: { openNow: number; slots: number; booked: number; filledPct: number };
}

export interface ConferenceEntry {
  id: string;
  kind: ConferenceEntryKind;
  body: string;
  shared: boolean;
  owner: ConferenceActionOwner | null;
  dueOn: string | null;
  doneAt: string | null;
  authorName: string;
  at: string;
  mine: boolean;
}

export interface ConferenceBooking {
  id: string;
  conferenceId: string;
  conferenceName: string;
  kind: ConferenceKind;
  slotId: string;
  teacherId: string;
  teacherName: string;
  learnerId: string;
  learnerName: string;
  homeroom: string | null;
  start: string;
  end: string;
  state: ConferenceBookingState;
  mode: ConferenceMode;
  /** the family's question (the teacher, managers and the family only) */
  question: string | null;
  bookedBy: string;
  bookedByRole: "guardian" | "staff" | "teacher";
  channel: "web" | "miniapp" | "staff";
  room: string | null;
  /** the online meeting link (the booking's family, its teacher and managers) */
  meetingUrl: string | null;
  checkedInAt: string | null;
  sharedAt: string | null;
  /** notes, the parent's view and actions: all of them for the teacher and managers; for the
   *  family only the shared ones, once the teacher has sent them; none for the front desk */
  entries: ConferenceEntry[] | null;
  /** the caller may cancel it */
  canCancel: boolean;
}

export interface ConferenceSlot {
  id: string;
  teacherId: string;
  start: string;
  end: string;
  state: "open" | "blocked";
  blockedReason: string | null;
  source: "generated" | "manual";
  booking: ConferenceBooking | null;
}

export interface ConferenceTeacherRow {
  teacherId: string;
  name: string;
  room: string | null;
  meetingUrl: string | null;
  slots: number;
  booked: number;
  blocked: number;
}

export interface ConferenceAnalytics {
  /** learners invited (enrolled this year in the conference's programmes) */
  learners: number;
  /** learners with at least one booking */
  withBooking: number;
  byState: Record<ConferenceBookingState, number>;
  byChannel: Record<"web" | "miniapp" | "staff", number>;
  /** null: learners in no homeroom (last) */
  byHomeroom: { homeroom: string | null; learners: number; withBooking: number }[];
  /** learners without a booking yet (name and homeroom only) */
  notBooked: { learnerId: string; name: string; homeroom: string | null }[];
}

export interface ConferenceDetail {
  conference: ConferenceSummary & {
    note: string | null;
    maxPerLearner: number | null;
    respectTimetable: boolean;
    /** PTC-2: e-mail families (confirmation, cancellation, reminder, notes sent) */
    notifyEmail: boolean;
    /** when families without a booking were last invited by e-mail */
    invitedAt: string | null;
    /** bookings exist: kind, programmes, slot length and buffer stay as they are */
    locked: boolean;
  };
  access: {
    /** change settings, teachers, slots; read everything */
    manage: boolean;
    /** the front desk: book for a family, cancel, check in (no notes) */
    desk: boolean;
    /** the caller as a taking-part teacher */
    teacherId: string | null;
  };
  teachers: ConferenceTeacherRow[];
  /** every slot (managers, front desk) or the caller's own (a teacher) */
  slots: ConferenceSlot[];
  /** teachers a manager may add: the teachers of the invited learners */
  candidates: { id: string; name: string; what: string }[];
  programmes: { id: string; name: string }[];
  analytics: ConferenceAnalytics | null;
  /** PTC-2: the conference's e-mails to families (managers); skipped ones include no address */
  mail: {
    queued: number;
    sent: number;
    failed: number;
    skipped: number;
    noAddress: number;
    /** invitations waiting to go: they can still be taken back */
    invitesQueued: number;
  } | null;
}

/** PTC-2b: what "E-mail families without a booking" would do now */
export interface ConferenceInvitePreview {
  /** why it cannot be sent now (not_open, email_off, invited_recently, booking_closed), or null */
  blocked: string | null;
  families: number;
  learners: number;
  noParent: number;
}

/** a learner staff may book for a teacher's slot */
export interface ConferenceEligible {
  learnerId: string;
  name: string;
  homeroom: string | null;
  /** already has a booking with this teacher */
  booked: boolean;
}

export interface FamilyConferenceTeacher {
  teacherId: string;
  name: string;
  /** subject names, or "Homeroom …" */
  what: string;
  room: string | null;
  online: boolean;
  /** the child's active booking with this teacher */
  bookingId: string | null;
  free: { slotId: string; start: string; end: string }[];
}

export interface FamilyConference {
  id: string;
  name: string;
  kind: ConferenceKind;
  state: ConferenceState;
  windows: ConferenceWindow[];
  note: string | null;
  opensAt: string | null;
  closesAt: string | null;
  maxPerLearner: number | null;
  /** open, and booking has opened and not closed */
  bookable: boolean;
  children: { learnerId: string; name: string; teachers: FamilyConferenceTeacher[] }[];
}

export interface FamilyConferences {
  conferences: FamilyConference[];
  bookings: ConferenceBooking[];
}
