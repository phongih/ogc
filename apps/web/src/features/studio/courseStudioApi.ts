/*
 * The Course Studio screens are shared by the demo and the Platform (owner, 23/11). They call this
 * interface, never an adapter: the demo provides its mock (demoCourseStudioApi.tsx), the Platform
 * its API client — the Platform bundle stays free of mocks.
 */
import { createContext, useContext } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type {
  CourseUnitsView,
  AuthoredCourseDetail,
  AuthoredCourseSummary,
  AuthoringResult,
  CourseContent,
  CourseAssignView,
  CourseCoverInput,
  LibraryImage,
  UnsplashHit,
} from "@ogc/contracts";

/** Course covers (C-1): the Platform has them; the demo does not (it leaves `covers` unset). */
export interface CoverApi {
  library(): Promise<{ images: LibraryImage[]; unsplash: boolean }>;
  /** Shrinks the photo in the browser, then adds it to the school's library. */
  upload(file: File): Promise<{ id: string }>;
  remove(id: string): Promise<void>;
  /** A library image as an address an <img> can show. */
  imageUrl(id: string): Promise<string>;
  searchUnsplash(q: string, page: number): Promise<{ results: UnsplashHit[]; totalPages: number }>;
  setCover(ref: string, cover: CourseCoverInput): Promise<AuthoringResult>;
}

export interface CourseStudioApi {
  key: readonly unknown[];
  /** "synthetic demo" or "staging": shown under the course title. */
  note: string;
  list(): Promise<{ courses: AuthoredCourseSummary[]; canCreate: boolean } | null>;
  get(ref: string): Promise<AuthoredCourseDetail | null>;
  create(title: string, level: string, school?: { subject: string; grade: string | null }): Promise<AuthoringResult>;
  saveDraft(ref: string, content: CourseContent, baseRevision: number): Promise<AuthoringResult>;
  submit(ref: string): Promise<AuthoringResult>;
  withdraw(ref: string): Promise<AuthoringResult>;
  approve(ref: string, note: string): Promise<AuthoringResult>;
  returnForChanges(ref: string, note: string): Promise<AuthoringResult>;
  onChanged(qc: QueryClient): Promise<unknown> | void;
  covers?: CoverApi;
  assignments?: AssignApi;
  /** K12-CS: a K-12 school's courses sit on a subject and grade (unset: a language school) */
  school?: SchoolCourseApi;
}

/** K12-CS: the school's structure for the pickers, and setting a course's subject and grade */
export interface SchoolOptions {
  programmes: {
    id: string;
    name: string;
    grades: { id: string; label: string }[];
    subjects: { id: string; name: string }[];
  }[];
}
export interface SchoolCourseApi {
  options(): Promise<SchoolOptions | null>;
  /** K12-R-3: the course's units along its programme's template */
  units(ref: string): Promise<CourseUnitsView | null>;
  unitStep(
    ref: string,
    path: string,
    body: object,
  ): Promise<{ ok: true; id?: string; revision?: number } | { ok: false; reason: string; revision?: number }>;
  setPlace(ref: string, place: { subject: string; grade: string | null } | null): Promise<AuthoringResult>;
}

type Step = { ok: boolean; added?: number; reason?: string; detail?: string };
/** C-4: give a published course to single learners, with a due date (the Platform only). */
export interface AssignApi {
  view(ref: string): Promise<CourseAssignView>;
  assign(ref: string, learnerIds: string[], dueOn: string | null): Promise<Step>;
  setDue(ref: string, id: string, dueOn: string | null): Promise<Step>;
  revoke(ref: string, id: string): Promise<Step>;
}

export const CourseStudioApiContext = createContext<CourseStudioApi | null>(null);
export function useCourseStudioApi(): CourseStudioApi {
  const api = useContext(CourseStudioApiContext);
  if (!api) throw new Error("CourseStudioApiContext is not provided");
  return api;
}
