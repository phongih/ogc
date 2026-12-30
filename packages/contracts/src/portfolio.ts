/**
 * SP-5a (owner 30/12): student portfolios, after ManageBac's (help centre, no code). A timeline
 * of notes, reflections, links, photos, files and videos about one learner; each item has one of
 * ManageBac's three privacy levels; files live on the school's Google Shared Drive.
 */
export const PORTFOLIO_KINDS = ["note", "reflection", "link", "photo", "file", "video"] as const;
export type PortfolioKind = (typeof PORTFOLIO_KINDS)[number];
/** all = the student, parents and teachers; family = parents and teachers; school = teachers */
export const PORTFOLIO_PRIVACIES = ["all", "family", "school"] as const;
export type PortfolioPrivacy = (typeof PORTFOLIO_PRIVACIES)[number];
export type PortfolioStudentAccess = "full" | "read" | "none";
export type PortfolioParentAccess = "read" | "none";

/** what an upload may be, by the item's kind */
export const PORTFOLIO_FILES: Record<
  "photo" | "file" | "video",
  { maxBytes: number; mimes: readonly string[] }
> = {
  photo: {
    maxBytes: 20 * 1024 * 1024,
    mimes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif"],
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
      "image/jpeg",
      "image/png",
    ],
  },
  video: {
    maxBytes: 300 * 1024 * 1024,
    mimes: ["video/mp4", "video/quicktime", "video/webm"],
  },
};
export const PORTFOLIO_MAX_FILES = 10;
/** bytes per upload chunk (a multiple of 256 KiB, Drive's rule) */
export const PORTFOLIO_CHUNK = 4 * 1024 * 1024;

export interface PortfolioFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  state: "uploading" | "ready";
  received: number;
}
export interface PortfolioItem {
  id: string;
  kind: PortfolioKind;
  title: string;
  body: string | null;
  url: string | null;
  onDate: string;
  privacy: PortfolioPrivacy;
  classId: string | null;
  className: string | null;
  starred: boolean;
  author: string;
  authorRole: "staff" | "teacher" | "learner";
  /** the caller may edit or hide it */
  canEdit: boolean;
  files: PortfolioFile[];
  createdAt: string;
}
export interface PortfolioView {
  learner: { id: string; name: string };
  viewer: "school" | "guardian" | "learner";
  /** the caller may add items (the school; the learner when the programme gives full access) */
  canAdd: boolean;
  /** the privacy levels the caller may choose, and the programme's default */
  privacies: PortfolioPrivacy[];
  defaultPrivacy: PortfolioPrivacy;
  /** files can be uploaded (the Shared Drive is set up) */
  storage: boolean;
  /** the learner's classes this year, to tag an item with a subject */
  classes: { id: string; name: string }[];
  items: PortfolioItem[];
}
export interface PortfolioSettings {
  canEdit: boolean;
  storage: boolean;
  programmes: {
    id: string;
    name: string;
    studentAccess: PortfolioStudentAccess;
    parentAccess: PortfolioParentAccess;
    defaultPrivacy: PortfolioPrivacy;
  }[];
}
/** the answer to a new item: its files, to be sent in chunks */
export interface PortfolioCreated {
  item: PortfolioItem;
  uploads: { id: string; name: string; size: number }[];
  chunk: number;
}
