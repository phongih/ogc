/*
 * OGC Platform web app (ADR-040). Synthetic data, mock IIOS, staging only. Screens of slice 1:
 * dev sign-in (persona picker), Schedule for center staff, Attendance for teachers.
 */
import { createContext, useContext, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { MiniAppCtx, type MiniAppHost } from "./miniapp";
import { QueryClient, QueryClientProvider, QueryCache, MutationCache } from "@tanstack/react-query";
import { ApiError } from "./client";
import { loadSession, saveSession, type PlatformSession } from "./session";
import { I18nProvider } from "../i18n";
import { Shell } from "./Shell";
import { AppearanceProvider } from "./appearance/AppearanceProvider";
import { LearnerHomePage } from "./pages/LearnerHomePage";
import { LoginPage } from "./pages/LoginPage";
import { SignupPage } from "./pages/SignupPage";
import { PlanPage } from "./PlanPage";
import { ConsentPage } from "./pages/ConsentPage";
import { ClassesPage, MembersPage } from "./pages/MembersPage";
import { SetupPage } from "./setup/SetupPage";
import { CenterWizardPage } from "./setup/CenterWizard";
import { OrgWizardPage } from "./setup/OrgWizard";
import { BusinessPage } from "./business/BusinessPage";
import { InvoicePage } from "./business/InvoicesTab";
import { PlatformPage } from "./platformAdmin/PlatformPage";
import { SchedulePage } from "./pages/SchedulePage";
import { TeachingPage } from "./pages/TeachingPage";
import { ClassPage } from "./pages/ClassPage";
import { SessionPage } from "./pages/SessionPage";
import { AccessPage } from "./pages/AccessPage";
import { IiosConsolePage } from "./pages/IiosConsolePage";
import { MakeupsPage } from "./pages/MakeupsPage";
import { AttendancePage, MyAttendancePage } from "./pages/AttendancePage";
import { MyResultsPage } from "./pages/MyResultsPage";
import { ReportCardPage } from "./schoolReports";
import { MyProfilePage, StudentProfilePage } from "./pages/StudentProfilePage";
import { MyHocBaPage, MyReportCardPage, MyReportCardsPage } from "./pages/MyReportCardsPage";
import { ContactBookLearnerPage, ContactBookPage } from "./pages/ContactBookPage";
import { ConferencePage, ConferencesPage } from "./pages/ConferencesPage";
import { ChatPage } from "./pages/ChatPage";
import { ConductPage } from "./pages/ConductPage";
import { AwardsPage } from "./pages/AwardsPage";
import { SchoolFeesPage } from "./pages/SchoolFeesPage";
import { MySchedulePage } from "./pages/MySchedulePage";
import { PublicLearnPage, PublicLessonPage } from "./publicLearn";
import { ShowcaseOrgRouter } from "./public/modes";
import { DisplayPage } from "./live/DisplayPage";
import {
  LiveDevicePage,
  LiveJoinPage,
  LiveLaunchPage,
  LiveRemotePage,
  LiveScreenPage,
  TeachPage,
} from "./pages/TeachPage";
import { MyMakeupsPage } from "./pages/MyMakeupsPage";
import { ChildCoursesPage } from "./pages/ChildCoursesPage";
import { WordsPage } from "./pages/WordsPage";
import { LettersPage } from "./pages/LettersPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ZaloNotifyPage, ZaloOaCallbackPage } from "./pages/ZaloNotifyPage";
import { PlatformWorkforcePage } from "./pages/WorkforcePage";
import { IbManagerPage } from "./pages/IbManagerPage";
import { PortfolioPage } from "./pages/PortfolioPage";
import { SchoolPage } from "./school";
import { PlatformAdmissionsPage } from "./pages/AdmissionsPage";
import { PlatformBillingPage, PlatformTuitionPage } from "./pages/BillingPage";
import { PlatformPartnersPage } from "./pages/PartnersPage";
import { PlatformStudentsPage } from "./pages/StudentsPage";
import { PlatformEnginePage } from "./pages/EnginePage";
import { PlatformGrowthPage, PlatformJoinPage, PlatformReferralsPage } from "./pages/GrowthPage";
import { ShowcaseCoursePage, ShowcaseHomePage } from "./showcase";
import { BrandPage, MyPublicProfilePage, ShowcaseBrandPage } from "./brand";
import { WebsitePage } from "./pages/Website";
import { WebsiteEditor } from "./pages/WebsiteEditor";
import { PlatformMyRewardsPage, PlatformRewardsSettingsPage } from "./rewards";
import {
  PlatformClassLessonPage,
  PlatformCoursePage,
  PlatformCoursesPage,
  PlatformCourseWizardPage,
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
    ? "/dashboard"
    : role === "teacher"
      ? "/teaching"
      : role === "learner"
        ? "/home"
        : role === "guardian"
          ? "/my-makeups"
          : "/none";

/** LQ-1: where to go after signing in (a learner scanning the class QR lands back on it). */
export const NEXT_KEY = "ogc.next";
function Protected({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const signed = !!useSession().session;
  if (signed) return <>{children}</>;
  try {
    sessionStorage.setItem(NEXT_KEY, loc.pathname + loc.search);
  } catch {
    /* storage may be unavailable */
  }
  return <Navigate to="/login" replace />;
}

export function App({ basename, mini }: { basename?: string; mini?: MiniAppHost } = {}) {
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
    <I18nProvider>
      <MiniAppCtx.Provider value={mini ?? null}>
        <SessionCtx.Provider value={{ session, setSession }}>
          <QueryClientProvider client={qc}>
            <AppearanceProvider session={session}>
              <BrowserRouter {...(basename ? { basename } : {})}>
                <Shell>
                  <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/login/zalo" element={<LoginPage />} />
                    <Route path="/login/microsoft" element={<LoginPage />} />
                    <Route path="/signup" element={<SignupPage />} />
                    <Route path="/zalo-oa" element={<ZaloOaCallbackPage />} />
                    <Route path="/join" element={<PlatformJoinPage />} />
                    <Route path="/display" element={<DisplayPage />} />
                    <Route path="/showcase" element={<ShowcaseHomePage />} />
                    <Route path="/showcase/:org" element={<ShowcaseOrgRouter />} />
                    <Route path="/showcase/:org/about" element={<ShowcaseBrandPage />} />
                    <Route path="/showcase/:org/:ref" element={<ShowcaseCoursePage />} />
                    <Route path="/showcase/:org/:ref/learn" element={<PublicLearnPage />} />
                    <Route
                      path="/showcase/:org/:ref/learn/:lessonId"
                      element={<PublicLessonPage />}
                    />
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
                      path="/website"
                      element={
                        <Protected>
                          <WebsitePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/website/pages/:id"
                      element={
                        <Protected>
                          <WebsiteEditor />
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
                      path="/attendance"
                      element={
                        <Protected>
                          <AttendancePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/teach"
                      element={
                        <Protected>
                          <TeachPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/live/:id"
                      element={
                        <Protected>
                          <LiveLaunchPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/live/:id/screen"
                      element={
                        <Protected>
                          <LiveScreenPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/live/:id/remote"
                      element={
                        <Protected>
                          <LiveRemotePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/live/:id/join"
                      element={
                        <Protected>
                          <LiveJoinPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/live/:id/device"
                      element={
                        <Protected>
                          <LiveDevicePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-schedule"
                      element={
                        <Protected>
                          <MySchedulePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/report-cards/:periodId/:learnerId"
                      element={
                        <Protected>
                          <ReportCardPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-report-cards"
                      element={
                        <Protected>
                          <MyReportCardsPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-report-cards/:id"
                      element={
                        <Protected>
                          <MyReportCardPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/students/:id"
                      element={
                        <Protected>
                          <StudentProfilePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-profile"
                      element={
                        <Protected>
                          <MyProfilePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-hoc-ba/:id"
                      element={
                        <Protected>
                          <MyHocBaPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-results"
                      element={
                        <Protected>
                          <MyResultsPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-attendance"
                      element={
                        <Protected>
                          <MyAttendancePage />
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
                      path="/school"
                      element={
                        <Protected>
                          <SchoolPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/portfolio"
                      element={
                        <Protected>
                          <PortfolioPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/ib-manager"
                      element={
                        <Protected>
                          <IbManagerPage />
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
                      path="/dashboard"
                      element={
                        <Protected>
                          <DashboardPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/zalo-notify"
                      element={
                        <Protected>
                          <ZaloNotifyPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/school-fees"
                      element={
                        <Protected>
                          <SchoolFeesPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/awards"
                      element={
                        <Protected>
                          <AwardsPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/conduct"
                      element={
                        <Protected>
                          <ConductPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/chat"
                      element={
                        <Protected>
                          <ChatPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/conferences"
                      element={
                        <Protected>
                          <ConferencesPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/conferences/:id"
                      element={
                        <Protected>
                          <ConferencePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/contact-book"
                      element={
                        <Protected>
                          <ContactBookPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/contact-book/:learnerId"
                      element={
                        <Protected>
                          <ContactBookLearnerPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/letters"
                      element={
                        <Protected>
                          <LettersPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/my-words"
                      element={
                        <Protected>
                          <WordsPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/child-courses"
                      element={
                        <Protected>
                          <ChildCoursesPage />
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
                      path="/plan"
                      element={
                        <Protected>
                          <PlanPage />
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
                      path="/courses/new"
                      element={
                        <Protected>
                          <PlatformCourseWizardPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/courses/new/:ref"
                      element={
                        <Protected>
                          <PlatformCourseWizardPage />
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
                      path="/platform"
                      element={
                        <Protected>
                          <PlatformPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/business"
                      element={
                        <Protected>
                          <BusinessPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/business/invoices/:id"
                      element={
                        <Protected>
                          <InvoicePage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/setup"
                      element={
                        <Protected>
                          <SetupPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/setup/center/:id"
                      element={
                        <Protected>
                          <CenterWizardPage />
                        </Protected>
                      }
                    />
                    <Route
                      path="/setup/org/:id"
                      element={
                        <Protected>
                          <OrgWizardPage />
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
                          <p>
                            There is no Platform screen for this role yet. The demo has them all.
                          </p>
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
            </AppearanceProvider>
          </QueryClientProvider>
        </SessionCtx.Provider>
      </MiniAppCtx.Provider>
    </I18nProvider>
  );
}
