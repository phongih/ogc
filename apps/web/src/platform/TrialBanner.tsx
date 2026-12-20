// A school on a trial (OGC-ADR-057), or whose 12-month plan ends within 30 days (ADR-058), sees
// how long it has left and where to upgrade or renew. Expiry only warns: nothing is locked.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useT } from "../i18n";
import { useSession } from "./App";
import { platformApi } from "./client";

type Status = Awaited<ReturnType<typeof platformApi.myTrial>>;
const seen = new Map<string, Status>();

export function TrialBanner() {
  const t = useT();
  const { session } = useSession();
  // plain fetch (the shell renders outside any query client); once per organization per load
  const key = session?.orgAdmin ? session.orgId : "";
  const [st, setSt] = useState<Status | null>(() => seen.get(key) ?? null);
  useEffect(() => {
    if (!key || !session) return;
    if (seen.has(key)) return setSt(seen.get(key) ?? null);
    let live = true;
    platformApi
      .myTrial(session)
      .then((r) => {
        seen.set(key, r);
        if (live) setSt(r);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key, session]);
  const tr = st?.trial;
  const rn = st?.renewal;
  if (!tr && !rn) return null;
  const left = (tr ?? rn)!.daysLeft;
  const late = left < 0;
  const soon = tr ? left <= 3 : left <= 7;
  const text = tr
    ? late
      ? t("Your free trial ended {n} days ago. Everything still works — please contact OGC to choose a plan.", { n: -left })
      : left === 0
        ? t("Your free trial ends today. Please contact OGC to choose a plan.")
        : t("Free trial: {n} days left (up to {l} learners, {c} center).", { n: left, l: tr.maxLearners, c: tr.maxCenters })
    : late
      ? t("Your OGC plan ended {n} days ago. Everything still works — please renew.", { n: -left })
      : t("Your OGC plan ends in {n} days.", { n: left });
  return (
    <div
      role={soon ? "alert" : "status"}
      className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-ogc px-4 py-2 text-sm ${late ? "bg-danger-weak text-danger" : soon ? "bg-amber-weak text-amber-ink" : "bg-brand-weak text-brand-ink"}`}
    >
      <span>{text}</span>
      <Link to="/plan" className="font-semibold underline">
        {t(tr ? "Upgrade" : "Renew")}
      </Link>
    </div>
  );
}
