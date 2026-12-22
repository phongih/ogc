// Teachers and staff: Course Studio — courses OGC writes itself (a different person approves,
// published versions never change) and the course each class follows (the class teacher proposes,
// staff link with weekly prep hours that count in Workforce). Learners: My courses — the linked
// course, on the version they started. Owner 22/11 + 23/11, on the API. Synthetic courses.
import { CourseEditorView } from "../../features/studio/CourseEditorView";
import { CourseWizardView } from "../../features/studio/CourseWizard";
import { StudioCoursesView } from "../../features/studio/StudioCoursesView";
import { ClassLessonView, MyClassCoursesView } from "../../features/learner/ClassCoursesView";
import { ALL_SKILLS, skillLabel } from "@ogc/contracts";
import { Card, EmptyState, PageHeader, ProgressBar } from "../../ui";
import { platformApi } from "../client";
import { useSignedIn } from "../App";
import { useT } from "../../i18n";
import { useQuery } from "@tanstack/react-query";
import { useClassCoursePlayerApi } from "../../features/learner/classCoursePlayerApi";
import {
  PlatformClassCoursePlayerApi,
  PlatformCourseStudioApi,
  PlatformStudioLinksApi,
} from "../courses";
import { PolicyBanner } from "../workforce";
import { ShowcaseSettingsCard } from "../showcase";

export function PlatformCoursesPage() {
  return (
    <PlatformCourseStudioApi>
      <PlatformStudioLinksApi>
        <StudioCoursesView back={null} base="/courses" />
      </PlatformStudioLinksApi>
    </PlatformCourseStudioApi>
  );
}

/** The course wizard (owner 20/12): /courses/new and /courses/new/:ref. */
export function PlatformCourseWizardPage() {
  return (
    <PlatformCourseStudioApi>
      <CourseWizardView base="/courses" />
    </PlatformCourseStudioApi>
  );
}

export function PlatformCoursePage() {
  return (
    <PlatformCourseStudioApi>
      <PolicyBanner />
      <CourseEditorView base="/courses" />
      <ShowcaseSettingsCard />
    </PlatformCourseStudioApi>
  );
}

function MyCourses() {
  const t = useT();
  const api = useClassCoursePlayerApi();
  const q = useQuery({ queryKey: [...api.key, "mine"], queryFn: () => api.mine() });
  return (
    <section className="space-y-4">
      <PageHeader
        title="My courses"
        subtitle={t("Your skills and the course your class follows")}
      />
      {q.data === null ? <EmptyState title="Not available" hint="For learners." /> : null}
      {q.data && q.data.length === 0 ? (
        <EmptyState title="No class course yet" hint="Your class does not follow a course yet." />
      ) : null}
      <MySkills />
      <MyClassCoursesView />
    </section>
  );
}

/** The learner's skill profile: the placement seed moved by class-course quiz scores and, for
 *  Speaking, rehearsals the class teacher approved. */
function MySkills() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["my-skills", s.principalId],
    queryFn: () => platformApi.mySkills(s),
  });
  if (!q.data) return null;
  const p = q.data;
  return (
    <Card>
      <section aria-label={t("My skills")} className="space-y-2">
        <h2 className="text-lg font-medium">
          {t("My skills")}{" "}
          <span className="text-sm font-normal text-muted">· CEFR {p.cefrBand}</span>
        </h2>
        <ul className="space-y-2">
          {ALL_SKILLS.map((k) => {
            const m = p.skills[k];
            return (
              <li key={k} data-testid={`skill-${k}`}>
                <div className="flex justify-between text-sm">
                  <span>{t(skillLabel(k))}</span>
                  <span>
                    {m.level}{" "}
                    <span className="text-muted">
                      ·{" "}
                      {m.evidenceCount
                        ? k === "speaking"
                          ? t(
                              m.evidenceCount === 1
                                ? "{n} approved rehearsal"
                                : "{n} approved rehearsals",
                              { n: m.evidenceCount },
                            )
                          : t(m.evidenceCount === 1 ? "{n} quiz" : "{n} quizzes", {
                              n: m.evidenceCount,
                            })
                        : t("placement test only")}
                    </span>
                  </span>
                </div>
                <ProgressBar
                  pct={m.level}
                  label={t("{skill} level", { skill: t(skillLabel(k)) })}
                />
              </li>
            );
          })}
        </ul>
      </section>
    </Card>
  );
}

export function PlatformMyCoursesPage() {
  return (
    <PlatformClassCoursePlayerApi>
      <MyCourses />
    </PlatformClassCoursePlayerApi>
  );
}

export function PlatformClassLessonPage() {
  return (
    <PlatformClassCoursePlayerApi>
      <ClassLessonView />
    </PlatformClassCoursePlayerApi>
  );
}
