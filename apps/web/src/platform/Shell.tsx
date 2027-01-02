// Platform shell (UI-1): a grouped menu on the left on a wide screen, a drawer on a phone, a top bar
// with the signed-in member, the language switch and sign-out. Which links a member sees is display
// only: the API and IIOS decide every request.
import { usePackages, usePackageTerms } from "./packages";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TrialBanner } from "./TrialBanner";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { OgcLogo } from "../ui";
import { useI18n, useT, type Lang } from "../i18n";
import { platformApi } from "./client";
import { CHAT_UNREAD_EVENT } from "./chatEvents";
import { BRANDING_EVENT, logoSeen } from "./branding";
import type { PlatformSession } from "./session";
import { homeFor, useSession } from "./App";
import { AppLauncher } from "./AppLauncher";
import { AppIcon, TONE, TONE_CLASS } from "./appIcons";
import { BackgroundLayer } from "./appearance/BackgroundLayer";
import { AppearanceDialog } from "./appearance/AppearanceDialog";
import { Avatar, AvatarDialog } from "./avatars";
import { ChildSwitcher } from "./children";
import { InstallPrompt } from "./pwa/InstallPrompt";
import { promptInstall, useInstallState } from "./pwa/install";

interface NavItem {
  to: string;
  label: string;
}
interface NavGroup {
  title: string;
  items: NavItem[];
}

/** The menu for a member, in groups. Exported for tests. */
export type NavSession = Pick<PlatformSession, "role" | "orgAdmin"> & {
  platformAdmin?: boolean;
  /** ADR-056: signed in to the OGC Platform organization — platform pages only */
  platformOrg?: boolean;
  /** may open the technical IIOS console (super admins; every org admin before the platform org exists) */
  iiosConsole?: boolean;
  /** K12-1 (ADR-084): the school has the K-12 package — the School pages */
  k12?: boolean;
  /** AR-2: the staff actions a narrowed staff member holds (undefined: not narrowed) */
  allowed?: string[];
};
type AdminFlags = {
  platformAdmin: boolean;
  platformOrg: boolean;
  iiosConsole: boolean;
  allowed?: string[];
};

/** AR-2: what a staff page needs (mirrors the API's route table); a page not listed is open. */
const STAFF_PAGE_NEEDS: Record<string, string[]> = {
  "/dashboard": ["students:view"],
  "/schedule": ["schedule:manage"],
  "/attendance": ["students:view"],
  "/portfolio": ["students:view"],
  "/teach": ["students:view"],
  "/makeups": ["makeup:manage"],
  "/courses": ["courses:author", "courses:link"],
  "/students": ["students:view"],
  "/letters": ["students:view"],
  "/contact-book": ["students:view"],
  "/conferences": ["students:view"],
  "/conduct": ["students:view"],
  "/awards": ["students:view"],
  "/school-fees": ["billing:manage"],
  "/admissions": ["admissions:manage"],
  "/billing": ["billing:manage"],
  "/partners": ["partners:manage"],
  "/growth": ["growth:manage"],
  "/workforce": ["workforce:manage"],
  "/engine": ["engine:manage"],
  "/brand": ["brand:manage"],
  "/website": ["brand:manage", "site:publish"],
  "/zalo-notify": ["students:view"],
};
function narrowStaff(groups: NavGroup[], allowed: string[]): NavGroup[] {
  const ok = (to: string) =>
    !STAFF_PAGE_NEEDS[to] || STAFF_PAGE_NEEDS[to].some((a) => allowed.includes(a));
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => ok(i.to)) }))
    .filter((g) => g.items.length > 0);
}

/** The session plus the admin flags the API decides (asked once per account, org admins only). */
const flagsSeen = new Map<string, AdminFlags>();
export function useNavSession(session: PlatformSession | null): NavSession | null {
  const key = session ? `${session.orgId}:${session.principalId}` : "";
  const [flags, setFlags] = useState<AdminFlags | null>(() => flagsSeen.get(key) ?? null);
  useEffect(() => {
    // org admins (their flags) and staff (AR-2: a narrowed menu)
    if (!session?.orgAdmin && session?.role !== "staff") return undefined;
    if (flagsSeen.has(key)) {
      setFlags(flagsSeen.get(key)!);
      return undefined;
    }
    let live = true;
    platformApi
      .myAccess(session)
      .then((a) => {
        const f = {
          platformAdmin: a.platformAdmin === true,
          platformOrg: a.platformOrg === true,
          iiosConsole: a.iiosConsole ?? a.orgAdmin === true,
          ...(a.narrowing?.state && a.narrowing.state !== "none"
            ? { allowed: a.allowed ?? [] }
            : {}),
        };
        flagsSeen.set(key, f);
        if (live) setFlags(f);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session, key]);
  if (!session) return null;
  const admin = !!session.orgAdmin;
  return {
    role: session.role,
    orgAdmin: session.orgAdmin,
    platformAdmin: admin && flags?.platformAdmin === true,
    platformOrg: admin && flags?.platformOrg === true,
    iiosConsole: admin && flags?.iiosConsole === true,
    ...(!admin && flags?.allowed ? { allowed: flags.allowed } : {}),
  };
}

/** The pages of the OGC Platform organization (ADR-056). */
export const PLATFORM_PATHS = ["/platform", "/business", "/setup", "/iios"];

export function navFor(s: NavSession): NavGroup[] {
  if (s.platformOrg)
    return [
      {
        title: "OGC Platform",
        items: [
          { to: "/platform", label: "Schools & organizations" },
          { to: "/business", label: "OGC business" },
          { to: "/setup", label: "Open an organization" },
          { to: "/iios", label: "System monitoring" },
        ],
      },
    ];
  const g = schoolNav(s);
  return s.role === "staff" && s.allowed ? narrowStaff(g, s.allowed) : g;
}

function schoolNav(s: NavSession): NavGroup[] {
  const g: NavGroup[] = [];
  if (s.role === "staff") {
    g.push(
      { title: "Overview", items: [{ to: "/dashboard", label: "Dashboard" }] },
      ...(s.k12
        ? [
            {
              title: "School",
              items: [
                { to: "/school", label: "School" },
                { to: "/ib-manager", label: "IB Manager" },
              ],
            },
          ]
        : []),
      {
        title: "Teaching & learning",
        items: [
          { to: "/schedule", label: "Schedule" },
          { to: "/attendance", label: "Attendance" },
          { to: "/teach", label: "Teaching mode" },
          { to: "/makeups", label: "Make-ups" },
          { to: "/courses", label: "Courses" },
          { to: "/students", label: "Students" },
          ...(s.k12 ? [{ to: "/portfolio", label: "Portfolio" }] : []),
          { to: "/letters", label: "Letters" },
          { to: "/chat", label: "Chat" },
          ...(s.k12 ? [{ to: "/contact-book", label: "Contact book" }] : []),
          ...(s.k12 ? [{ to: "/conferences", label: "Conferences" }] : []),
          ...(s.k12 ? [{ to: "/conduct", label: "Conduct" }] : []),
          ...(s.k12 ? [{ to: "/awards", label: "Awards" }] : []),
        ],
      },
      {
        title: "Enrolment & finance",
        items: [
          { to: "/admissions", label: "Admissions" },
          { to: "/billing", label: "Billing" },
          ...(s.k12 ? [{ to: "/school-fees", label: "School fees" }] : []),
          { to: "/partners", label: "Partners" },
          { to: "/growth", label: "Growth" },
        ],
      },
      {
        title: "Operations",
        items: [
          { to: "/workforce", label: "Workforce" },
          { to: "/engine", label: "Engine" },
          { to: "/brand", label: "Brand" },
          { to: "/website", label: "Website" },
          { to: "/zalo-notify", label: "Zalo reminders" },
        ],
      },
    );
  }
  if (s.role === "teacher")
    g.push({
      title: "Teaching",
      items: [
        { to: "/teaching", label: "Teaching" },
        { to: "/teach", label: "Teaching mode" },
        { to: "/attendance", label: "Attendance" },
        { to: "/courses", label: "Courses" },
        { to: "/students", label: "Students" },
        ...(s.k12 ? [{ to: "/portfolio", label: "Portfolio" }] : []),
        { to: "/letters", label: "Letters" },
        { to: "/chat", label: "Chat" },
        ...(s.k12 ? [{ to: "/contact-book", label: "Contact book" }] : []),
        ...(s.k12 ? [{ to: "/conferences", label: "Conferences" }] : []),
        ...(s.k12 ? [{ to: "/conduct", label: "Conduct" }] : []),
        ...(s.k12 ? [{ to: "/awards", label: "Awards" }] : []),
        { to: "/public-profile", label: "Public profile" },
        ...(s.k12
          ? [
              { to: "/school", label: "School" },
              { to: "/ib-manager", label: "IB Manager" },
            ]
          : []),
      ],
    });
  if (s.role === "learner")
    g.push({
      title: "Learning",
      items: [
        { to: "/home", label: "Home" },
        { to: "/my-schedule", label: "Schedule" },
        { to: "/my-courses", label: "My courses" },
        { to: "/my-words", label: "Words I know" },
        { to: "/letters", label: "Letters" },
        { to: "/zalo-notify", label: "Zalo reminders" },
        { to: "/my-attendance", label: "Attendance" },
        // K12-3b: published results (K-12 schools)
        ...(s.k12 ? [{ to: "/my-profile", label: "Profile" }] : []),
        ...(s.k12 ? [{ to: "/my-results", label: "Results" }] : []),
        ...(s.k12 ? [{ to: "/my-report-cards", label: "Report cards" }] : []),
        { to: "/my-makeups", label: "Make-ups" },
        { to: "/my-rewards", label: "Rewards" },
      ],
    });
  if (s.role === "guardian")
    g.push({
      title: "My child",
      items: [
        { to: "/my-schedule", label: "Schedule" },
        { to: "/child-courses", label: "Courses" },
        { to: "/my-words", label: "Words I know" },
        { to: "/letters", label: "Letters" },
        { to: "/zalo-notify", label: "Zalo reminders" },
        { to: "/consent", label: "Consent" },
        { to: "/my-attendance", label: "Attendance" },
        ...(s.k12 ? [{ to: "/contact-book", label: "Contact book" }] : []),
        ...(s.k12 ? [{ to: "/conferences", label: "Conferences" }] : []),
        ...(s.k12 ? [{ to: "/conduct", label: "Conduct" }] : []),
        ...(s.k12 ? [{ to: "/awards", label: "Awards" }] : []),
        ...(s.k12 ? [{ to: "/my-profile", label: "Profile" }] : []),
        ...(s.k12 ? [{ to: "/my-results", label: "Results" }] : []),
        ...(s.k12 ? [{ to: "/my-report-cards", label: "Report cards" }] : []),
        { to: "/my-makeups", label: "Make-ups" },
        { to: "/my-rewards", label: "Rewards" },
      ],
    });
  if (s.role === "learner" || s.role === "guardian")
    g.push({
      title: "Account",
      items: [
        { to: "/tuition", label: "Tuition" },
        { to: "/referrals", label: "Refer a friend" },
      ],
    });
  if (s.orgAdmin)
    g.push({
      title: "Administration",
      items: [
        { to: "/members", label: "Members" },
        { to: "/classes", label: "Classes" },
        { to: "/setup", label: "Setup" },
        // ADR-058: the school's own plan with OGC (not in the platform organization)
        { to: "/plan", label: "Plan & payment" },
        // before the platform organization exists (ADR-053), its pages sit here for platform admins
        ...(s.platformAdmin ? [{ to: "/business", label: "OGC business" }] : []),
        // UI-6 (owner 23/12): access policies leave the school admin's menu — they sit with the
        // IIOS console for super admins (production's IIOS does not administer them yet)
        ...(s.iiosConsole
          ? [
              { to: "/iios", label: "IIOS" },
              { to: "/access", label: "Access" },
            ]
          : []),
      ],
    });
  return g;
}

export const roleLabel = (s: Pick<PlatformSession, "role" | "orgAdmin">) =>
  s.orgAdmin
    ? "Admin"
    : ((
        { staff: "Staff", teacher: "Teacher", learner: "Learner", guardian: "Parent" } as Record<
          string,
          string
        >
      )[s.role] ?? s.role);

/** Is the API serving production? (ADR-046 F6) Until it says so, the shell keeps the staging label. */
function useProduction(): boolean {
  const [production, setProduction] = useState(false);
  useEffect(() => {
    let live = true;
    // the Mini App calls the API on another origin (ADR-060), so ask the same base the client uses
    fetch(`${(import.meta.env.VITE_OGC_API_BASE as string | undefined) ?? ""}/v1/health`)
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

function LangSwitch({ className = "" }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  const opt = (l: Lang, label: string) => (
    <button
      type="button"
      aria-pressed={lang === l}
      onClick={() => setLang(l)}
      className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
        lang === l ? "bg-brand text-brand-fg" : "text-muted hover:text-fg"
      }`}
    >
      {label}
    </button>
  );
  return (
    <div
      role="group"
      aria-label={t("Language")}
      className={`inline-flex rounded-full border border-border bg-surface p-0.5 ${className}`}
    >
      {opt("vi", "VI")}
      {opt("en", "EN")}
    </div>
  );
}

/** Compact language toggle for the collapsed rail: shows the language it switches TO. */
function LangToggle() {
  const { lang, setLang, t } = useI18n();
  const next: Lang = lang === "vi" ? "en" : "vi";
  return (
    <button
      type="button"
      title={t("Language")}
      onClick={() => setLang(next)}
      className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-xs font-semibold text-muted hover:text-fg"
    >
      {next.toUpperCase()}
    </button>
  );
}

function useChatUnread(session: PlatformSession | null, on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!session || !on) return;
    let stop = false;
    const load = () =>
      platformApi
        .chatUnread(session)
        .then((r) => !stop && setN(r.unread))
        .catch(() => {});
    void load();
    const timer = setInterval(load, 60_000);
    const onEvent = (e: Event) => setN(Number((e as CustomEvent).detail) || 0);
    const onFocus = () => void load();
    window.addEventListener(CHAT_UNREAD_EVENT, onEvent);
    window.addEventListener("focus", onFocus);
    return () => {
      stop = true;
      clearInterval(timer);
      window.removeEventListener(CHAT_UNREAD_EVENT, onEvent);
      window.removeEventListener("focus", onFocus);
    };
  }, [session?.principalId, session?.orgId, on]);
  return n;
}

function NavGroups({
  groups,
  compact = false,
  badges = {},
}: {
  groups: NavGroup[];
  compact?: boolean;
  badges?: Record<string, number>;
}) {
  const t = useT();
  return (
    <div className={compact ? "space-y-2" : "space-y-5"}>
      {groups.map((g, gi) => (
        <div key={g.title}>
          {compact ? (
            gi > 0 ? (
              <div className="mx-auto mb-2 h-px w-8 bg-border" aria-hidden="true" />
            ) : null
          ) : (
            <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-2">
              {t(g.title)}
            </p>
          )}
          <ul className={compact ? "space-y-1" : "space-y-0.5"}>
            {g.items.map((it) => (
              <li key={it.to}>
                <NavLink
                  to={it.to}
                  title={compact ? t(it.label) : undefined}
                  aria-label={compact ? t(it.label) : undefined}
                  className={({ isActive }) =>
                    compact
                      ? `mx-auto flex h-10 w-10 items-center justify-center rounded-ogc transition ${
                          isActive
                            ? "bg-brand-weak ring-2 ring-inset ring-brand"
                            : "hover:bg-surface-2"
                        }`
                      : `flex items-center gap-2.5 rounded-ogc px-2.5 py-1.5 text-sm transition ${
                          isActive
                            ? "bg-brand-weak font-semibold text-brand-ink"
                            : "text-fg hover:bg-surface-2"
                        }`
                  }
                >
                  <span
                    className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${TONE_CLASS[TONE[it.to] ?? "ink"]}`}
                  >
                    <AppIcon to={it.to} size={16} />
                    {badges[it.to] && compact ? (
                      <span
                        aria-label={t("{n} unread", { n: badges[it.to]! })}
                        className="absolute -right-1.5 -top-1.5 min-w-[1.1rem] rounded-full bg-danger px-1 text-center text-[10px] font-bold leading-[1.1rem] text-white"
                      >
                        {badges[it.to]! > 99 ? "99+" : badges[it.to]}
                      </span>
                    ) : null}
                  </span>
                  {compact ? null : t(it.label)}
                  {badges[it.to] && !compact ? (
                    <span
                      aria-label={t("{n} unread", { n: badges[it.to]! })}
                      className="ml-auto min-w-[1.25rem] rounded-full bg-danger px-1.5 text-center text-[11px] font-bold leading-5 text-white"
                    >
                      {badges[it.to]! > 99 ? "99+" : badges[it.to]}
                    </span>
                  ) : null}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

const RAIL_KEY = "ogc.sidebar";

/** The signed-in member: name + avatar open a menu with the language and "Sign out", so signing
 *  out takes two deliberate clicks instead of sitting next to the name (owner, 20/12). */
function UserMenu({ session, onSignOut }: { session: PlatformSession; onSignOut: () => void }) {
  const t = useT();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [looks, setLooks] = useState(false);
  const install = useInstallState();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);
  // AV-1: the member's own avatar (photo, character or initials)
  const [face, setFace] = useState(false);
  const avatar = (big = false) => (
    <Avatar
      session={session}
      id={session.principalId}
      name={session.displayName}
      size={big ? 44 : 36}
    />
  );
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className={`flex min-w-0 items-center gap-3 rounded-full py-1 pl-1 pr-1 transition hover:bg-surface-2 sm:pl-3 ${open ? "bg-surface-2" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("Account menu · {name}", { name: session.displayName })}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="hidden min-w-0 text-right sm:block" data-testid="who">
          <span className="block truncate text-sm font-semibold">{session.displayName}</span>
          <span className="block truncate text-xs text-muted">
            {t(roleLabel(session))} · {session.orgName}
          </span>
        </span>
        {avatar()}
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={t("Account")}
          className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-ogc-lg border border-border bg-surface p-2 shadow-[0_24px_60px_-20px_rgba(20,40,90,0.35)]"
        >
          <div className="flex items-center gap-3 rounded-ogc bg-bg p-3">
            <button
              type="button"
              className="relative shrink-0 rounded-full"
              aria-label={t("Your avatar")}
              title={t("Change your avatar")}
              onClick={() => {
                setOpen(false);
                setFace(true);
              }}
            >
              {avatar(true)}
              <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-surface bg-brand text-[10px] text-brand-fg">
                ✎
              </span>
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{session.displayName}</p>
              <p className="truncate text-xs text-muted">
                {t(roleLabel(session))} · {session.orgName}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between px-3 py-3 text-sm">
            <span className="text-muted">{t("Language")}</span>
            <LangSwitch />
          </div>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 rounded-ogc px-3 py-2.5 text-left text-sm hover:bg-surface-2"
            onClick={() => {
              setOpen(false);
              setFace(true);
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="12" cy="9" r="3.5" />
              <path d="M5 19.5c1.2-3.2 3.9-5 7-5s5.8 1.8 7 5" strokeLinecap="round" />
            </svg>
            {t("Change your avatar")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 rounded-ogc px-3 py-2.5 text-left text-sm hover:bg-surface-2"
            onClick={() => {
              setOpen(false);
              setLooks(true);
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path
                d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.5-1.9-.3-1 .4-2.1 1.5-2.1H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10z"
                strokeLinejoin="round"
              />
              <circle cx="7.5" cy="11" r="1.2" fill="currentColor" />
              <circle cx="10.5" cy="7" r="1.2" fill="currentColor" />
              <circle cx="15" cy="7.5" r="1.2" fill="currentColor" />
            </svg>
            {t("Background & theme")}
          </button>
          {install === "available" ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2.5 rounded-ogc px-3 py-2.5 text-left text-sm hover:bg-surface-2"
              onClick={() => {
                setOpen(false);
                void promptInstall();
              }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path
                  d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {t("Install the app")}
            </button>
          ) : null}
          <div className="my-1 h-px bg-border" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2.5 rounded-ogc px-3 py-2.5 text-left text-sm font-medium text-danger hover:bg-danger-weak"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path
                d="M14 4.5h4.5v15H14M10 8l-4 4 4 4M6 12h10"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {t("Sign out")}
          </button>
        </div>
      ) : null}
      {looks ? <AppearanceDialog session={session} onClose={() => setLooks(false)} /> : null}
      {face ? <AvatarDialog session={session} onClose={() => setFace(false)} /> : null}
    </div>
  );
}

// BR-1: the school's logo (no query client: the shell also renders outside one).
// BR-1c (owner 22/12): once a school has a logo, it takes the place of OGC's mark.
function useSchoolLogo(session: PlatformSession | null) {
  const key = session?.orgId ?? "";
  const [url, setUrl] = useState<string | null>(() => (key ? (logoSeen.get(key) ?? null) : null));
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((n) => n + 1);
    window.addEventListener(BRANDING_EVENT, on);
    return () => window.removeEventListener(BRANDING_EVENT, on);
  }, []);
  useEffect(() => {
    if (!session) {
      setUrl(null);
      return;
    }
    if (logoSeen.has(session.orgId)) {
      setUrl(logoSeen.get(session.orgId) ?? null);
      return;
    }
    let live = true;
    (async () => {
      try {
        const b = await platformApi.branding(session);
        const u = b.logoImageId ? await platformApi.mediaImageUrl(session, b.logoImageId) : null;
        logoSeen.set(session.orgId, u);
        if (live) setUrl(u);
      } catch {
        /* no logo shown: the OGC mark stays */
      }
    })();
    return () => {
      live = false;
    };
  }, [session, tick]);
  return url;
}

export function Shell({ children }: { children: ReactNode }) {
  const { session, setSession } = useSession();
  usePackageTerms(session);
  const t = useT();
  const nav = useNavigate();
  const location = useLocation();
  const production = useProduction();
  const [open, setOpen] = useState(false);
  // Desktop side menu: a rail of icons by default (owner, 19/12); the choice is kept per browser.
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === "expanded";
    } catch {
      return false;
    }
  });
  const setRail = (v: boolean) => {
    setExpanded(v);
    try {
      localStorage.setItem(RAIL_KEY, v ? "expanded" : "collapsed");
    } catch {
      /* private mode */
    }
  };
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const signOut = () => {
    if (!session) return;
    // IIOS revokes the grant (A2b-3); the browser forgets it either way.
    void platformApi.signout(session);
    setSession(null);
    nav("/login");
  };
  const navSession = useNavSession(session);
  const k12 = usePackages(session).includes("k12");
  const groups = navSession ? navFor({ ...navSession, k12 }) : [];
  const chatUnread = useChatUnread(
    session,
    groups.some((g) => g.items.some((i) => i.to === "/chat")),
  );
  const badges: Record<string, number> = chatUnread ? { "/chat": chatUnread } : {};
  const home = navSession?.platformOrg ? "/platform" : session ? homeFor(session.role) : "/login";
  // ADR-056: in the OGC Platform organization, school pages do not exist — go to the platform's
  useEffect(() => {
    if (
      navSession?.platformOrg &&
      !PLATFORM_PATHS.some((p) => location.pathname === p || location.pathname.startsWith(`${p}/`))
    )
      nav("/platform", { replace: true });
  }, [navSession?.platformOrg, location.pathname, nav]);
  // BR-1c (owner 22/12): a school's own logo stands in for OGC's; without one, OGC's mark reads
  // "Learning" (the wordmark hides on a phone). The OGC Platform organization keeps "Platform".
  const schoolLogo = useSchoolLogo(
    session && navSession && !navSession.platformOrg ? session : null,
  );
  const isPlatform = !!navSession?.platformOrg;
  const logo = (
    <Link
      to={home}
      aria-label={
        schoolLogo && session ? session.orgName : isPlatform ? "OGC Platform" : "OGC Learning"
      }
      className="flex shrink-0 items-center"
    >
      {schoolLogo && session ? (
        <img
          src={schoolLogo}
          alt={session.orgName}
          className="h-9 max-w-[9rem] object-contain sm:h-10 sm:max-w-[11rem]"
        />
      ) : (
        <OgcLogo
          wordmark={isPlatform ? "Platform" : "Learning"}
          wordmarkClassName="hidden sm:inline"
        />
      )}
    </Link>
  );
  const footer = (
    <p className="text-xs text-muted">
      {schoolLogo ? `${session?.orgName} · ` : ""}
      {t("Powered by OGC")} · build {__OGC_BUILD__} · {production ? "production" : "staging"}
    </p>
  );

  return (
    <div className="relative isolate min-h-full bg-bg text-fg">
      <BackgroundLayer />
      {production ? null : (
        <div className="border-b border-border bg-amber-weak px-3 py-1 text-center text-xs text-amber-ink">
          {t("STAGING · synthetic data · mock sign-in · not for real learner data")}
        </div>
      )}
      <div className="flex min-h-full">
        {session ? (
          <aside
            className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-surface py-4 transition-[width] print:!hidden lg:flex ${
              expanded ? "w-60 px-3" : "w-16 px-2"
            }`}
          >
            <div
              className={`mb-4 flex items-center ${expanded ? "justify-between px-2" : "justify-center"}`}
            >
              {expanded ? logo : null}
              <button
                type="button"
                className="flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
                aria-label={t(expanded ? "Collapse menu" : "Expand menu")}
                aria-expanded={expanded}
                title={t(expanded ? "Collapse menu" : "Expand menu")}
                onClick={() => setRail(!expanded)}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                  {expanded ? (
                    <path
                      d="M12.5 5l-5 5 5 5"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : (
                    <path
                      d="M3 5h14M3 10h14M3 15h14"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  )}
                </svg>
              </button>
            </div>
            <nav
              aria-label={t("Main menu")}
              className="-mx-2 flex-1 overflow-y-auto overflow-x-hidden px-2 py-1"
            >
              <NavGroups groups={groups} compact={!expanded} badges={badges} />
            </nav>
            <div className={`mt-4 ${expanded ? "space-y-3 px-2" : "flex justify-center"}`}>
              {expanded ? (
                <>
                  <LangSwitch />
                  {footer}
                </>
              ) : (
                <LangToggle />
              )}
            </div>
          </aside>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-surface px-4 py-3 print:hidden sm:px-6">
            {session ? (
              <button
                type="button"
                className="-ml-1 rounded-ogc p-2 text-fg hover:bg-surface-2 lg:hidden"
                aria-label={t("Open menu")}
                aria-expanded={open}
                onClick={() => setOpen(true)}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                  <path
                    d="M3 5h14M3 10h14M3 15h14"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            ) : null}
            <div className={session && expanded ? "lg:hidden" : ""}>{logo}</div>
            {/* GU-2: a parent picks the child the pages show */}
            {session?.role === "guardian" ? <ChildSwitcher session={session} /> : null}
            <div className="flex-1" />
            {session ? (
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <AppLauncher session={navSession ?? session} />
                <UserMenu session={session} onSignOut={signOut} />
              </div>
            ) : (
              <LangSwitch />
            )}
          </header>

          <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 print:max-w-none print:p-0 sm:px-6">
            {session && !navSession?.platformOrg ? <TrialBanner /> : null}
            {children}
          </main>
          <footer className={`px-4 pb-6 sm:px-6 ${session && expanded ? "lg:hidden" : ""}`}>
            {footer}
          </footer>
        </div>
      </div>

      {session ? <InstallPrompt /> : null}
      {session && open ? (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={t("Main menu")}
        >
          <button
            type="button"
            aria-label={t("Close menu")}
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-surface px-3 py-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between px-2">
              {logo}
              <button
                type="button"
                className="rounded-ogc p-2 hover:bg-surface-2"
                aria-label={t("Close menu")}
                onClick={() => setOpen(false)}
              >
                <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
                  <path
                    d="M5 5l10 10M15 5L5 15"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
            <div className="mb-4 rounded-ogc bg-surface-2 px-3 py-2">
              <p className="truncate text-sm font-semibold">{session.displayName}</p>
              <p className="truncate text-xs text-muted">
                {t(roleLabel(session))} · {session.orgName}
              </p>
            </div>
            <nav aria-label={t("Main menu")} className="flex-1 overflow-y-auto">
              <NavGroups groups={groups} badges={badges} />
            </nav>
            <div className="mt-4 flex items-center justify-between gap-2 px-2">
              <LangSwitch />
              <button
                type="button"
                className="rounded-full border border-border px-3 py-1.5 text-sm"
                onClick={signOut}
              >
                {t("Sign out")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
