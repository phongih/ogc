// Platform shell (UI-1): a grouped menu on the left on a wide screen, a drawer on a phone, a top bar
// with the signed-in member, the language switch and sign-out. Which links a member sees is display
// only: the API and IIOS decide every request.
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { OgcLogo } from "../ui";
import { useI18n, useT, type Lang } from "../i18n";
import { platformApi } from "./client";
import type { PlatformSession } from "./session";
import { homeFor, useSession } from "./App";
import { AppLauncher } from "./AppLauncher";
import { AppIcon, TONE, TONE_CLASS } from "./appIcons";

interface NavItem {
  to: string;
  label: string;
}
interface NavGroup {
  title: string;
  items: NavItem[];
}

/** The menu for a member, in groups. Exported for tests. */
export function navFor(s: Pick<PlatformSession, "role" | "orgAdmin">): NavGroup[] {
  const g: NavGroup[] = [];
  if (s.role === "staff") {
    g.push(
      {
        title: "Teaching & learning",
        items: [
          { to: "/schedule", label: "Schedule" },
          { to: "/makeups", label: "Make-ups" },
          { to: "/courses", label: "Courses" },
          { to: "/students", label: "Students" },
        ],
      },
      {
        title: "Enrolment & finance",
        items: [
          { to: "/admissions", label: "Admissions" },
          { to: "/billing", label: "Billing" },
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
        ],
      },
    );
  }
  if (s.role === "teacher")
    g.push({
      title: "Teaching",
      items: [
        { to: "/teaching", label: "Teaching" },
        { to: "/courses", label: "Courses" },
        { to: "/students", label: "Students" },
        { to: "/public-profile", label: "Public profile" },
      ],
    });
  if (s.role === "learner")
    g.push({
      title: "Learning",
      items: [
        { to: "/home", label: "Home" },
        { to: "/my-courses", label: "My courses" },
        { to: "/my-makeups", label: "Make-ups" },
        { to: "/my-rewards", label: "Rewards" },
      ],
    });
  if (s.role === "guardian")
    g.push({
      title: "My child",
      items: [
        { to: "/consent", label: "Consent" },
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
        { to: "/iios", label: "IIOS" },
        { to: "/access", label: "Access" },
      ],
    });
  return g;
}

export const roleLabel = (s: Pick<PlatformSession, "role" | "orgAdmin">) =>
  s.orgAdmin
    ? "Admin"
    : ({ staff: "Staff", teacher: "Teacher", learner: "Learner", guardian: "Parent" } as Record<string, string>)[s.role] ??
      s.role;

/** Is the API serving production? (ADR-046 F6) Until it says so, the shell keeps the staging label. */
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
    <div role="group" aria-label={t("Language")} className={`inline-flex rounded-full border border-border bg-surface p-0.5 ${className}`}>
      {opt("vi", "VI")}
      {opt("en", "EN")}
    </div>
  );
}

function NavGroups({ groups }: { groups: NavGroup[] }) {
  const t = useT();
  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-2">{t(g.title)}</p>
          <ul className="space-y-0.5">
            {g.items.map((it) => (
              <li key={it.to}>
                <NavLink
                  to={it.to}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-ogc px-2.5 py-1.5 text-sm transition ${
                      isActive ? "bg-brand-weak font-semibold text-brand-ink" : "text-fg hover:bg-surface-2"
                    }`
                  }
                >
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${TONE_CLASS[TONE[it.to] ?? "ink"]}`}>
                    <AppIcon to={it.to} size={16} />
                  </span>
                  {t(it.label)}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function Shell({ children }: { children: ReactNode }) {
  const { session, setSession } = useSession();
  const t = useT();
  const nav = useNavigate();
  const location = useLocation();
  const production = useProduction();
  const [open, setOpen] = useState(false);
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
  const groups = session ? navFor(session) : [];
  const home = session ? homeFor(session.role) : "/login";
  const logo = (
    <Link to={home} aria-label="OGC Platform" className="shrink-0">
      <OgcLogo wordmark="Platform" />
    </Link>
  );
  const footer = (
    <p className="text-xs text-muted">
      OGC Platform · build {__OGC_BUILD__} · {production ? "production" : "staging"}
    </p>
  );

  return (
    <div className="min-h-full bg-bg text-fg">
      {production ? null : (
        <div className="border-b border-border bg-amber-weak px-3 py-1 text-center text-xs text-amber-ink">
          {t("STAGING · synthetic data · mock sign-in · not for real learner data")}
        </div>
      )}
      <div className="flex min-h-full">
        {session ? (
          <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-surface px-3 py-5 lg:flex">
            <div className="mb-6 px-2">{logo}</div>
            <nav aria-label={t("Main menu")} className="flex-1 overflow-y-auto">
              <NavGroups groups={groups} />
            </nav>
            <div className="mt-4 space-y-3 px-2">
              <LangSwitch />
              {footer}
            </div>
          </aside>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-surface px-4 py-3 sm:px-6">
            {session ? (
              <button
                type="button"
                className="-ml-1 rounded-ogc p-2 text-fg hover:bg-surface-2 lg:hidden"
                aria-label={t("Open menu")}
                aria-expanded={open}
                onClick={() => setOpen(true)}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
            ) : null}
            <div className={session ? "lg:hidden" : ""}>{logo}</div>
            <div className="flex-1" />
            {session ? (
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <AppLauncher session={session} />
                <div className="hidden min-w-0 text-right sm:block" data-testid="who">
                  <p className="truncate text-sm font-semibold">{session.displayName}</p>
                  <p className="truncate text-xs text-muted">
                    {t(roleLabel(session))} · {session.orgName}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-weak text-xs font-bold text-brand-ink"
                >
                  {initials(session.displayName)}
                </span>
                <button
                  type="button"
                  className="hidden rounded-full border border-border px-3 py-1.5 text-sm hover:bg-surface-2 sm:inline-flex"
                  onClick={signOut}
                >
                  {t("Sign out")}
                </button>
              </div>
            ) : (
              <LangSwitch />
            )}
          </header>

          <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6">{children}</main>
          <footer className={`px-4 pb-6 sm:px-6 ${session ? "lg:hidden" : ""}`}>{footer}</footer>
        </div>
      </div>

      {session && open ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={t("Main menu")}>
          <button type="button" aria-label={t("Close menu")} className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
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
                  <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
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
              <NavGroups groups={groups} />
            </nav>
            <div className="mt-4 flex items-center justify-between gap-2 px-2">
              <LangSwitch />
              <button type="button" className="rounded-full border border-border px-3 py-1.5 text-sm" onClick={signOut}>
                {t("Sign out")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
