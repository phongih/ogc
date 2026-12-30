/**
 * Portfolio (SP-5a, grown into a module by PF-1, owner 30/12; design: OGC_Portfolio_thiet_ke.md).
 * A post holds a title, a reflection or note, and any mix of photos, videos, voice notes, files
 * and outside links; it belongs to one or several students. Each post is shared, apart, with the
 * students and with their families; a student's own post waits for a teacher before families see
 * it. Comments and hearts run per (post, student). Files live on the school's Shared Drive.
 */
export type PortfolioStudentAccess = "full" | "read" | "none";
export type PortfolioParentAccess = "read" | "none";
export type PortfolioStatus = "draft" | "pending" | "returned" | "published";
export type PortfolioMediaKind = "photo" | "video" | "audio" | "file" | "link";

/** what an upload may be, by its kind (picked from the file's type) */
export const PORTFOLIO_FILES: Record<
  "photo" | "video" | "audio" | "file",
  { maxBytes: number; mimes: readonly string[] }
> = {
  photo: {
    maxBytes: 20 * 1024 * 1024,
    mimes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif"],
  },
  video: {
    maxBytes: 300 * 1024 * 1024,
    mimes: ["video/mp4", "video/quicktime", "video/webm"],
  },
  audio: {
    maxBytes: 50 * 1024 * 1024,
    mimes: [
      "audio/webm",
      "audio/ogg",
      "audio/mpeg",
      "audio/mp4",
      "audio/aac",
      "audio/wav",
      "audio/x-m4a",
    ],
  },
  file: {
    maxBytes: 50 * 1024 * 1024,
    mimes: [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
  },
};
/** the kind of an upload from its type; null = not allowed */
export function portfolioKindOf(mime: string): Exclude<PortfolioMediaKind, "link"> | null {
  const base = mime.split(";")[0]!.trim().toLowerCase();
  for (const k of ["photo", "video", "audio", "file"] as const)
    if (PORTFOLIO_FILES[k].mimes.includes(base)) return k;
  return null;
}
export const PORTFOLIO_MAX_FILES = 10;
export const PORTFOLIO_MAX_LINKS = 5;
/** students on one post (a teacher's photo of a group, or the whole class) */
export const PORTFOLIO_MAX_LEARNERS = 60;
/** bytes per upload chunk (a multiple of 256 KiB, Drive's rule) */
export const PORTFOLIO_CHUNK = 4 * 1024 * 1024;

export interface PortfolioMedia {
  id: string;
  kind: PortfolioMediaKind;
  /** a file's name, or a link's address */
  name: string;
  mime: string | null;
  size: number | null;
  state: "uploading" | "ready";
  received: number;
  /** links only */
  url: string | null;
}
export interface PortfolioComment {
  id: string;
  body: string;
  author: string;
  authorRole: "staff" | "teacher" | "learner" | "guardian";
  at: string;
  /** the caller may hide it (its author; the school) */
  canHide: boolean;
}
export interface PortfolioPost {
  id: string;
  title: string;
  /** the reflection, or the teacher's note */
  body: string | null;
  onDate: string;
  status: PortfolioStatus;
  shareStudents: boolean;
  shareFamilies: boolean;
  classId: string | null;
  className: string | null;
  author: string;
  authorRole: "staff" | "teacher" | "learner";
  /** the caller may edit, share or hide it */
  canEdit: boolean;
  /** the caller may publish or return a student's post */
  canReview: boolean;
  review: { note: string | null; by: string | null; at: string | null } | null;
  media: PortfolioMedia[];
  /** the students on the post: all of them for the school, only the one in view otherwise */
  learners: { id: string; name: string }[];
  /** the thread of the student in view (one thread per student on the post) */
  learnerId: string;
  starred: boolean;
  comments: PortfolioComment[];
  hearts: { count: number; mine: boolean; names: string[] };
  /** the caller may comment and heart on this thread */
  canComment: boolean;
  createdAt: string;
  publishedAt: string | null;
}
export interface PortfolioView {
  learner: { id: string; name: string };
  viewer: "school" | "guardian" | "learner";
  /** the caller may post (the school; the learner when the programme gives full access) */
  canAdd: boolean;
  /** the programme's default sharing for a new post */
  defaults: { shareStudents: boolean; shareFamilies: boolean };
  /** files can be uploaded (the Shared Drive is set up) */
  storage: boolean;
  /** the learner's classes this year, to tag a post with a subject */
  classes: { id: string; name: string }[];
  posts: PortfolioPost[];
}
/** the school's feed: posts on the students the caller teaches (or the whole school for staff) */
export interface PortfolioFeed {
  classes: { id: string; name: string; programme: string | null; students: number }[];
  /** student posts waiting for a teacher, among the students in reach */
  pending: number;
  /** the caller's own drafts */
  drafts: number;
  storage: boolean;
  posts: PortfolioPost[];
  /** the cursor for older posts */
  next: string | null;
}
/** a class's students, to pick who a post is for */
export interface PortfolioClassRoster {
  classId: string;
  name: string;
  defaults: { shareStudents: boolean; shareFamilies: boolean };
  students: { id: string; name: string }[];
}
export interface PortfolioSettings {
  canEdit: boolean;
  storage: boolean;
  programmes: {
    id: string;
    name: string;
    studentAccess: PortfolioStudentAccess;
    parentAccess: PortfolioParentAccess;
    shareStudents: boolean;
    shareFamilies: boolean;
  }[];
}
/** the answer to a new post: its files, to be sent in chunks */
export interface PortfolioCreated {
  post: PortfolioPost;
  uploads: { id: string; name: string; size: number }[];
  chunk: number;
}
