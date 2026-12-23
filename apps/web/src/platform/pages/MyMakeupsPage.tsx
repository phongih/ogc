// Learners: their own make-ups (and self-study to send). Guardians: their linked learners', read-only.
import { MyMakeupsView } from "../../features/makeup/MyMakeupsView";
import { PageHeader } from "../../ui";
import { useSignedIn } from "../App";
import { PlatformMakeupApi } from "../makeup";
import { useT } from "../../i18n";
import { RecentAbsences } from "./AttendancePage";
import { ClassReports } from "../live/reports";
import { useChildren } from "../children";

export function MyMakeupsPage() {
  const s = useSignedIn();
  const t = useT();
  const guardian = s.role === "guardian";
  const { active } = useChildren(s); // GU-2
  return (
    <section>
      <PageHeader
        title={guardian ? "Make-ups · your child" : "My make-ups"}
        subtitle="Every missed lesson stays here until it is made up. Times are center time."
      />
      {/* AT-1: the family sees recent absences on its home */}
      <RecentAbsences className="mb-4" />
      <ClassReports limit={3} className="mb-4" />
      <PlatformMakeupApi>
        <MyMakeupsView readOnly={guardian} learnerId={guardian ? active || undefined : undefined} />
      </PlatformMakeupApi>
      <p className="mt-4 text-sm text-muted" data-testid="nothing-missed-hint">
        {t("Nothing listed means nothing missed.")}
      </p>
    </section>
  );
}
