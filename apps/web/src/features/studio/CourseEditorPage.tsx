// The demo's course page: the shared editor (CourseEditorView) over the mock adapter.
import { CourseEditorView } from "./CourseEditorView";
import { DemoCourseStudioApi } from "./demoCourseStudioApi";
import { CourseWizardView } from "./CourseWizard";

export { AUTHORED_STATUS, Refused } from "./CourseEditorView";

/** The demo's course wizard over the mock adapter (owner 20/12). */
export function CourseWizardPage({ base }: { base: string }) {
  return (
    <DemoCourseStudioApi>
      <CourseWizardView base={base} />
    </DemoCourseStudioApi>
  );
}

export function CourseEditorPage({ base }: { base: string }) {
  return (
    <DemoCourseStudioApi>
      <CourseEditorView base={base} />
    </DemoCourseStudioApi>
  );
}
