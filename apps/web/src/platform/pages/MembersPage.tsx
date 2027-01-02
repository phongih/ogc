// User management (OGC-ADR-049): members, classes and guardian verification for the Org Admin.
// Changes are QUEUED and applied by the directory worker on the server within about a minute; the
// page shows each request's outcome. Guardian verification is decided by the IIOS kernel (D-14):
// it must be done by a staff member who is not the guardian.
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button, Card, ErrorState, PageHeader, Spinner, StatTile } from "../../ui";
import { Card as ToneCard } from "./DashboardPage";
import { RosterImport } from "../RosterImport";
import { StaffRolesPanel } from "../StaffRolesPanel";
import { Avatar } from "../avatars";
import {
  ApiError,
  platformApi,
  type ConsentMethod,
  type Member,
  type MemberRole,
  type MembersView,
} from "../client";
import { useSession, useSignedIn } from "../App";
import { usePackages } from "../packages";
import { SchoolClasses } from "./SchoolClasses";
import { publicOrigin } from "../miniapp";
import { useI18n, useT, type T } from "../../i18n";

const ROLE_LABEL: Record<MemberRole, string> = {
  admin: "Admin",
  staff: "Staff",
  teacher: "Teacher",
  learner: "Learner",
  guardian: "Parent / guardian",
};
const ROLE_GROUP: Record<MemberRole, string> = {
  admin: "Admins",
  staff: "Staff",
  teacher: "Teachers",
  learner: "Learners",
  guardian: "Parents / guardians",
};
const SIGN_IN_LABEL = { linked: "Signed in", invited: "Invited", none: "No sign-in" } as const;
const REASON: Record<string, string> = {
  guardian_name_required: "Enter the parent's name.",
  no_consent: "There is no recorded consent to withdraw.",
  not_configured: "This is not available on the server yet.",
  email_in_use: "This e-mail is already used by another member.",
  email_required: "An e-mail (Google account) is required for this role.",
  bad_phone: "That mobile number does not look right (8–15 digits, + allowed).",
  bad_email: "That is not a valid e-mail address.",
  learner_cap: "The school has reached the learner limit of its package (15; K-12 schools 400).",
  center_required: "Choose a center for a staff member.",
  unknown_center: "Unknown center.",
  unknown_class: "Unknown class.",
  unknown_teacher: "Unknown teacher.",
  unknown_learner: "Unknown learner.",
  unknown_guardian: "Unknown parent.",
  unknown_person: "Unknown member.",
  guardian_needs_learner: "Choose at least one child for a parent.",
  cannot_deactivate_self: "You cannot remove your own access.",
  id_taken: "This id already exists.",
  link_not_verified: "The parent link is not verified yet.",
  self_verify:
    "You cannot verify this parent: you are the same person. Another staff member must do it.",
  refused: "The directory refused this verification.",
  not_staff: "Only staff members can verify parents.",
};
const reasonOf = (t: T, e: unknown) =>
  e instanceof ApiError
    ? t(
        REASON[String((e.body as { error?: unknown } | null)?.error)] ??
          "Request failed ({status}).",
        { status: e.status },
      )
    : t("Request failed.");
const KIND_LABEL: Record<string, string> = {
  add_person: "Add member",
  add_class: "Create class",
  set_class_teacher: "Change teacher",
  add_to_class: "Add to class",
  remove_from_class: "Remove from class",
  deactivate_person: "Remove access",
  reactivate_person: "Restore access",
  link_guardian_ogc: "Parent link verified",
  open_center: "Open a center",
};
const plainText = (x: string) =>
  x
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
const input =
  "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-weak";

const TONE = {
  ok: "bg-success-weak text-success-ink",
  wait: "bg-amber-weak text-amber-ink",
  bad: "bg-danger-weak text-danger",
  plain: "bg-surface-2 text-muted",
} as const;
function Pill({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[tone]}`}
    >
      {children}
    </span>
  );
}
function SignInBadge({ state }: { state: keyof typeof SIGN_IN_LABEL }) {
  const t = useT();
  return (
    <Pill tone={state === "linked" ? "ok" : state === "invited" ? "wait" : "plain"}>
      {t(SIGN_IN_LABEL[state])}
    </Pill>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  const t = useT();
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="text-muted">{t(label)}</span>
      {children}
    </label>
  );
}

function useDirectory() {
  const { session } = useSession();
  const qc = useQueryClient();
  const view = useQuery({
    queryKey: ["members", session?.orgId],
    queryFn: () => platformApi.members(session!),
    enabled: !!session,
    // while something is queued, look again every few seconds
    refetchInterval: (q) =>
      (q.state.data as MembersView | undefined)?.requests.some((r) => r.state === "pending")
        ? 5000
        : false,
  });
  const change = useMutation({
    mutationFn: (c: { kind: string; payload: Record<string, unknown> }) =>
      platformApi.directoryChange(session!, c.kind, c.payload),
    onSettled: () => qc.invalidateQueries({ queryKey: ["members"] }),
  });
  return { session, view, change };
}

function AddMember({
  v,
  onAdd,
  busy,
}: {
  v: MembersView;
  onAdd: (p: Record<string, unknown>) => void;
  busy: boolean;
}) {
  const t = useT();
  const [role, setRole] = useState<MemberRole>("teacher");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [center, setCenter] = useState(v.centers[0]?.id ?? "");
  const [same, setSame] = useState("");
  const [children, setChildren] = useState<string[]>([]);
  // GU-1: a learner comes with a parent (one already here, or a new one) in the same step
  const [parentMode, setParentMode] = useState<"none" | "existing" | "new">("none");
  const [parentIds, setParentIds] = useState<string[]>([]);
  const [parentName, setParentName] = useState("");
  const [parentEmail, setParentEmail] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const fam = useFamily();
  const learners = v.members.filter((m) => m.role === "learner");
  const guardians = v.members.filter((m) => m.role === "guardian");
  const others = v.members.filter((m) => m.role !== "learner");
  const reset = () => {
    setName("");
    setEmail("");
    setSame("");
    setChildren([]);
    setParentMode("none");
    setParentIds([]);
    setParentName("");
    setParentEmail("");
    setParentPhone("");
    setPhone("");
  };
  const submit = () => {
    if (role === "learner" && parentMode !== "none") {
      fam.mutate(
        {
          learner: { name: name.trim(), ...(email.trim() ? { email: email.trim() } : {}) },
          ...(parentMode === "existing" ? { existingGuardians: parentIds } : {}),
          ...(parentMode === "new"
            ? {
                newGuardian: {
                  name: parentName.trim(),
                  email: parentEmail.trim(),
                  ...(parentPhone.trim() ? { phone: parentPhone.trim() } : {}),
                },
              }
            : {}),
        },
        { onSuccess: reset },
      );
      return;
    }
    onAdd({
      role,
      name: name.trim(),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(role === "staff" ? { center } : {}),
      ...(same ? { samePersonAs: same } : {}),
      ...(role === "guardian" ? { learners: children } : {}),
      ...(role === "guardian" && phone.trim() ? { phone: phone.trim() } : {}),
    });
    setName("");
    setEmail("");
    setPhone("");
    setSame("");
    setChildren([]);
  };
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Role">
          <select
            className={input}
            value={role}
            onChange={(e) => setRole(e.target.value as MemberRole)}
          >
            {(["teacher", "staff", "guardian", "learner", "admin"] as const).map((r) => (
              <option key={r} value={r}>
                {t(ROLE_LABEL[r])}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Full name">
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={role === "learner" ? "Sign-in e-mail (optional)" : "Sign-in e-mail"}>
          <input
            className={input}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {role === "guardian" ? (
          <Field label="Mobile (optional)">
            <input
              className={input}
              type="tel"
              inputMode="tel"
              autoComplete="off"
              placeholder="09xx xxx xxx"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
        ) : null}
        {role === "staff" ? (
          <Field label="Center">
            <select className={input} value={center} onChange={(e) => setCenter(e.target.value)}>
              {v.centers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {role !== "learner" ? (
          <Field label="Same person as (optional)">
            <select className={input} value={same} onChange={(e) => setSame(e.target.value)}>
              <option value="">{t("— a new person —")}</option>
              {others.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({t(ROLE_LABEL[m.role])})
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      {role === "guardian" ? (
        <fieldset className="mt-3 text-sm">
          <legend className="mb-1 text-muted">
            {t("Children (the link is verified afterwards by another staff member)")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {learners.map((l) => (
              <label
                key={l.id}
                className="flex items-center gap-2 rounded-full border border-border px-3 py-1"
              >
                <input
                  type="checkbox"
                  checked={children.includes(l.id)}
                  onChange={(e) =>
                    setChildren((c) =>
                      e.target.checked ? [...c, l.id] : c.filter((x) => x !== l.id),
                    )
                  }
                />
                {l.name}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {role === "learner" ? (
        <fieldset className="mt-3 space-y-2 text-sm">
          <legend className="mb-1 text-muted">{t("Parent / guardian")}</legend>
          <div className="flex flex-wrap gap-1.5">
            {(["none", "existing", "new"] as const)
              .filter((x) => x !== "existing" || guardians.length)
              .map((x) => (
                <button
                  key={x}
                  type="button"
                  aria-pressed={parentMode === x}
                  onClick={() => setParentMode(x)}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    parentMode === x
                      ? "border-brand bg-brand-weak font-semibold"
                      : "border-border bg-surface"
                  }`}
                >
                  {t(
                    x === "none"
                      ? "Later"
                      : x === "existing"
                        ? "A parent already here (a sibling's)"
                        : "A new parent",
                  )}
                </button>
              ))}
          </div>
          {parentMode === "existing" ? (
            <div className="flex flex-wrap gap-1.5">
              {guardians.map((g) => {
                const on = parentIds.includes(g.id);
                return (
                  <label
                    key={g.id}
                    className={`relative cursor-pointer rounded-full border px-3 py-1 text-xs ${
                      on ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="absolute inset-0 cursor-pointer opacity-0"
                      checked={on}
                      onChange={() =>
                        setParentIds((p) => (on ? p.filter((x) => x !== g.id) : [...p, g.id]))
                      }
                    />
                    {g.name}
                    {g.children?.length ? ` · ${g.children.map((c) => c.name).join(", ")}` : ""}
                  </label>
                );
              })}
            </div>
          ) : null}
          {parentMode === "new" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Parent's full name">
                <input
                  className={input}
                  value={parentName}
                  onChange={(e) => setParentName(e.target.value)}
                />
              </Field>
              <Field label="Parent's sign-in e-mail">
                <input
                  className={input}
                  type="email"
                  value={parentEmail}
                  onChange={(e) => setParentEmail(e.target.value)}
                />
              </Field>
              <Field label="Parent's mobile (optional)">
                <input
                  className={input}
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  placeholder="09xx xxx xxx"
                  value={parentPhone}
                  onChange={(e) => setParentPhone(e.target.value)}
                />
              </Field>
            </div>
          ) : null}
        </fieldset>
      ) : null}
      {fam.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {reasonOf(t, fam.error)}
        </p>
      ) : null}
      <p className="mt-3 text-xs text-muted">
        {t(
          "Use another Google account if this person already has a role here (for example an owner who is also a parent): one Google account signs in as one member.",
        )}
      </p>
      <Button
        className="mt-3"
        disabled={
          busy ||
          fam.isPending ||
          !name.trim() ||
          (role !== "learner" && !email.trim()) ||
          (role === "learner" && parentMode === "existing" && !parentIds.length) ||
          (role === "learner" &&
            parentMode === "new" &&
            (!parentName.trim() || !/.+@.+\..+/.test(parentEmail.trim())))
        }
        onClick={submit}
      >
        {t("Add")}
      </Button>
    </div>
  );
}

const METHOD_LABEL: Record<ConsentMethod, string> = {
  paper: "Signed paper form",
  zalo: "Zalo message",
  in_person: "In person at the center",
  phone: "Phone call",
  other: "Other",
};

/** A learner's parent consent (ADR-050): recorded by the center — the parent needs no account. */
function ConsentLine({ m }: { m: Member }) {
  const { t, locale } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [guardianName, setGuardianName] = useState("");
  const [method, setMethod] = useState<ConsentMethod>("paper");
  const [note, setNote] = useState("");
  const done = () => void qc.invalidateQueries({ queryKey: ["members"] });
  const record = useMutation({
    mutationFn: () =>
      platformApi.recordConsent(session!, {
        learner: m.id,
        method,
        guardianName: guardianName.trim(),
        note: note.trim(),
      }),
    onSuccess: () => {
      setOpen(false);
      done();
    },
  });
  const revoke = useMutation({
    mutationFn: () => platformApi.revokeConsent(session!, m.id),
    onSuccess: done,
  });
  const c = m.consent;
  const staff = session?.role === "staff";
  return (
    <div className="w-full text-sm">
      {c?.center ? (
        <span className="flex flex-wrap items-center gap-2">
          <Pill tone="ok">{t("Parent consent recorded")}</Pill>
          <span className="text-muted">
            {c.center.guardianName} · {t(METHOD_LABEL[c.center.method])} ·{" "}
            {new Date(c.center.recordedAt).toLocaleDateString(locale)}
            {c.center.note ? ` · ${c.center.note}` : ""}
          </span>
          {staff ? (
            <Button
              variant="ghost"
              disabled={revoke.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    t("Withdraw the consent for {name}? They will not be able to sign in.", {
                      name: m.name,
                    }),
                  )
                )
                  revoke.mutate();
              }}
            >
              {t("Withdraw consent")}
            </Button>
          ) : null}
        </span>
      ) : c?.parent ? (
        <Pill tone="ok">{t("Parent consented from their account")}</Pill>
      ) : open ? (
        <div className="mt-1 grid gap-2 rounded-ogc border border-border bg-surface-2 p-3 sm:grid-cols-2">
          <Field label="Parent's name">
            <input
              className={input}
              value={guardianName}
              onChange={(e) => setGuardianName(e.target.value)}
            />
          </Field>
          <Field label="How the parent agreed">
            <select
              className={input}
              value={method}
              onChange={(e) => setMethod(e.target.value as ConsentMethod)}
            >
              {(Object.keys(METHOD_LABEL) as ConsentMethod[]).map((k) => (
                <option key={k} value={k}>
                  {t(METHOD_LABEL[k])}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Note (optional, e.g. form number)">
            <input
              className={input}
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Button
              disabled={record.isPending || !guardianName.trim()}
              onClick={() => record.mutate()}
            >
              {t("Record consent")}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t("Cancel")}
            </Button>
          </div>
          {record.isError ? (
            <p role="alert" className="text-danger sm:col-span-2">
              {reasonOf(t, record.error)}
            </p>
          ) : null}
        </div>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          <Pill tone="wait">{t("No parent consent yet — cannot sign in")}</Pill>
          {staff ? (
            <Button variant="ghost" onClick={() => setOpen(true)}>
              {t("Parent agreed")}
            </Button>
          ) : null}
        </span>
      )}
    </div>
  );
}

function VerifyButton({
  guardian,
  learner,
  learners,
}: {
  guardian: string;
  learner: string;
  /** GU-1: verify several children of one parent with the same check */
  learners?: string[];
}) {
  const t = useT();
  const { session } = useSession();
  const qc = useQueryClient();
  const [evidence, setEvidence] = useState("");
  const [open, setOpen] = useState(false);
  const verify = useMutation({
    mutationFn: async () => {
      for (const l of learners?.length ? learners : [learner])
        await platformApi.verifyGuardian(session!, guardian, l, evidence.trim());
    },
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ["members"] });
    },
  });
  if (session?.role !== "staff") return null;
  return open ? (
    <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <input
        className={input}
        placeholder={t("How was this checked? (no personal data)")}
        aria-label={t("Verification evidence")}
        value={evidence}
        onChange={(e) => setEvidence(e.target.value)}
      />
      <Button
        variant="ghost"
        disabled={verify.isPending || evidence.trim().length < 3}
        onClick={() => verify.mutate()}
      >
        {t("Confirm")}
      </Button>
      {verify.isError ? (
        <span role="alert" className="text-danger">
          {reasonOf(t, verify.error)}
        </span>
      ) : null}
    </span>
  ) : (
    <Button variant="ghost" onClick={() => setOpen(true)}>
      {learners && learners.length > 1
        ? t("Verify all ({n})", { n: learners.length })
        : t("Verify")}
    </Button>
  );
}

/* GU-1 (owner 23/12): families with several children. A parent already here claims more
   children; a learner gets an existing or a new parent; links still wait for another staff
   member to verify them (D-14), and each child still needs a parent's consent (ADR-050). */
async function addFamily(
  s: NonNullable<ReturnType<typeof useSession>["session"]>,
  f: {
    learner?: { name: string; email?: string };
    learnerIds?: string[];
    existingGuardians?: string[];
    newGuardian?: { name: string; email: string; phone?: string };
    guardian?: string;
  },
) {
  const ids = [...(f.learnerIds ?? [])];
  if (f.learner) {
    const r = await platformApi.directoryChange(s, "add_person", {
      role: "learner",
      name: f.learner.name,
      ...(f.learner.email ? { email: f.learner.email } : {}),
    });
    if (r.id) ids.push(r.id);
  }
  if (!ids.length) return;
  for (const g of [...(f.existingGuardians ?? []), ...(f.guardian ? [f.guardian] : [])])
    await platformApi.directoryChange(s, "claim_guardian", { guardian: g, learners: ids });
  if (f.newGuardian)
    await platformApi.directoryChange(s, "add_person", {
      role: "guardian",
      name: f.newGuardian.name,
      email: f.newGuardian.email,
      learners: ids,
      ...(f.newGuardian.phone ? { phone: f.newGuardian.phone } : {}),
    });
}

function useFamily() {
  const { session } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (f: Parameters<typeof addFamily>[1]) => addFamily(session!, f),
    onSettled: () => qc.invalidateQueries({ queryKey: ["members"] }),
  });
}

/** On a parent's card: claim more children — existing learners, or a new one. */
function AddChildren({ g, v, onDone }: { g: Member; v: MembersView; onDone: () => void }) {
  const t = useT();
  const fam = useFamily();
  const have = new Set((g.children ?? []).map((c) => c.learner));
  const options = v.members.filter((m) => m.role === "learner" && !have.has(m.id));
  const [pick, setPick] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  const ready = pick.length > 0 || newName.trim().length > 0;
  return (
    <div className="space-y-3 rounded-xl bg-surface-2 p-3 text-sm">
      {options.length ? (
        <fieldset>
          <legend className="mb-1 text-xs text-muted">{t("Children already at the center")}</legend>
          <div className="flex flex-wrap gap-1.5">
            {options.map((l) => {
              const on = pick.includes(l.id);
              return (
                <label
                  key={l.id}
                  className={`relative cursor-pointer rounded-full border px-3 py-1 text-xs ${
                    on ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="absolute inset-0 cursor-pointer opacity-0"
                    checked={on}
                    onChange={() =>
                      setPick((p) => (on ? p.filter((x) => x !== l.id) : [...p, l.id]))
                    }
                  />
                  {l.name}
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
      <label className="block">
        <span className="text-xs text-muted">{t("Or a new child (name)")}</span>
        <input className={input} value={newName} onChange={(e) => setNewName(e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={!ready || fam.isPending}
          onClick={() =>
            fam.mutate(
              {
                guardian: g.id,
                learnerIds: pick,
                ...(newName.trim() ? { learner: { name: newName.trim() } } : {}),
              },
              { onSuccess: onDone },
            )
          }
        >
          {t("Add to the family")}
        </Button>
        <button type="button" className="text-xs text-muted hover:underline" onClick={onDone}>
          {t("Close")}
        </button>
        {fam.isError ? (
          <span role="alert" className="text-danger">
            {reasonOf(t, fam.error)}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        {t(
          "Each new link is verified by another staff member, and each child needs a parent's consent.",
        )}
      </p>
    </div>
  );
}

/** On a learner's card: link a parent — one already here (e.g. a sibling's), or a new one. */
function LinkParent({ l, v, onDone }: { l: Member; v: MembersView; onDone: () => void }) {
  const t = useT();
  const fam = useFamily();
  const linked = new Set(
    v.members.filter((g) => g.children?.some((c) => c.learner === l.id)).map((g) => g.id),
  );
  const parents = v.members.filter((m) => m.role === "guardian" && !linked.has(m.id));
  const [mode, setMode] = useState<"existing" | "new">(parents.length ? "existing" : "new");
  const [pick, setPick] = useState(parents[0]?.id ?? "");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const ready =
    mode === "existing" ? !!pick : name.trim().length > 0 && /.+@.+\..+/.test(email.trim());
  return (
    <div className="space-y-3 rounded-xl bg-surface-2 p-3 text-sm">
      <div role="group" className="flex flex-wrap gap-1.5">
        {(parents.length ? (["existing", "new"] as const) : (["new"] as const)).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={`rounded-full border px-3 py-1 text-xs ${
              mode === m ? "border-brand bg-brand-weak font-semibold" : "border-border bg-surface"
            }`}
          >
            {t(m === "existing" ? "A parent already here" : "A new parent")}
          </button>
        ))}
      </div>
      {mode === "existing" ? (
        <select
          aria-label={t("Parent")}
          className={input}
          value={pick}
          onChange={(e) => setPick(e.target.value)}
        >
          {parents.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
              {g.children?.length
                ? ` — ${t("parent of {names}", { names: g.children.map((c) => c.name).join(", ") })}`
                : ""}
            </option>
          ))}
        </select>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            <span className="text-xs text-muted">{t("Full name")}</span>
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            <span className="text-xs text-muted">{t("Sign-in e-mail")}</span>
            <input
              className={input}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={!ready || fam.isPending}
          onClick={() =>
            fam.mutate(
              mode === "existing"
                ? { guardian: pick, learnerIds: [l.id] }
                : { learnerIds: [l.id], newGuardian: { name: name.trim(), email: email.trim() } },
              { onSuccess: onDone },
            )
          }
        >
          {t("Link the parent")}
        </Button>
        <button type="button" className="text-xs text-muted hover:underline" onClick={onDone}>
          {t("Close")}
        </button>
        {fam.isError ? (
          <span role="alert" className="text-danger">
            {reasonOf(t, fam.error)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* M-1 (owner 22/12): the members page in the dashboard's style — tiles that filter, a "Needs
   attention" card with the action for each item (consent, parent verification, sign-in link),
   role chips with counts and a search, one card per member; "Add a member" opens on demand. */
type Focus = "" | "consent" | "verify" | "invited";
const ROLE_TONE: Record<MemberRole, 0 | 1 | 2 | 3 | 4> = {
  admin: 4,
  staff: 1,
  teacher: 0,
  guardian: 3,
  learner: 2,
};
const ROLE_ORDER = ["admin", "staff", "teacher", "guardian", "learner"] as const;
const noConsent = (m: Member) => m.role === "learner" && !m.consent?.center && !m.consent?.parent;
const unverified = (m: Member) => (m.children ?? []).filter((c) => !c.verified);

export function MembersPage() {
  const t = useT();
  const { session, view, change } = useDirectory();
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const [role, setRole] = useState<MemberRole | "">("");
  const [focus, setFocus] = useState<Focus>("");
  if (view.isLoading) return <Spinner label="Loading members" />;
  if (view.isError)
    return <ErrorState message="Could not load the members." onRetry={() => view.refetch()} />;
  const v = view.data!;
  const className = (id: string) => v.classes.find((c) => c.id === id)?.name ?? id;
  const removeAccess = (m: Member) => {
    if (
      window.confirm(
        t(
          "Remove {name}'s access? They are signed out at once, on every device and in Zalo, and can no longer sign in. You can restore it later.",
          { name: m.name },
        ),
      )
    )
      change.mutate({ kind: "deactivate_person", payload: { id: m.id } });
  };
  const learners = v.members.filter((m) => m.role === "learner");
  const consentTodo = v.members.filter(noConsent);
  const verifyTodo = v.members.flatMap((g) => unverified(g).map((c) => ({ g, c })));
  const invited = v.members.filter((m) => m.signIn === "invited");
  const staffMe = session?.role === "staff";
  const pick = (f: Focus) => setFocus((x) => (x === f ? "" : f));
  const q = plainText(find.trim());
  const shown = v.members.filter(
    (m) =>
      (!role || m.role === role) &&
      (!q || plainText(`${m.name} ${m.email ?? ""}`).includes(q)) &&
      (focus === "consent"
        ? noConsent(m)
        : focus === "verify"
          ? unverified(m).length > 0
          : focus === "invited"
            ? m.signIn === "invited"
            : true),
  );
  shown.sort(
    (a, b) =>
      ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name),
  );
  const todo = consentTodo.length + verifyTodo.length;
  return (
    <section className="space-y-5">
      <PageHeader
        title="Members"
        subtitle="Changes are applied by the server within about a minute."
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button type="button" className="text-left" onClick={() => setFocus("")}>
          <StatTile
            tone="blue"
            icon="users"
            label={t("Members")}
            value={v.members.length}
            hint={t("{n} learners · {m} parents", {
              n: learners.length,
              m: v.members.filter((m) => m.role === "guardian").length,
            })}
          />
        </button>
        <button
          type="button"
          className={`rounded-ogc-lg text-left ${focus === "consent" ? "ring-2 ring-brand" : ""}`}
          aria-pressed={focus === "consent"}
          onClick={() => pick("consent")}
        >
          <StatTile
            tone={consentTodo.length ? "red" : "green"}
            icon="check"
            label={t("Without parent consent")}
            value={consentTodo.length}
            hint={t("cannot sign in yet")}
          />
        </button>
        <button
          type="button"
          className={`rounded-ogc-lg text-left ${focus === "verify" ? "ring-2 ring-brand" : ""}`}
          aria-pressed={focus === "verify"}
          onClick={() => pick("verify")}
        >
          <StatTile
            tone={verifyTodo.length ? "orange" : "green"}
            icon="users"
            label={t("Parent links to verify")}
            value={verifyTodo.length}
            hint={t("by another staff member")}
          />
        </button>
        <button
          type="button"
          className={`rounded-ogc-lg text-left ${focus === "invited" ? "ring-2 ring-brand" : ""}`}
          aria-pressed={focus === "invited"}
          onClick={() => pick("invited")}
        >
          <StatTile
            tone="purple"
            icon="clock"
            label={t("Invited, not signed in")}
            value={invited.length}
            hint={t("send a Zalo link")}
          />
        </button>
      </div>

      {todo ? (
        <ToneCard
          title="Needs attention"
          sub={t("{n} things to do before everyone can sign in", { n: todo })}
          glyph="clock"
          tone="red"
        >
          <ul className="divide-y divide-border text-sm">
            {consentTodo.map((m) => (
              <li key={`c-${m.id}`} className="flex flex-wrap items-center gap-2 py-2.5">
                <strong className="w-full sm:w-40 sm:shrink-0">{m.name}</strong>
                <div className="min-w-0 flex-1">
                  <ConsentLine m={m} />
                </div>
              </li>
            ))}
            {/* GU-1: one line per parent — several children are verified with one check */}
            {v.members
              .filter((g) => unverified(g).length > 0)
              .map((g) => ({ g, kids: unverified(g) }))
              .map(({ g, kids }) => (
                <li key={`v-${g.id}`} className="flex flex-wrap items-center gap-2 py-2.5">
                  <span className="min-w-0 flex-1">
                    <strong>{g.name}</strong>{" "}
                    <span className="text-muted">
                      ·{" "}
                      {t("parent of {name} — link waiting for verification", {
                        name: kids.map((c) => c.name).join(", "),
                      })}
                    </span>
                  </span>
                  {staffMe && g.id !== session?.principalId ? (
                    <VerifyButton
                      guardian={g.id}
                      learner={kids[0]!.learner}
                      learners={kids.map((c) => c.learner)}
                    />
                  ) : (
                    <span className="text-xs text-muted">
                      {t("Another staff member verifies it")}
                    </span>
                  )}
                </li>
              ))}
          </ul>
        </ToneCard>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label={t("Find a member")}
          placeholder={t("Find a member")}
          className="w-full rounded-full border border-border bg-surface px-4 py-2 text-sm shadow-sm sm:w-56"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <div role="group" aria-label={t("Role")} className="flex flex-wrap gap-1.5">
          {(["", ...ROLE_ORDER] as const).map((r) => {
            const n = r ? v.members.filter((m) => m.role === r).length : v.members.length;
            if (r && !n) return null;
            return (
              <button
                key={r || "all"}
                type="button"
                aria-pressed={role === r}
                onClick={() => setRole(r)}
                className={`rounded-full border px-3 py-1.5 text-xs transition ${
                  role === r
                    ? "border-brand bg-brand-weak font-semibold"
                    : "border-border bg-surface text-muted hover:bg-surface-2"
                }`}
              >
                {r ? t(ROLE_GROUP[r]) : t("All")} · {n}
              </button>
            );
          })}
        </div>
        {!adding ? (
          <Button className="ml-auto" onClick={() => setAdding(true)}>
            + {t("Add a member")}
          </Button>
        ) : null}
      </div>

      {adding ? (
        <ToneCard
          title="Add a member"
          glyph="users"
          tone={0}
          action={
            <button
              type="button"
              className="text-sm text-muted hover:underline"
              onClick={() => setAdding(false)}
            >
              {t("Close")}
            </button>
          }
        >
          <AddMember
            v={v}
            busy={change.isPending}
            onAdd={(payload) => change.mutate({ kind: "add_person", payload })}
          />
        </ToneCard>
      ) : null}
      {change.isError ? (
        <p role="alert" className="text-sm text-danger">
          {reasonOf(t, change.error)}
        </p>
      ) : null}

      {focus ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          {t("Showing: {what}", {
            what: t(
              focus === "consent"
                ? "Without parent consent"
                : focus === "verify"
                  ? "Parent links to verify"
                  : "Invited, not signed in",
            ),
          })}
          <button
            type="button"
            className="font-medium text-brand hover:underline"
            onClick={() => setFocus("")}
          >
            {t("Show everyone")}
          </button>
        </p>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {shown.map((m) => (
          <MemberCard
            key={m.id}
            m={m}
            v={v}
            me={m.id === session?.principalId}
            busy={change.isPending}
            className={className}
            onRemove={() => removeAccess(m)}
          />
        ))}
      </div>
      {!shown.length ? <p className="text-sm text-muted">{t("No member matches.")}</p> : null}
      {v.removed?.length ? (
        <RemovedPeople
          v={v}
          busy={change.isPending}
          onRestore={(id) => change.mutate({ kind: "reactivate_person", payload: { id } })}
        />
      ) : null}
      <StaffRolesPanel />
      <RequestLog v={v} />
      {session?.orgAdmin ? <MicrosoftTenantsCard /> : null}
    </section>
  );
}

/** owner 30/12: whose access was removed, and "Restore access" */
function RemovedPeople({
  v,
  busy,
  onRestore,
}: {
  v: MembersView;
  busy: boolean;
  onRestore: (id: string) => void;
}) {
  const t = useT();
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const list = v.removed ?? [];
  return (
    <Card>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center justify-between text-left"
        onClick={() => setOpen(!open)}
      >
        <span className="font-semibold">{t("Access removed ({n})", { n: list.length })}</span>
        <span className="text-sm text-muted">{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <>
          <p className="mt-1 text-xs text-muted">
            {t(
              "Restoring gives back the person's classes and staff rights and invites their e-mail again; they sign in anew (Google, Microsoft or an e-mail code) and the Zalo link must be sent again. A parent's links to their children are checked again by another staff member.",
            )}
          </p>
          <ul className="mt-3 divide-y divide-border text-sm">
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{r.name}</span>
                  <span className="block text-xs text-muted">
                    {[r.role ? t(r.role) : null, r.email, new Date(r.at).toLocaleDateString(locale)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(t("Restore {name}'s access?", { name: r.name })))
                      onRestore(r.id);
                  }}
                >
                  {t("Restore access")}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  );
}

function MemberCard({
  m,
  v,
  me,
  busy,
  className,
  onRemove,
}: {
  m: Member;
  v: MembersView;
  me: boolean;
  busy: boolean;
  className: (id: string) => string;
  onRemove: () => void;
}) {
  const t = useT();
  const { session } = useSession();
  const parents =
    m.role === "learner"
      ? v.members.filter((g) => g.children?.some((c) => c.learner === m.id))
      : [];
  // GU-1: brothers and sisters — other children of the same parents
  const siblings =
    m.role === "learner"
      ? [
          ...new Map(
            parents
              .flatMap((g) => g.children ?? [])
              .filter((c) => c.learner !== m.id)
              .map((c) => [c.learner, c.name]),
          ).values(),
        ]
      : [];
  const [linking, setLinking] = useState(false);
  const staffMe = session?.role === "staff" || session?.orgAdmin;
  return (
    <section
      aria-label={m.name}
      data-tone={ROLE_TONE[m.role]}
      className="ogc-tone flex flex-col overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm"
    >
      <header className="ogc-tone-head relative isolate flex items-center gap-3 p-4">
        <svg
          className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
          width={130}
          height={130}
          viewBox="0 0 140 140"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.2}
          aria-hidden="true"
        >
          {[20, 34, 48, 62].map((r) => (
            <circle key={r} cx={70} cy={70} r={r} />
          ))}
        </svg>
        <Avatar
          session={session}
          id={m.id}
          name={m.name}
          size={44}
          fallbackClassName="ogc-tone-solid"
        />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold">
            {m.name}
            {me ? (
              <span className="ml-1.5 text-xs font-normal text-muted">({t("you")})</span>
            ) : null}
          </h3>
          <p className="truncate text-xs text-muted">
            {t(ROLE_LABEL[m.role])}
            {m.email ? ` · ${m.email}` : ""}
          </p>
        </div>
        {!me ? (
          <details className="relative">
            <summary
              aria-label={t("More actions for {name}", { name: m.name })}
              className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-full text-lg leading-none text-muted hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
            >
              ⋯
            </summary>
            <div className="absolute right-0 z-10 mt-1 w-44 rounded-ogc border border-border bg-surface p-1 shadow-lg">
              <button
                type="button"
                disabled={busy}
                onClick={onRemove}
                className="w-full rounded-ogc px-3 py-2 text-left text-sm text-danger hover:bg-danger-weak disabled:opacity-50"
              >
                {t("Remove access")}
              </button>
            </div>
          </details>
        ) : null}
      </header>
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <p className="flex flex-wrap items-center gap-1.5">
          <SignInBadge state={m.signIn} />
          {m.zalo === "linked" ? (
            <Pill tone="ok">{t("Zalo")}</Pill>
          ) : m.zalo === "code" ? (
            <Pill tone="wait">{t("Zalo link sent")}</Pill>
          ) : null}
          {m.classes.map((c) => (
            <Pill key={c} tone="plain">
              🏫 {className(c)}
            </Pill>
          ))}
        </p>
        {m.role === "learner" ? (
          <>
            {parents.length ? (
              <p className="text-xs text-muted">
                {t("Parents: {names}", { names: parents.map((p) => p.name).join(", ") })}
              </p>
            ) : null}
            {siblings.length ? (
              <p className="text-xs text-muted">
                👨‍👩‍👧 {t("Siblings: {names}", { names: siblings.join(", ") })}
              </p>
            ) : null}
            {linking ? (
              <LinkParent l={m} v={v} onDone={() => setLinking(false)} />
            ) : staffMe ? (
              <button
                type="button"
                className="self-start text-xs font-semibold text-brand hover:underline"
                onClick={() => setLinking(true)}
              >
                + {t(parents.length ? "Link another parent" : "Link a parent")}
              </button>
            ) : null}
            <ConsentLine m={m} />
          </>
        ) : null}
        {m.children?.length ? (
          <ul className="space-y-1.5">
            {m.children.map((c) => (
              <li key={c.learner} className="flex flex-wrap items-center gap-2">
                <span>👧 {t("Child: {name}", { name: c.name })}</span>
                {c.verified ? (
                  <Pill tone="ok">{t("Verified")}</Pill>
                ) : (
                  <Pill tone="wait">{t("Waiting for verification")}</Pill>
                )}
                {!c.verified && m.id !== session?.principalId ? (
                  <VerifyButton guardian={m.id} learner={c.learner} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {m.role === "guardian" ? (
          linking ? (
            <AddChildren g={m} v={v} onDone={() => setLinking(false)} />
          ) : staffMe ? (
            <button
              type="button"
              className="self-start text-xs font-semibold text-brand hover:underline"
              onClick={() => setLinking(true)}
            >
              + {t("Add a child")}
            </button>
          ) : null
        ) : null}
        {m.phoneMasked || (m.role === "guardian" && session?.orgAdmin) ? <PhoneLine m={m} /> : null}
        {m.photoOff !== undefined && staffMe ? <PhotoToggle m={m} /> : null}
        <div className="mt-auto pt-1">
          <ZaloLink m={m} />
        </div>
      </div>
    </section>
  );
}

/** K12-MB-3c: staff turn a student's photo off (a parent withdrew) or on again. */
function PhotoToggle({ m }: { m: Member }) {
  const t = useT();
  const { session } = useSession();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <p className="flex items-center gap-2 text-xs">
      <span className="text-muted">{m.photoOff ? t("Photo off") : t("Photo shown to staff")}</span>
      <button
        type="button"
        disabled={busy}
        className="font-semibold text-brand hover:underline"
        onClick={async () => {
          setBusy(true);
          await platformApi.studentPhotoOff(session!, m.id, !m.photoOff).catch(() => null);
          setBusy(false);
          void qc.invalidateQueries();
        }}
      >
        {m.photoOff ? t("Turn the photo on") : t("Turn the photo off")}
      </button>
    </p>
  );
}

/**
 * K12-MB-3c: a parent's number from the school's records, masked; shown in full on request
 * (audited). Owner 02/01/2027: the org admin adds, changes or removes it (typed numbers stay when
 * ManageBac syncs).
 */
function PhoneLine({ m }: { m: Member }) {
  const t = useT();
  const { session } = useSession();
  const qc = useQueryClient();
  const [full, setFull] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = !!session?.orgAdmin;
  const save = async (phone: string | null) => {
    setBusy(true);
    setProblem("");
    try {
      await platformApi.setGuardianPhone(session!, m.id, phone);
      setEditing(false);
      setFull(null);
      setValue("");
      await qc.invalidateQueries({ queryKey: ["members"] });
    } catch (e) {
      setProblem(reasonOf(t, e));
    } finally {
      setBusy(false);
    }
  };
  if (editing)
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input
          className={`${input} w-40`}
          type="tel"
          inputMode="tel"
          autoComplete="off"
          aria-label={t("Mobile")}
          placeholder="09xx xxx xxx"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button className="px-3 py-1" disabled={busy || !value.trim()} onClick={() => save(value)}>
          {t("Save")}
        </Button>
        {m.phoneMasked ? (
          <button
            type="button"
            disabled={busy}
            className="text-xs font-semibold text-danger hover:underline"
            onClick={() => save(null)}
          >
            {t("Remove the number")}
          </button>
        ) : null}
        <button
          type="button"
          className="text-xs text-muted hover:underline"
          onClick={() => {
            setEditing(false);
            setProblem("");
          }}
        >
          {t("Cancel")}
        </button>
        {problem ? <span className="w-full text-xs text-danger">{problem}</span> : null}
      </div>
    );
  if (!m.phoneMasked)
    return admin ? (
      <button
        type="button"
        className="self-start text-xs font-semibold text-brand hover:underline"
        onClick={() => setEditing(true)}
      >
        + {t("Add a mobile number")}
      </button>
    ) : null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <span>📞 {full ?? m.phoneMasked}</span>
      {full ? null : (
        <button
          type="button"
          className="text-xs font-semibold text-brand hover:underline"
          onClick={async () => {
            const r = await platformApi.revealPhone(session!, m.id).catch(() => null);
            if (r?.ok) setFull(r.phone);
            else setProblem(t("Could not show the number."));
          }}
        >
          {t("Show the number")}
        </button>
      )}
      {admin ? (
        <button
          type="button"
          className="text-xs font-semibold text-brand hover:underline"
          onClick={() => setEditing(true)}
        >
          {t("Change")}
        </button>
      ) : null}
      {full ? <span className="text-xs text-muted">{t("(this view is recorded)")}</span> : null}
      {problem ? <span className="text-xs text-danger">{problem}</span> : null}
    </p>
  );
}

/**
 * OGC-ADR-059: a one-time link that lets this person sign in with Zalo. The staff member sends it
 * (usually by Zalo); the first sign-in through it links the Zalo account. Valid 7 days, once.
 */
function ZaloLink({ m }: { m: Member }) {
  const { t, locale } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: platformApi.health,
    staleTime: 5 * 60_000,
  });
  const [copied, setCopied] = useState(false);
  // the share sheet exists on phones (and some desktops); without it, Copy is enough
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const make = useMutation({
    mutationFn: () => platformApi.zaloCode(session!, m.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["members"] }),
  });
  if (!health.data?.signIn?.zalo) return null;
  const url = make.data ? `${publicOrigin()}/login/zalo?invite=${make.data.code}` : "";
  return (
    <div className="w-full">
      {make.data ? (
        <div className="mt-1 flex flex-wrap items-center gap-2 rounded-ogc bg-brand-weak px-3 py-2">
          <span className="text-xs">
            {t("Send this link to {name} (by Zalo). It works once, until {d}:", {
              name: m.name,
              d: new Date(make.data.expiresAt).toLocaleDateString(locale),
            })}
          </span>
          <input
            readOnly
            value={url}
            aria-label={t("Zalo sign-in link")}
            className="min-w-0 flex-1 rounded-ogc border border-border bg-surface px-2 py-1 font-mono text-xs"
            onFocus={(e) => e.target.select()}
          />
          <Button
            variant="ghost"
            onClick={() => {
              void navigator.clipboard?.writeText(url).then(() => setCopied(true));
            }}
          >
            {copied ? t("Copied") : t("Copy")}
          </Button>
          {canShare ? (
            <Button
              onClick={() => {
                // the phone's share sheet: pick Zalo and the chat; the message carries the link
                void navigator
                  .share({
                    title: t("Sign in to OGC with Zalo"),
                    text: t("{name}, tap this link inside Zalo to sign in to OGC:", {
                      name: m.name,
                    }),
                    url,
                  })
                  .catch(() => undefined);
              }}
            >
              {t("Share")}
            </Button>
          ) : null}
          <span className="w-full text-xs text-muted">
            {t(
              "Ask them to open the link right inside Zalo (not in another browser): Zalo then recognises their account.",
            )}
          </span>
        </div>
      ) : (
        <button
          type="button"
          disabled={make.isPending}
          onClick={() => make.mutate()}
          className="text-xs font-medium text-brand underline disabled:opacity-50"
        >
          {m.zalo === "linked" ? t("New Zalo sign-in link") : t("Zalo sign-in link")}
        </button>
      )}
      {make.isError ? (
        <p role="alert" className="mt-1 text-xs text-danger">
          {reasonOf(t, make.error)}
        </p>
      ) : null}
    </div>
  );
}

function RequestLog({ v }: { v: MembersView }) {
  const { t, locale } = useI18n();
  const [all, setAll] = useState(false);
  if (!v.requests.length) return null;
  const list = v.requests.slice(0, all ? 50 : 8);
  return (
    <ToneCard title="Recent changes" glyph="clock" tone={1}>
      <ul className="divide-y divide-border text-sm">
        {list.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
            {r.state === "pending" ? (
              <Pill tone="wait">{t("Queued")}</Pill>
            ) : r.state === "applied" ? (
              <Pill tone="ok">{t("Done")}</Pill>
            ) : (
              <Pill tone="bad">{t("Refused")}</Pill>
            )}
            <span className="font-medium">{t(KIND_LABEL[r.kind] ?? r.kind)}</span>
            {typeof r.payload.name === "string" ? (
              <span className="text-muted">{r.payload.name}</span>
            ) : null}
            <span className="flex-1" />
            {r.createdAt ? (
              <span className="text-xs text-muted">
                {new Date(r.createdAt).toLocaleString(locale, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </span>
            ) : null}
            {r.error ? (
              <span className="w-full text-xs text-danger">{t(REASON[r.error] ?? r.error)}</span>
            ) : null}
          </li>
        ))}
      </ul>
      {v.requests.length > 8 ? (
        <button
          type="button"
          className="mt-2 text-xs font-medium text-brand hover:underline"
          onClick={() => setAll(!all)}
        >
          {all ? t("Show fewer") : t("Show all ({n})", { n: Math.min(50, v.requests.length) })}
        </button>
      ) : null}
    </ToneCard>
  );
}

/** K12-C1: a K-12 school browses its classes as cards; the roster view stays a click away */
export function ClassesPage() {
  const s = useSignedIn();
  const k12 = usePackages(s).includes("k12");
  const [directory, setDirectory] = useState(false);
  if (k12 && !directory) return <SchoolClasses onDirectory={() => setDirectory(true)} />;
  return <DirectoryClasses {...(k12 ? { onBack: () => setDirectory(false) } : {})} />;
}

function DirectoryClasses({ onBack }: { onBack?: () => void }) {
  const t = useT();
  const { session, view, change } = useDirectory();
  const [name, setName] = useState("");
  const [center, setCenter] = useState("");
  const [teacher, setTeacher] = useState("");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [find, setFind] = useState("");
  const [inCenter, setInCenter] = useState("");
  if (view.isLoading) return <Spinner label="Loading classes" />;
  if (view.isError)
    return <ErrorState message="Could not load the classes." onRetry={() => view.refetch()} />;
  const v = view.data!;
  const teachers = v.members.filter((m) => m.role === "teacher");
  const learners = v.members.filter((m) => m.role === "learner");
  const nameOf = (id: string) => v.members.find((m) => m.id === id)?.name ?? id;
  const centerOf = (id: string) => v.centers.find((c) => c.id === id)?.name ?? "";
  const go = (kind: string, payload: Record<string, unknown>) => change.mutate({ kind, payload });
  // queued changes that touch a class (applied by the server within about a minute)
  const pendingFor = (id: string) =>
    v.requests.filter((r) => r.state === "pending" && r.payload.class === id).length;
  const placed = new Set(v.classes.flatMap((k) => k.learners));
  const shown = v.classes.filter(
    (k) =>
      (!inCenter || k.center === inCenter) &&
      plainText(`${k.name} ${k.learners.map(nameOf).join(" ")}`).includes(plainText(find.trim())),
  );
  return (
    <section className="space-y-5">
      {onBack ? (
        <button type="button" className="text-sm text-brand-ink underline" onClick={onBack}>
          ← {t("Class cards")}
        </button>
      ) : null}
      <PageHeader
        title="Classes"
        subtitle="Changes are applied by the server within about a minute."
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          tone="blue"
          icon="building"
          label={t("Classes")}
          value={v.classes.length}
          hint={t("{n} centers", { n: v.centers.length })}
        />
        <StatTile
          tone="purple"
          icon="users"
          label={t("Learners in classes")}
          value={placed.size}
          hint={t("{n} not in a class", { n: learners.filter((l) => !placed.has(l.id)).length })}
        />
        <StatTile
          tone="orange"
          icon="clock"
          label={t("Without a teacher")}
          value={v.classes.filter((k) => !k.teacher).length}
          hint={t("{n} teachers", { n: teachers.length })}
        />
        <StatTile
          tone="green"
          icon="check"
          label={t("Changes waiting")}
          value={v.requests.filter((r) => r.state === "pending").length}
          hint={t("applied within about a minute")}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label={t("Find a class or learner")}
          placeholder={t("Find a class or learner")}
          className="min-w-0 flex-1 rounded-full border border-border bg-surface px-4 py-2 text-sm shadow-sm sm:max-w-xs"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        {v.centers.length > 1 ? (
          <select
            aria-label={t("Center")}
            className="rounded-full border border-border bg-surface px-4 py-2 text-sm shadow-sm"
            value={inCenter}
            onChange={(e) => setInCenter(e.target.value)}
          >
            <option value="">{t("All centers")}</option>
            {v.centers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
        <span className="flex-1" />
        {!importing ? (
          <Button variant="ghost" onClick={() => setImporting(true)}>
            ⇪ {t("Import a roster")}
          </Button>
        ) : null}
        {!creating ? (
          <Button onClick={() => setCreating(true)}>+ {t("Create a class")}</Button>
        ) : null}
      </div>

      {importing ? <RosterImport v={v} onClose={() => setImporting(false)} /> : null}
      {creating ? (
        <ToneCard
          title="Create a class"
          glyph="building"
          tone={0}
          action={
            <button
              type="button"
              className="text-sm text-muted hover:underline"
              onClick={() => setCreating(false)}
            >
              {t("Close")}
            </button>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            <Field label="Class name">
              <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Center">
              <select
                className={input}
                value={center || v.centers[0]?.id}
                onChange={(e) => setCenter(e.target.value)}
              >
                {v.centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Teacher (optional)">
              <select
                className={input}
                value={teacher}
                onChange={(e) => setTeacher(e.target.value)}
              >
                <option value="">—</option>
                {teachers.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              disabled={change.isPending || !name.trim()}
              onClick={() => {
                go("add_class", {
                  name: name.trim(),
                  center: center || v.centers[0]?.id,
                  ...(teacher ? { teacher } : {}),
                });
                setName("");
                setCreating(false);
              }}
            >
              {t("Create")}
            </Button>
          </div>
        </ToneCard>
      ) : null}

      {change.isError ? (
        <p role="alert" className="text-sm text-danger">
          {reasonOf(t, change.error)}
        </p>
      ) : null}

      {v.classes.length === 0 ? (
        <Card className="text-center text-sm text-muted">
          {t("No class yet. Create the first one above.")}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {shown.map((k, i) => {
            const pending = pendingFor(k.id);
            const others = learners.filter((l) => !k.learners.includes(l.id));
            return (
              <section
                key={k.id}
                aria-label={k.name}
                data-tone={i % 4}
                className="ogc-tone flex flex-col overflow-hidden rounded-ogc-lg border border-border bg-surface text-sm shadow-sm"
              >
                <header className="ogc-tone-head relative isolate flex items-center gap-3 p-4">
                  <svg
                    className="ogc-tone-deco pointer-events-none absolute -right-8 -top-10 -z-10"
                    width={140}
                    height={140}
                    viewBox="0 0 140 140"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.2}
                    aria-hidden="true"
                  >
                    {[20, 34, 48, 62].map((r) => (
                      <circle key={r} cx={70} cy={70} r={r} />
                    ))}
                  </svg>
                  <span
                    className="ogc-tone-solid inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold"
                    aria-hidden="true"
                  >
                    {k.name
                      .replace(/[^\p{L}\p{N}]/gu, "")
                      .slice(0, 2)
                      .toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold">{k.name}</h2>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <span>🏫 {centerOf(k.center)}</span>
                      <span>· {t("{n} learners", { n: k.learners.length })}</span>
                    </p>
                  </div>
                  {pending ? <Pill tone="wait">{t("Applying…")}</Pill> : null}
                </header>
                <div className="flex flex-1 flex-col gap-3 p-4">
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-xs text-muted">{t("Teacher")}</span>
                    <select
                      className={`${input} ${k.teacher ? "" : "border-amber text-amber-ink"}`}
                      aria-label={t("Teacher of {name}", { name: k.name })}
                      value={k.teacher ?? ""}
                      onChange={(e) =>
                        e.target.value &&
                        go("set_class_teacher", { class: k.id, teacher: e.target.value })
                      }
                    >
                      <option value="">{t("— no teacher yet")}</option>
                      {teachers.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div>
                    <p className="mb-1.5 text-xs text-muted">{t("Learners")}</p>
                    {k.learners.length ? (
                      <ul
                        className="flex flex-wrap gap-1.5"
                        aria-label={t("Learners of {name}", { name: k.name })}
                      >
                        {k.learners.map((l) => (
                          <li
                            key={l}
                            className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 py-1 pl-1 pr-1 text-sm"
                          >
                            <Avatar session={session} id={l} name={nameOf(l)} size={22} />
                            {nameOf(l)}
                            <button
                              type="button"
                              aria-label={t("Remove {name} from {cls}", {
                                name: nameOf(l),
                                cls: k.name,
                              })}
                              title={t("Remove")}
                              disabled={change.isPending}
                              onClick={() => go("remove_from_class", { class: k.id, learner: l })}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-danger-weak hover:text-danger"
                            >
                              ✕
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-muted">{t("No learner yet.")}</p>
                    )}
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                    <select
                      className="min-w-0 flex-1 rounded-full border border-dashed border-border bg-surface px-3 py-1.5 text-sm"
                      aria-label={t("Add a learner to {name}", { name: k.name })}
                      value=""
                      disabled={!others.length}
                      onChange={(e) =>
                        e.target.value &&
                        go("add_to_class", { class: k.id, learner: e.target.value })
                      }
                    >
                      <option value="">
                        {others.length
                          ? t("+ Add a learner…")
                          : t("Every learner is in this class")}
                      </option>
                      {others.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                    <Link
                      to={`/classes/${encodeURIComponent(k.id)}`}
                      className="rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface-2"
                    >
                      {t("Open class")} →
                    </Link>
                  </div>
                </div>
              </section>
            );
          })}
          {!shown.length ? <p className="text-sm text-muted">{t("No class matches.")}</p> : null}
        </div>
      )}
      <RequestLog v={v} />
    </section>
  );
}

/**
 * SI-1 (OGC-ADR-086): which Microsoft 365 organizations may sign in here. Only accounts of a tenant
 * the school registered are accepted (another tenant could put any e-mail on its users), and still
 * only people the school invited. The org admin adds the school's domain; IIOS finds the tenant.
 */
function MicrosoftTenantsCard() {
  const t = useT();
  const { session } = useSession();
  const health = useQuery({ queryKey: ["health"], queryFn: platformApi.health });
  const on = !!health.data?.signIn?.microsoft;
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["ms-tenants", session?.orgId],
    queryFn: () => platformApi.msTenants(session!),
    enabled: on && !!session,
    retry: false,
  });
  const [domain, setDomain] = useState("");
  const change = useMutation({
    mutationFn: (op: { add?: string; remove?: string }) => platformApi.msTenants(session!, op),
    onSuccess: (r) => {
      qc.setQueryData(["ms-tenants", session?.orgId], r);
      setDomain("");
    },
  });
  if (!on) return null;
  const err =
    change.error instanceof ApiError
      ? String((change.error.body as { error?: unknown } | null)?.error)
      : "";
  return (
    <Card>
      <h2 className="font-semibold">{t("Sign in with Microsoft 365")}</h2>
      <p className="mt-1 text-sm text-muted">
        {t(
          "If your school uses Office 365, add its domain. Only accounts of that Microsoft organization can sign in with Microsoft — and only people you invited with that e-mail.",
        )}
      </p>
      <ul className="mt-3 space-y-2">
        {(list.data?.tenants ?? []).map((x) => (
          <li key={x.tenantId} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{x.domain}</span>
            <code className="text-xs text-muted">{x.tenantId}</code>
            <span className="flex-1" />
            <button
              type="button"
              className="text-xs text-danger underline"
              disabled={change.isPending}
              onClick={() => {
                if (window.confirm(t("Stop Microsoft sign-in for {domain}?", { domain: x.domain })))
                  change.mutate({ remove: x.tenantId });
              }}
            >
              {t("Remove")}
            </button>
          </li>
        ))}
        {list.data && list.data.tenants.length === 0 ? (
          <li className="text-sm text-muted">{t("No Microsoft organization yet.")}</li>
        ) : null}
      </ul>
      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (domain.trim()) change.mutate({ add: domain.trim().toLowerCase() });
        }}
      >
        <input
          aria-label={t("School domain")}
          placeholder="sna.edu.vn"
          className="rounded-ogc border border-border bg-surface px-3 py-2 text-sm"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
        />
        <Button type="submit" disabled={change.isPending || !domain.trim()}>
          {t("Add")}
        </Button>
        {err ? (
          <span role="alert" className="text-sm text-danger">
            {t(
              err === "tenant_not_found"
                ? "Microsoft has no organization with this domain."
                : "Could not save. Please try again.",
            )}
          </span>
        ) : null}
      </form>
    </Card>
  );
}
