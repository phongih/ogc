// Staff: fee plans, invoices, payments, receivables (owner, 22/11 + 23/11), on the API.
// Guardians and learners who pay their own: their invoices, read-only.
import { BillingView } from "../../features/billing/BillingView";
import { TuitionView } from "../../features/billing/TuitionView";
import { PlatformBillingApi, PlatformTuitionApi } from "../billing";
import { TuitionAutopay } from "../tuitionAutopay";

export function PlatformBillingPage() {
  return (
    <PlatformBillingApi>
      {/* UI-7: the bank-transfer settings sit under the money tiles */}
      <BillingView settings={<TuitionAutopay />} />
    </PlatformBillingApi>
  );
}

export function PlatformTuitionPage() {
  return (
    <PlatformTuitionApi>
      <TuitionView />
    </PlatformTuitionApi>
  );
}
