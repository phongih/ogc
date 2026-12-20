// A school on a trial (OGC-ADR-057) sees how long it has left. Expiry only warns: nothing is
// locked when the trial ends; OGC's team follows up.
import { useQuery } from "@tanstack/react-query";
import { useT } from "../i18n";
import { useSession } from "./App";
import { platformApi } from "./client";

export function TrialBanner() {
  const t = useT();
  const { session } = useSession();
  const q = useQuery({
    queryKey: ["my-trial", session?.orgId],
    queryFn: () => platformApi.myTrial(session!),
    enabled: !!session?.orgAdmin,
    retry: false,
    staleTime: 10 * 60_000,
  });
  const tr = q.data?.trial;
  if (!tr) return null;
  const late = tr.daysLeft < 0;
  const soon = tr.daysLeft <= 3;
  return (
    <div
      role={soon ? "alert" : "status"}
      className={`mb-4 rounded-ogc px-4 py-2 text-sm ${late ? "bg-danger-weak text-danger" : soon ? "bg-amber-weak text-amber-ink" : "bg-brand-weak text-brand-ink"}`}
    >
      {late
        ? t("Your free trial ended {n} days ago. Everything still works — please contact OGC to choose a plan.", { n: -tr.daysLeft })
        : tr.daysLeft === 0
          ? t("Your free trial ends today. Please contact OGC to choose a plan.")
          : t("Free trial: {n} days left (up to {l} learners, {c} center).", { n: tr.daysLeft, l: tr.maxLearners, c: tr.maxCenters })}
    </div>
  );
}
