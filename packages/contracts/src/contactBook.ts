/*
 * K12-4a (owner 28/12): the contact book of a K-12 school — the school and a learner's family
 * write to each other about the learner (two ways: teachers and staff note, guardians reply and
 * mark "seen"), the homeroom teacher's daily notes, and meetings a guardian asks of a teacher (or
 * a teacher of a guardian). Learners neither see nor write in it (no messaging with children).
 */
export type ContactAuthorRole = "teacher" | "staff" | "guardian";
export interface ContactEntry {
  id: string;
  kind: "note" | "daily" | "reply";
  parentId: string | null;
  authorName: string;
  authorRole: ContactAuthorRole;
  mine: boolean;
  body: string;
  /** a daily note's day */
  onDate: string | null;
  at: string;
  /** the family has read it (a school entry) / the school has read it (a guardian's) */
  seen: boolean;
  /** not yet read by the caller */
  unread: boolean;
}
export interface ContactThread {
  entry: ContactEntry;
  replies: ContactEntry[];
}
export type MeetingState = "requested" | "confirmed" | "declined" | "cancelled";
export interface ContactMeeting {
  id: string;
  teacherId: string;
  teacherName: string;
  requestedBy: string;
  requestedByRole: ContactAuthorRole;
  topic: string;
  options: string[];
  state: MeetingState;
  at: string | null;
  place: string | null;
  note: string | null;
  createdAt: string;
  mine: boolean;
  /** the caller is the other side and may confirm or decline */
  canDecide: boolean;
}
export interface ContactBookView {
  learner: { id: string; name: string; homeroom: string | null };
  threads: ContactThread[];
  meetings: ContactMeeting[];
  /** the caller is a guardian of the learner */
  family: boolean;
  /** the caller as a teacher (a teacher asks the family to meet for themselves) */
  meTeacherId: string | null;
  /** the learner's teachers this year (whom a guardian may ask to meet) */
  teachers: { id: string; name: string; what: string }[];
}
export interface ContactInbox {
  learners: {
    id: string;
    name: string;
    homeroom: string | null;
    unread: number;
    lastAt: string | null;
    openMeetings: number;
  }[];
  /** a homeroom teacher's (or coordinator's) homerooms, for the daily notes */
  homerooms: { id: string; name: string }[];
}
export interface ContactDailyView {
  homeroom: { id: string; name: string };
  date: string;
  learners: { id: string; name: string; note: string | null; seen: boolean }[];
}
