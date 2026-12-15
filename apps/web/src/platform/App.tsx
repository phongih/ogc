/*
 * OGC Platform web app (ADR-040). Synthetic data, mock IIOS, staging only. Screens of slice 1:
 * dev sign-in (persona picker), Schedule for center staff, Attendance for teachers.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider, QueryCache, MutationCache } from "@tanstack/react-query";
import { ApiError, platformApi } from "./client";
import { loadSession, saveSession, type PlatformSession } from "./session";
import { OgcLogo } from "../ui";
import { LearnerHomePage } from "./pages/LearnerHomePage";
import { LoginPage } from "./pages/LoginPage";
import { ConsentPage } from "./pages/ConsentPage";
import { ClassesPage, MembersPage } from "./pages/MembersPage";
import { SchedulePage } from "./pages/SchedulePage";
import { TeachingPage } from "./pages/TeachingPage";
import { ClassPage } from "./pages/ClassPage";
import { SessionPage } from "./pages/SessionPage";
import { AccessPage } from "./pages/AccessPage";
import { IiosConsolePage } from "./pages/IiosConsolePage";
import { MakeupsPage } from "./pages/MakeupsPage";
import { MyMakeupsPage } from "./pages/MyMakeupsPage";
import { PlatformWorkforcePage } from "./pages/WorkforcePage";
import { PlatformAdmissionsPage } from "./pages/AdmissionsPage";
import { PlatformBillingPage, PlatformTuitionPage } from "./pages/BillingPage";
import { PlatformPartnersPage } from "./pages/PartnersPage";
import { PlatformStudentsPage } from "./pages/StudentsPage";
import { PlatformEnginePage } from "./pages/EnginePage";
import { PlatformGrowthPage, PlatformJoinPage, PlatformReferralsPage } from "./pages/GrowthPage";
import { ShowcaseCoursePage, ShowcaseHomePage, ShowcaseOrgPage } from "./showcase";
import { BrandPage, MyPublicProfilePage, ShowcaseBrandPage } from "./brand";
import { PlatformMyRewardsPage, PlatformRewardsSettingsPage } from "./rewards";
import {
  PlatformClassLessonPage,
  PlatformCoursePage,
  PlatformCoursesPage,
  PlatformMyCoursesPage,
} from "./pages/CoursesPage";

interface Ctx {
  session: PlatformSession | null;
  setSession: (s: PlatformSession | null) => void;
}
const SessionCtx = createContext<Ctx>({ session: null, setSession: () => {} });
export const useSession = () => useContext(SessionCtx);
/** The signed-in session; pages under <Protected> only. */
export const useSignedIn = (): PlatformSession => {
  const s = useSession().session;
  if (!s) throw new Error("not signed in");
  return s;
};

export const homeFor = (role: string) =>
  role === "staff"
    ? "/schedule"
    : role === "teacher"
      ? "/teaching"
      : role === "learner"
        ? "/home"
        : role === "guardian"
          ? "/my-makeups"
          : "/none";

function Protected({ children }: { children: ReactNode }) {
  return useSession().session ? <>{children}</> : <Navigate to="/login" replace />;
}

/**
 * Staging label (ADR-046 F6). The API says which environment it serves at /v1/health; until it
 * answers "production" — loading, error, old API — the shell keeps the staging label.
 */
function useProduction(): boolean {
  const [production, setProduction] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/v1/health")
      .then((r) => (r.ok ? (r.json() as Promise<{ environment?: string }>) : null))
      .then((b) => {
        if (live) setProduction(b?.environment === "production");
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return production;
}

function EnvBanner({ production }: { production: boolean }) {
  if (production) return null;
  return (
    <div className="border-b border-border bg-surface px-3 py-1 text-center text-xs text-muted">
      STAGING · synthetic data · mock sign-in · not for real learner data
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { session, setSession } = useSession();
  const nav = useNavigate();
  const production = useProduction();
  return (
    <div className="min-h-full bg-bg text-fg">
      <EnvBanner production={production} />
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-border px-6 py-3">
        <Link
          to={session ? homeFor(session.role) : "/login"}
          aria-label="OGC Platform"
          className="shrink-0 font-semibold"
        >
          <OgcLogo wordmark="Platform" />
        </Link>
        {session ? (
          <nav aria-label="Platform" className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1 text-sm">
            {session.role === "staff" ? <Link to="/schedule">Schedule</Link> : null}
            {session.role === "staff" ? <Link to="/makeups">Make-ups</Link> : null}
            {session.role === "staff" ? <Link to="/workforce">Workforce</Link> : null}
            {session.role === "staff" ? <Link to="/admissions">Admissions</Link> : null}
            {session.role === "staff" ? <Link to="/billing">Billing</Link> : null}
            {session.role === "staff" ? <Link to="/partners">Partners</Link> : null}
            {session.role === "staff" || session.role === "teacher" ? (
              <Link to="/courses">Courses</Link>
            ) : null}
            {session.role === "staff" || session.role === "teacher" ? (
              <Link to="/students">Students</Link>
            ) : null}
            {session.role === "staff" ? <Link to="/engine">Engine</Link> : null}
            {session.role === "staff" ? <Link to="/growth">Growth</Link> : null}
            {session.role === "staff" ? <Link to="/brand">Brand</Link> : null}
            {session.role === "learner" ? <Link to="/home">Home</Link> : null}
            {session.role === "learner" || session.role === "guardian" ? (
              <Link to="/my-makeups">Make-ups</Link>
            ) : null}
            {session.role === "learner" || session.role === "guardian" ? (
              <Link to="/tuition">Tuition</Link>
            ) : null}
            {session.role === "learner" ? <Link to="/my-courses">My courses</Link> : null}
            {session.role === "learner" || session.role === "guardian" ? (
              <Link to="/my-rewards">Rewards</Link>
            ) : null}
            {session.role === "learner" || session.role === "guardian" ? (
              <Link to="/referrals">Refer a friend</Link>
            ) : null}
            {session.role === "teacher" ? <Link to="/teaching">Teaching</Link> : null}
            {session.role === "teacher" ? <Link to="/public-profile">Public profile</Link> : null}
            {session.role === "guardian" ? <Link to="/consent">Consent</Link> : null}
            {session.orgAdmin ? <Link to="/members">Members</Link> : null}
            {session.orgAdmin ? <Link to="/classes">Classes</Link> : null}
            {session.orgAdmin ? <Link to="/iios">IIOS</Link> : null}
            {session.orgAdmin ? <Link to="/access">Access</Link> : null}
          </nav>
        ) : null}
        {session ? (
          <div className="flex shrink-0 items-center gap-3 text-sm">
            <span data-testid="who" className="whitespace-nowrap">
              {session.displayName} · {session.role} · {session.orgName}
            </span>
            <button
              type="button"
              className="rounded-ogc border border-border px-3 py-1"
              onClick={() => {
                // IIOS revokes the grant (A2b-3); the browser forgets it either way.
                void platformApi.signout(session);
                setSession(null);
                nav("/login");
              }}
            >
              Sign out
            </button>
          </div>
        ) : null}
      </header>
      <main className="mx-auto max-w-5xl px-6 py-6">{children}</main>
      <footer className="px-6 pb-6 text-xs text-muted">
        OGC Platform · build {__OGC_BUILD__} · {production ? "production" : "staging"}
      </footer>
    </div>
  );
}

export function App() {
  const [session, setSessionState] = useState<PlatformSession | null>(loadSession);
  const setSession = (s: PlatformSession | null) => {
    saveSession(s);
    setSessionState(s);
  };
  // A 401 anywhere means the grant is no longer valid (expired / revoked): sign in again.
  const onError = (e: unknown) => {
    if (e instanceof ApiError && e.status === 401) setSession(null);
  };
  const [qc] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError }),
        mutationCache: new MutationCache({ onError }),
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      }),
  );
  return (
    <SessionCtx.Provider value={{ session, setSession }}>
      <QueryClientProvider client={qc}>
        <BrowserRouter>
          <Shell>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/join" element={<PlatformJoinPage />} />
              <Route path="/showcase" element={<ShowcaseHomePage />} />
              <Route path="/showcase/:org" element={<ShowcaseOrgPage />} />
              <Route path="/showcase/:org/about" element={<ShowcaseBrandPage />} />
              <Route path="/showcase/:org/:ref" element={<ShowcaseCoursePage />} />
              <Route
                path="/home"
                element={
                  <Protected>
                    <LearnerHomePage />
                  </Protected>
                }
              />
              <Route
                path="/my-rewards"
                element={
                  <Protected>
                    <PlatformMyRewardsPage />
                  </Protected>
                }
              />
              <Route
                path="/rewards"
                element={
                  <Protected>
                    <PlatformRewardsSettingsPage />
                  </Protected>
                }
              />
              <Route
                path="/brand"
                element={
                  <Protected>
                    <BrandPage />
                  </Protected>
                }
              />
              <Route
                path="/public-profile"
                element={
                  <Protected>
                    <MyPublicProfilePage />
                  </Protected>
                }
              />
              <Route
                path="/referrals"
                element={
                  <Protected>
                    <PlatformReferralsPage />
                  </Protected>
                }
              />
              <Route
                path="/growth"
                element={
                  <Protected>
                    <PlatformGrowthPage />
                  </Protected>
                }
              />
              <Route
                path="/schedule"
                element={
                  <Protected>
                    <SchedulePage />
                  </Protected>
                }
              />
              <Route
                path="/teaching"
                element={
                  <Protected>
                    <TeachingPage />
                  </Protected>
                }
              />
              <Route
                path="/classes/:id"
                element={
                  <Protected>
                    <ClassPage />
                  </Protected>
                }
              />
              <Route
                path="/sessions/:id"
                element={
                  <Protected>
                    <SessionPage />
                  </Protected>
                }
              />
              <Route
                path="/makeups"
                element={
                  <Protected>
                    <MakeupsPage />
                  </Protected>
                }
              />
              <Route
                path="/workforce"
                element={
                  <Protected>
                    <PlatformWorkforcePage />
                  </Protected>
                }
              />
              <Route
                path="/admissions"
                element={
                  <Protected>
                    <PlatformAdmissionsPage />
                  </Protected>
                }
              />
              <Route
                path="/consent"
                element={
                  <Protected>
                    <ConsentPage />
                  </Protected>
                }
              />
              <Route
                path="/my-makeups"
                element={
                  <Protected>
                    <MyMakeupsPage />
                  </Protected>
                }
              />
              <Route
                path="/billing"
                element={
                  <Protected>
                    <PlatformBillingPage />
                  </Protected>
                }
              />
              <Route
                path="/partners"
                element={
                  <Protected>
                    <PlatformPartnersPage />
                  </Protected>
                }
              />
              <Route
                path="/engine"
                element={
                  <Protected>
                    <PlatformEnginePage />
                  </Protected>
                }
              />
              <Route
                path="/students"
                element={
                  <Protected>
                    <PlatformStudentsPage />
                  </Protected>
                }
              />
              <Route
                path="/courses"
                element={
                  <Protected>
                    <PlatformCoursesPage />
                  </Protected>
                }
              />
              <Route
                path="/courses/:ref"
                element={
                  <Protected>
                    <PlatformCoursePage />
                  </Protected>
                }
              />
              <Route
                path="/my-courses"
                element={
                  <Protected>
                    <PlatformMyCoursesPage />
                  </Protected>
                }
              />
              <Route
                path="/my-courses/:ref/:lessonId"
                element={
                  <Protected>
                    <PlatformClassLessonPage />
                  </Protected>
                }
              />
              <Route
                path="/tuition"
                element={
                  <Protected>
                    <PlatformTuitionPage />
                  </Protected>
                }
              />
              <Route
                path="/members"
                element={
                  <Protected>
                    <MembersPage />
                  </Protected>
                }
              />
              <Route
                path="/classes"
                element={
                  <Protected>
                    <ClassesPage />
                  </Protected>
                }
              />
              <Route
                path="/iios"
                element={
                  <Protected>
                    <IiosConsolePage />
                  </Protected>
                }
              />
              <Route
                path="/access"
                element={
                  <Protected>
                    <AccessPage />
                  </Protected>
                }
              />
              <Route
                path="/none"
                element={
                  <Protected>
                    <p>There is no Platform screen for this role yet. The demo has them all.</p>
                  </Protected>
                }
              />
              <Route
                path="*"
                element={<Navigate to={session ? homeFor(session.role) : "/login"} replace />}
              />
            </Routes>
          </Shell>
        </BrowserRouter>
      </QueryClientProvider>
    </SessionCtx.Provider>
  );
}
