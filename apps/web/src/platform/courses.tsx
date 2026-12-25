// Course Studio on the Platform: the shared screens (features/studio, features/learner) over the
// Platform API — authoring, class links (prep hours count in Workforce) and My Learning. Synthetic.
import { useMemo, type ReactNode } from "react";
import { CourseStudioApiContext, type CourseStudioApi } from "../features/studio/courseStudioApi";
import { StudioLinksApiContext, type StudioLinksApi } from "../features/studio/studioLinksApi";
import {
  ClassCoursePlayerApiContext,
  type ClassCoursePlayerApi,
} from "../features/learner/classCoursePlayerApi";
import { platformApi } from "./client";
import { shrinkImage } from "./appearance/AppearanceDialog";
import { useSignedIn } from "./App";
import { PolicyBanner } from "./workforce";
import { usePackages } from "./packages";

export function PlatformCourseStudioApi({ children }: { children: ReactNode }) {
  const s = useSignedIn();
  const k12 = usePackages(s).includes("k12");
  const api = useMemo<CourseStudioApi>(
    () => ({
      key: ["course-studio", s.principalId],
      note: "",
      list: () => platformApi.courses(s),
      get: (ref) => platformApi.course(s, ref),
      create: (title, level, school) => platformApi.createCourse(s, title, level, school),
      saveDraft: (ref, content, rev) => platformApi.saveCourseDraft(s, ref, content, rev),
      submit: (ref) => platformApi.courseStep(s, ref, "submit"),
      withdraw: (ref) => platformApi.courseStep(s, ref, "withdraw"),
      approve: (ref, note) => platformApi.courseStep(s, ref, "approve", note),
      returnForChanges: (ref, note) => platformApi.courseStep(s, ref, "return", note),
      onChanged: (qc) => qc.invalidateQueries(),
      assignments: {
        view: (ref) => platformApi.courseAssignments(s, ref),
        assign: (ref, ids, due) => platformApi.assignCourse(s, ref, ids, due),
        setDue: (ref, id, due) => platformApi.setAssignmentDue(s, ref, id, due),
        revoke: (ref, id) => platformApi.revokeAssignment(s, ref, id),
      },
      covers: {
        library: () => platformApi.mediaImages(s),
        upload: async (file) => platformApi.uploadMediaImage(s, await shrinkImage(file)),
        remove: (id) => platformApi.deleteMediaImage(s, id),
        imageUrl: (id) => platformApi.mediaImageUrl(s, id),
        searchUnsplash: (q, page) => platformApi.searchUnsplash(s, q, page),
        setCover: (ref, cover) => platformApi.setCourseCover(s, ref, cover),
      },
      // K12-CS: a K-12 school's courses sit on a subject and grade of its structure
      ...(k12
        ? {
            school: {
              options: async () => {
                const o = await platformApi.school(s).catch(() => null);
                if (!o) return null;
                return {
                  programmes: o.programmes
                    .map((p) => ({
                      id: p.id,
                      name: p.name,
                      grades: p.grades.map((g) => ({ id: g.id, label: g.label })),
                      subjects: o.subjects
                        .filter((x) => x.programmeId === p.id && x.active)
                        .map((x) => ({ id: x.id, name: x.name })),
                    }))
                    .filter((p) => p.subjects.length),
                };
              },
              setPlace: (ref: string, place: { subject: string; grade: string | null } | null) =>
                platformApi.setCourseSchool(s, ref, place),
              units: (ref: string) => platformApi.courseUnits(s, ref),
              unitStep: (ref: string, path: string, body: object) => platformApi.unitStep(s, ref, path, body),
            },
          }
        : {}),
    }),
    [s, k12],
  );
  return <CourseStudioApiContext.Provider value={api}>{children}</CourseStudioApiContext.Provider>;
}

export function PlatformStudioLinksApi({ children }: { children: ReactNode }) {
  const s = useSignedIn();
  const api = useMemo<StudioLinksApi>(
    () => ({
      key: ["class-courses", s.principalId],
      note: "",
      Banner: PolicyBanner,
      getOverview: () => platformApi.classCourses(s),
      searchCourses: (q) => platformApi.searchClassCourses(s, q),
      propose: (classId, ref) => platformApi.proposeClassCourse(s, classId, ref),
      link: (classId, ref, h) => platformApi.linkClassCourse(s, classId, ref, h),
      reject: (id, reason) => platformApi.classCourseStep(s, id, "reject", { reason }),
      unlink: (id, reason) => platformApi.classCourseStep(s, id, "unlink", { reason }),
      setPrepHours: (id, hours) => platformApi.classCourseStep(s, id, "prep", { hours }),
      progress: (id) => platformApi.classCourseProgress(s, id),
      onChanged: (qc) => qc.invalidateQueries(),
    }),
    [s],
  );
  return <StudioLinksApiContext.Provider value={api}>{children}</StudioLinksApiContext.Provider>;
}

export function PlatformClassCoursePlayerApi({ children }: { children: ReactNode }) {
  const s = useSignedIn();
  const api = useMemo<ClassCoursePlayerApi>(
    () => ({
      key: ["my-class-courses", s.principalId],
      home: { to: "/my-courses", label: "My courses" },
      lessonPath: (ref, id) => `/my-courses/${encodeURIComponent(ref)}/${encodeURIComponent(id)}`,
      scoreNote: null, // no skill profile on the Platform yet
      mine: () => platformApi.myClassCourses(s),
      lesson: (ref, id) => platformApi.myClassLesson(s, ref, id),
      complete: (ref, id, a, r, sp, pr, m) =>
        platformApi.completeClassLesson(s, ref, id, a, r, sp, pr, m),
      retrySpeaking: (ref, id, block, choices) =>
        platformApi.retrySpeaking(s, ref, id, block, choices),
      retryMission: (ref, id, block, note) => platformApi.retryMission(s, ref, id, block, note),
      onChanged: (qc) => qc.invalidateQueries(),
      mascot: () => platformApi.mascot(s),
      imageUrl: (id) => platformApi.mediaImageUrl(s, id),
    }),
    [s],
  );
  return (
    <ClassCoursePlayerApiContext.Provider value={api}>
      {children}
    </ClassCoursePlayerApiContext.Provider>
  );
}
