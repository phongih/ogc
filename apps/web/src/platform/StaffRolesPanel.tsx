/*
 * AR-2 (owner 27/12): the administrator gives each staff member department roles. Their access is
 * the union of the roles' actions; no role = "Basic" (own profile, staff directory, letters).
 * Staff from before roles keep full access until the administrator assigns them.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { platformApi, type StaffAccessRow, type StaffAccessView } from "./client";
import { useSession } from "./App";
import { useT } from "../i18n";

const STATE_LABEL: Record<StaffAccessRow["state"], string> = {
  admin: "Administrator (full access)",
  legacy: "Full access (no roles yet)",
  basic: "Basic (no staff access)",
  roles: "By roles",
  school_admin: "School Admin (full access)",
};

export function StaffRolesPanel() {
  const t = useT();
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["staff-roles", session?.orgId],
    queryFn: () => platformApi.staffRoles(session!),
    enabled: !!session?.orgAdmin && open,
  });
  if (!session?.orgAdmin) return null;
  return (
    <section className="rounded-ogc-lg border border-border bg-surface p-4 text-sm shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t("Staff roles and access")}</h2>
          <p className="text-xs text-muted">
            {t(
              "A staff member's access is the sum of their department roles. Without a role they have Basic access (their own profile) until you give them roles.",
            )}
          </p>
        </div>
        <button
          type="button"
          className="rounded-ogc border border-border px-3 py-1.5 text-xs font-semibold hover:bg-surface-2"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          {open ? t("Hide") : t("Show staff roles")}
        </button>
      </div>
      {open ? (
        q.isLoading ? (
          <p className="mt-3 text-muted">{t("Loading")}</p>
        ) : q.data ? (
          <ul className="mt-3 divide-y divide-border">
            {q.data.staff.map((m) => (
              <StaffRow key={m.principalId} m={m} v={q.data} />
            ))}
            {q.data.staff.length === 0 ? (
              <li className="py-2 text-muted">{t("No staff yet.")}</li>
            ) : null}
          </ul>
        ) : (
          <p className="mt-3 text-danger">{t("Could not load staff roles.")}</p>
        )
      ) : null}
    </section>
  );
}

function StaffRow({ m, v }: { m: StaffAccessRow; v: StaffAccessView }) {
  const t = useT();
  const { session } = useSession();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [roles, setRoles] = useState<string[]>(m.roles);
  const [centers, setCenters] = useState<string[]>(m.centers);
  const [problem, setProblem] = useState("");
  const label = (k: string) => t(v.roles.find((r) => r.key === k)?.label ?? k);
  const scoped = useMemo(
    () => roles.some((k) => v.roles.find((r) => r.key === k)?.scoped),
    [roles, v.roles],
  );
  const departments = useMemo(() => [...new Set(v.roles.map((r) => r.department))], [v.roles]);
  const save = useMutation({
    mutationFn: () =>
      platformApi.setStaffRoles(session!, m.principalId, roles, scoped ? centers : []),
    onSuccess: (r) => {
      if (r.ok) {
        setEditing(false);
        setProblem("");
        void qc.invalidateQueries({ queryKey: ["staff-roles"] });
      } else
        setProblem(
          r.detail === "centers_required"
            ? t("Choose the campuses for the campus role.")
            : r.reason === "self"
              ? t("You cannot change your own access.")
              : t("Could not save the roles."),
        );
    },
    onError: () => setProblem(t("Could not save the roles.")),
  });
  const toggle = (list: string[], k: string) =>
    list.includes(k) ? list.filter((x) => x !== k) : [...list, k];
  const me = m.principalId === session?.principalId;
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{m.name}</span>
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">
          {t(STATE_LABEL[m.state])}
        </span>
        {m.state === "roles"
          ? m.roles.map((k) => (
              <span key={k} className="rounded-full bg-brand-weak px-2 py-0.5 text-xs">
                {label(k)}
              </span>
            ))
          : null}
        {m.state !== "admin" && !me && !editing ? (
          <button
            type="button"
            className="ml-auto text-xs font-semibold text-brand hover:underline"
            onClick={() => {
              setRoles(m.roles);
              setCenters(m.centers);
              setEditing(true);
            }}
          >
            {t("Change roles")}
          </button>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-2 space-y-2 rounded-ogc border border-border p-3">
          {departments.map((d) => (
            <fieldset key={d} className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <legend className="mb-1 w-full text-xs font-semibold text-muted">{t(d)}</legend>
              {v.roles
                .filter((r) => r.department === d)
                .map((r) => (
                  <label key={r.key} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={roles.includes(r.key)}
                      onChange={() => setRoles((x) => toggle(x, r.key))}
                    />
                    {t(r.label)}
                  </label>
                ))}
            </fieldset>
          ))}
          {scoped ? (
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <legend className="mb-1 w-full text-xs font-semibold text-muted">
                {t("Campuses for the campus role")}
              </legend>
              {v.centers.map((c) => (
                <label key={c.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={centers.includes(c.id)}
                    onChange={() => setCenters((x) => toggle(x, c.id))}
                  />
                  {c.name}
                </label>
              ))}
            </fieldset>
          ) : null}
          <p className="text-xs text-muted">
            {roles.length === 0
              ? t("No role: Basic access only.")
              : roles.includes("school_admin")
                ? t("School Admin: full staff access.")
                : t("Access: the sum of the chosen roles.")}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={save.isPending}
              className="rounded-ogc bg-brand px-3 py-1.5 text-xs font-semibold text-brand-fg disabled:opacity-50"
              onClick={() => save.mutate()}
            >
              {t("Save roles")}
            </button>
            <button
              type="button"
              className="text-xs text-muted hover:underline"
              onClick={() => setEditing(false)}
            >
              {t("Cancel")}
            </button>
            {problem ? <span className="text-xs text-danger">{problem}</span> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}
