// User management (OGC-ADR-049): members, classes and guardian verification for the Org Admin.
// Changes are QUEUED and applied by the directory worker on the server within about a minute; the
// page shows each request's outcome. Guardian verification is decided by the IIOS kernel (D-14):
// it must be done by a staff member who is not the guardian.
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, ErrorState, PageHeader, Spinner } from "../../ui";
import {
  ApiError,
  platformApi,
  type ConsentMethod,
  type Member,
  type MemberRole,
  type MembersView,
} from "../client";
import { useSession } from "../App";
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
  bad_email: "That is not a valid e-mail address.",
  learner_cap: "The pilot allows at most 15 learners.",
  center_required: "Choose a center for a staff member.",
  unknown_center: "Unknown center.",
  unknown_class: "Unknown class.",
  unknown_teacher: "Unknown teacher.",
  unknown_learner: "Unknown learner.",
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
  link_guardian_ogc: "Parent link verified",
};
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
  const [center, setCenter] = useState(v.centers[0]?.id ?? "");
  const [same, setSame] = useState("");
  const [children, setChildren] = useState<string[]>([]);
  const learners = v.members.filter((m) => m.role === "learner");
  const others = v.members.filter((m) => m.role !== "learner");
  const submit = () => {
    onAdd({
      role,
      name: name.trim(),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(role === "staff" ? { center } : {}),
      ...(same ? { samePersonAs: same } : {}),
      ...(role === "guardian" ? { learners: children } : {}),
    });
    setName("");
    setEmail("");
    setSame("");
    setChildren([]);
  };
  return (
    <Card className="mb-4">
      <h2 className="mb-3 font-semibold">{t("Add a member")}</h2>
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
        <Field label={role === "learner" ? "Google e-mail (optional)" : "Google e-mail"}>
          <input
            className={input}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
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
      <p className="mt-3 text-xs text-muted">
        {t(
          "Use another Google account if this person already has a role here (for example an owner who is also a parent): one Google account signs in as one member.",
        )}
      </p>
      <Button
        className="mt-3"
        disabled={busy || !name.trim() || (role !== "learner" && !email.trim())}
        onClick={submit}
      >
        {t("Add")}
      </Button>
    </Card>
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
    <div className="w-full pl-4 text-sm">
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

function VerifyButton({ guardian, learner }: { guardian: string; learner: string }) {
  const t = useT();
  const { session } = useSession();
  const qc = useQueryClient();
  const [evidence, setEvidence] = useState("");
  const [open, setOpen] = useState(false);
  const verify = useMutation({
    mutationFn: () => platformApi.verifyGuardian(session!, guardian, learner, evidence.trim()),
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
      {t("Verify")}
    </Button>
  );
}

export function MembersPage() {
  const t = useT();
  const { session, view, change } = useDirectory();
  if (view.isLoading) return <Spinner label="Loading members" />;
  if (view.isError)
    return <ErrorState message="Could not load the members." onRetry={() => view.refetch()} />;
  const v = view.data!;
  const className = (id: string) => v.classes.find((c) => c.id === id)?.name ?? id;
  const byRole = (r: MemberRole) => v.members.filter((m) => m.role === r);
  const removeAccess = (m: Member) => {
    if (
      window.confirm(
        t("Remove {name}'s access? They will no longer be able to sign in.", { name: m.name }),
      )
    )
      change.mutate({ kind: "deactivate_person", payload: { id: m.id } });
  };
  return (
    <section>
      <PageHeader
        title="Members"
        subtitle="Changes are applied by the server within about a minute."
      />
      <AddMember
        v={v}
        busy={change.isPending}
        onAdd={(payload) => change.mutate({ kind: "add_person", payload })}
      />
      {change.isError ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {reasonOf(t, change.error)}
        </p>
      ) : null}
      {(["admin", "staff", "teacher", "guardian", "learner"] as const).map((r) =>
        byRole(r).length ? (
          <Card key={r} className="mb-4">
            <h2 className="mb-2 font-semibold">
              {t(ROLE_GROUP[r])}{" "}
              <span className="text-sm font-normal text-muted">· {byRole(r).length}</span>
            </h2>
            <ul className="divide-y divide-border">
              {byRole(r).map((m) => (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <strong>{m.name}</strong>
                    {m.email ? <span className="break-all text-muted">{m.email}</span> : null}
                    <SignInBadge state={m.signIn} />
                    {m.zalo === "linked" ? (
                      <Pill tone="ok">{t("Zalo")}</Pill>
                    ) : m.zalo === "code" ? (
                      <Pill tone="wait">{t("Zalo link sent")}</Pill>
                    ) : null}
                    {m.classes.length ? (
                      <span className="text-muted">· {m.classes.map(className).join(", ")}</span>
                    ) : null}
                  </span>
                  {m.id !== session?.principalId ? (
                    <Button
                      variant="ghost"
                      disabled={change.isPending}
                      onClick={() => removeAccess(m)}
                    >
                      {t("Remove access")}
                    </Button>
                  ) : null}
                  <ZaloLink m={m} />
                  {m.role === "learner" ? <ConsentLine m={m} /> : null}
                  {m.children?.length ? (
                    <ul className="w-full pl-4">
                      {m.children.map((c) => (
                        <li key={c.learner} className="flex flex-wrap items-center gap-2 py-1">
                          <span>{t("Child: {name}", { name: c.name })}</span>
                          {c.verified ? (
                            <Pill tone="ok">{t("Verified")}</Pill>
                          ) : (
                            <Pill tone="wait">{t("Waiting for verification")}</Pill>
                          )}
                          {!c.verified ? (
                            <VerifyButton guardian={m.id} learner={c.learner} />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : null,
      )}
      <RequestLog v={v} />
    </section>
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
  if (!v.requests.length) return null;
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t("Recent changes")}</h2>
      <ul className="space-y-1 text-sm">
        {v.requests.slice(0, 20).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2">
            <span>{t(KIND_LABEL[r.kind] ?? r.kind)}</span>
            {typeof r.payload.name === "string" ? (
              <span className="text-muted">{r.payload.name}</span>
            ) : null}
            {r.state === "pending" ? (
              <Pill tone="wait">{t("Queued")}</Pill>
            ) : r.state === "applied" ? (
              <Pill tone="ok">{t("Done")}</Pill>
            ) : (
              <Pill tone="bad">{t("Refused")}</Pill>
            )}
            {r.error ? <span className="text-danger">{t(REASON[r.error] ?? r.error)}</span> : null}
            {r.createdAt ? (
              <span className="text-xs text-muted">
                {new Date(r.createdAt).toLocaleString(locale, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ClassesPage() {
  const t = useT();
  const { view, change } = useDirectory();
  const [name, setName] = useState("");
  const [center, setCenter] = useState("");
  const [teacher, setTeacher] = useState("");
  if (view.isLoading) return <Spinner label="Loading classes" />;
  if (view.isError)
    return <ErrorState message="Could not load the classes." onRetry={() => view.refetch()} />;
  const v = view.data!;
  const teachers = v.members.filter((m) => m.role === "teacher");
  const learners = v.members.filter((m) => m.role === "learner");
  const nameOf = (id: string) => v.members.find((m) => m.id === id)?.name ?? id;
  const go = (kind: string, payload: Record<string, unknown>) => change.mutate({ kind, payload });
  return (
    <section>
      <PageHeader
        title="Classes"
        subtitle="Changes are applied by the server within about a minute."
      />
      <Card className="mb-4">
        <h2 className="mb-3 font-semibold">{t("Create a class")}</h2>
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
            <select className={input} value={teacher} onChange={(e) => setTeacher(e.target.value)}>
              <option value="">—</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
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
            }}
          >
            {t("Create")}
          </Button>
        </div>
      </Card>
      {change.isError ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {reasonOf(t, change.error)}
        </p>
      ) : null}
      {v.classes.length === 0 ? (
        <Card className="mb-4 text-center text-sm text-muted">
          {t("No class yet. Create the first one above.")}
        </Card>
      ) : null}
      {v.classes.map((k) => (
        <Card key={k.id} className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">
              {k.name}{" "}
              <span className="text-sm font-normal text-muted">
                · {t("{n} learners", { n: k.learners.length })}
              </span>
            </h2>
            <Field label="Teacher">
              <select
                className={input}
                aria-label={t("Teacher of {name}", { name: k.name })}
                value={k.teacher ?? ""}
                onChange={(e) =>
                  e.target.value &&
                  go("set_class_teacher", { class: k.id, teacher: e.target.value })
                }
              >
                <option value="">—</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <ul className="mt-2 divide-y divide-border text-sm">
            {k.learners.map((l) => (
              <li key={l} className="flex items-center justify-between py-1">
                <span>{nameOf(l)}</span>
                <Button
                  variant="ghost"
                  disabled={change.isPending}
                  onClick={() => go("remove_from_class", { class: k.id, learner: l })}
                >
                  {t("Remove")}
                </Button>
              </li>
            ))}
          </ul>
          <div className="mt-2 max-w-xs">
            <select
              className={input}
              aria-label={t("Add a learner to {name}", { name: k.name })}
              value=""
              onChange={(e) =>
                e.target.value && go("add_to_class", { class: k.id, learner: e.target.value })
              }
            >
              <option value="">{t("+ Add a learner…")}</option>
              {learners
                .filter((l) => !k.learners.includes(l.id))
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </select>
          </div>
        </Card>
      ))}
      <RequestLog v={v} />
    </section>
  );
}
