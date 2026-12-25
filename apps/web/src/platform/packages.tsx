// PK-0 (owner 23/12, OGC-ADR-083): the school's education packages, loaded once per sign-in and
// shared without a QueryClient (the Shell renders outside one in tests). The words of the app
// follow the package: a K-12-only school says "students".
import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_PACKAGES, type EduPackage } from "@ogc/contracts";
import { useI18n } from "../i18n";
import { platformApi } from "./client";
import type { PlatformSession } from "./session";

const stores = new Map<string, EduPackage[]>();
// K12-MB-3a: the school's own learner limit (null = its package's)
const caps = new Map<string, number | null>();
const listeners = new Set<() => void>();
const keyOf = (s: PlatformSession) => `${s.orgId}|${s.principalId}`;
const loading = new Set<string>();

async function load(s: PlatformSession) {
  const k = keyOf(s);
  if (loading.has(k)) return;
  loading.add(k);
  try {
    const r = await platformApi.myPackages(s);
    stores.set(k, r.packages.length ? r.packages : DEFAULT_PACKAGES);
    caps.set(k, r.maxLearners ?? null);
  } catch {
    stores.set(k, DEFAULT_PACKAGES);
  } finally {
    loading.delete(k);
    listeners.forEach((l) => l());
  }
}

export function usePackages(s: PlatformSession | null): EduPackage[] {
  const k = s ? keyOf(s) : "";
  const v = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (k ? (stores.get(k) ?? null) : null),
  );
  useEffect(() => {
    if (s && !stores.has(keyOf(s))) void load(s);
  }, [s]);
  return v ?? DEFAULT_PACKAGES;
}

/** K12-MB-3a: the school's own learner limit, if OGC set one (read after usePackages). */
export function useOwnLearnerCap(s: PlatformSession | null): number | null {
  usePackages(s);
  return s ? (caps.get(keyOf(s)) ?? null) : null;
}

/** The Shell: set the app's words for the school's packages. */
export function usePackageTerms(s: PlatformSession | null) {
  const packages = usePackages(s);
  const { setTerms } = useI18n();
  const k12Only = packages.includes("k12") && !packages.includes("language_school");
  useEffect(() => {
    setTerms(k12Only ? "k12" : "default");
  }, [k12Only, setTerms]);
}
