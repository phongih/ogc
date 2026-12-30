// Staff: teaching hours in the next 7 days vs each teacher's target (owner, 22/11), on the API.
// WF-1 (owner 30/12): a K-12 school sees periods a week from the timetable first.
import { useState } from "react";
import { WorkforceView } from "../../features/workforce/WorkforceView";
import { useSignedIn } from "../App";
import { usePackages } from "../packages";
import { PlatformWorkforceApi } from "../workforce";
import { K12WorkforcePage } from "./K12Workforce";

export function PlatformWorkforcePage() {
  const s = useSignedIn();
  const k12 = usePackages(s).includes("k12");
  const [hours, setHours] = useState(false);
  if (k12 && !hours) return <K12WorkforcePage onHours={() => setHours(true)} />;
  return (
    <>
      {k12 ? (
        <button
          type="button"
          className="mb-3 text-sm text-brand-ink underline"
          onClick={() => setHours(false)}
        >
          ← Periods a week (timetable)
        </button>
      ) : null}
      <PlatformWorkforceApi>
        <WorkforceView />
      </PlatformWorkforceApi>
    </>
  );
}
