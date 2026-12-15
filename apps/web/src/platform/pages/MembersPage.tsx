// User management (OGC-ADR-049): members, classes and guardian verification for the Org Admin.
// Changes are QUEUED and applied by the directory worker on the server within about a minute; the
// page shows each request's outcome. Guardian verification is decided by the IIOS kernel (D-14):
// it must be done by a staff member who is not the guardian.
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, ErrorState, PageHeader, Spinner } from "../../ui";
import { ApiError, platformApi, type Member, type MemberRole, type MembersView } from "../client";
import { useSession } from "../App";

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
  self_verify: "You cannot verify this parent: you are the same person. Another staff member must do it.",
  refused: "The directory refused this verification.",
  not_staff: "Only staff members can verify parents.",
};
const reasonOf = (e: unknown) =>
  e instanceof ApiError
    ? REASON[String((e.body as { error?: unknown } | null)?.error)] ?? `Request failed (${e.status}).`
    : "Request failed.";
const KIND_LABEL: Record<string, string> = {
  add_person: "Add member",
  add_class: "Create class",
  set_class_teacher: "Change teacher",
  add_to_class: "Add to class",
  remove_from_class: "Remove from class",
  deactivate_person: "Remove access",
  link_guardian_ogc: "Parent link verified",
};
const input = "rounded-ogc border border-border px-2 py-1";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col text-sm">
      <span className="text-muted">{label}</span>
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
    refetchInterval: (q) => ((q.state.data as MembersView | undefined)?.requests.some((r) => r.state === "pending") ? 5000 : false),
  });
  const change = useMutation({
    mutationFn: (c: { kind: string; payload: Record<string, unknown> }) => platformApi.directoryChange(session!, c.kind, c.payload),
    onSettled: () => qc.invalidateQueries({ queryKey: ["members"] }),
  });
  return { session, view, change };
}

function AddMember({ v, onAdd, busy }: { v: MembersView; onAdd: (p: Record<string, unknown>) => void; busy: boolean }) {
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
      <h2 className="mb-2 font-medium">Add a member</h2>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Role">
          <select className={input} value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
            {(["teacher", "staff", "guardian", "learner", "admin"] as const).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Full name">
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={role === "learner" ? "Google e-mail (optional)" : "Google e-mail"}>
          <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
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
              <option value="">— a new person —</option>
              {others.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({ROLE_LABEL[m.role]})
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      {role === "guardian" ? (
        <fieldset className="mt-3 text-sm">
          <legend className="text-muted">Children (the link is verified afterwards by another staff member)</legend>
          <div className="flex flex-wrap gap-3">
            {learners.map((l) => (
              <label key={l.id} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={children.includes(l.id)}
                  onChange={(e) => setChildren((c) => (e.target.checked ? [...c, l.id] : c.filter((x) => x !== l.id)))}
                />
                {l.name}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <p className="mt-2 text-xs text-muted">
        Use another Google account if this person already has a role here (for example an owner who is also a parent):
        one Google account signs in as one member.
      </p>
      <Button className="mt-3" disabled={busy || !name.trim() || (role !== "learner" && !email.trim())} onClick={submit}>
        Add
      </Button>
    </Card>
  );
}

function VerifyButton({ guardian, learner }: { guardian: string; learner: string }) {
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
    <span className="inline-flex flex-wrap items-center gap-2">
      <input
        className={input}
        placeholder="How was this checked? (no personal data)"
        aria-label="Verification evidence"
        value={evidence}
        onChange={(e) => setEvidence(e.target.value)}
      />
      <Button variant="ghost" disabled={verify.isPending || evidence.trim().length < 3} onClick={() => verify.mutate()}>
        Confirm
      </Button>
      {verify.isError ? (
        <span role="alert" className="text-danger">
          {reasonOf(verify.error)}
        </span>
      ) : null}
    </span>
  ) : (
    <Button variant="ghost" onClick={() => setOpen(true)}>
      Verify
    </Button>
  );
}

export function MembersPage() {
  const { session, view, change } = useDirectory();
  if (view.isLoading) return <Spinner label="Loading members" />;
  if (view.isError) return <ErrorState message="Could not load the members." onRetry={() => view.refetch()} />;
  const v = view.data!;
  const className = (id: string) => v.classes.find((c) => c.id === id)?.name ?? id;
  const byRole = (r: MemberRole) => v.members.filter((m) => m.role === r);
  const removeAccess = (m: Member) => {
    if (window.confirm(`Remove ${m.name}'s access? They will no longer be able to sign in.`))
      change.mutate({ kind: "deactivate_person", payload: { id: m.id } });
  };
  return (
    <section>
      <PageHeader title="Members" subtitle="Changes are applied by the server within about a minute." />
      <AddMember v={v} busy={change.isPending} onAdd={(payload) => change.mutate({ kind: "add_person", payload })} />
      {change.isError ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {reasonOf(change.error)}
        </p>
      ) : null}
      {(["admin", "staff", "teacher", "guardian", "learner"] as const).map((r) =>
        byRole(r).length ? (
          <Card key={r} className="mb-4">
            <h2 className="mb-2 font-medium">{ROLE_GROUP[r]}</h2>
            <ul className="divide-y divide-border">
              {byRole(r).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong>{m.name}</strong>
                    {m.email ? <span className="text-muted">{m.email}</span> : null}
                    <Badge>{SIGN_IN_LABEL[m.signIn]}</Badge>
                    {m.classes.length ? <span className="text-muted">· {m.classes.map(className).join(", ")}</span> : null}
                  </span>
                  {m.id !== session?.principalId ? (
                    <Button variant="ghost" disabled={change.isPending} onClick={() => removeAccess(m)}>
                      Remove access
                    </Button>
                  ) : null}
                  {m.children?.length ? (
                    <ul className="w-full pl-4">
                      {m.children.map((c) => (
                        <li key={c.learner} className="flex flex-wrap items-center gap-2 py-1">
                          <span>Child: {c.name}</span>
                          {c.verified ? <Badge>Verified</Badge> : <Badge>Waiting for verification</Badge>}
                          {!c.verified ? <VerifyButton guardian={m.id} learner={c.learner} /> : null}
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

function RequestLog({ v }: { v: MembersView }) {
  if (!v.requests.length) return null;
  return (
    <Card>
      <h2 className="mb-2 font-medium">Recent changes</h2>
      <ul className="space-y-1 text-sm">
        {v.requests.slice(0, 20).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2">
            <span>{KIND_LABEL[r.kind] ?? r.kind}</span>
            {typeof r.payload.name === "string" ? <span className="text-muted">{r.payload.name}</span> : null}
            <Badge>{r.state === "pending" ? "Queued" : r.state === "applied" ? "Done" : "Refused"}</Badge>
            {r.error ? <span className="text-danger">{REASON[r.error] ?? r.error}</span> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ClassesPage() {
  const { view, change } = useDirectory();
  const [name, setName] = useState("");
  const [center, setCenter] = useState("");
  const [teacher, setTeacher] = useState("");
  if (view.isLoading) return <Spinner label="Loading classes" />;
  if (view.isError) return <ErrorState message="Could not load the classes." onRetry={() => view.refetch()} />;
  const v = view.data!;
  const teachers = v.members.filter((m) => m.role === "teacher");
  const learners = v.members.filter((m) => m.role === "learner");
  const nameOf = (id: string) => v.members.find((m) => m.id === id)?.name ?? id;
  const go = (kind: string, payload: Record<string, unknown>) => change.mutate({ kind, payload });
  return (
    <section>
      <PageHeader title="Classes" subtitle="Changes are applied by the server within about a minute." />
      <Card className="mb-4">
        <h2 className="mb-2 font-medium">Create a class</h2>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Name">
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Center">
            <select className={input} value={center || v.centers[0]?.id} onChange={(e) => setCenter(e.target.value)}>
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
              go("add_class", { name: name.trim(), center: center || v.centers[0]?.id, ...(teacher ? { teacher } : {}) });
              setName("");
            }}
          >
            Create
          </Button>
        </div>
      </Card>
      {change.isError ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {reasonOf(change.error)}
        </p>
      ) : null}
      {v.classes.map((k) => (
        <Card key={k.id} className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">{k.name}</h2>
            <Field label="Teacher">
              <select
                className={input}
                aria-label={`Teacher of ${k.name}`}
                value={k.teacher ?? ""}
                onChange={(e) => e.target.value && go("set_class_teacher", { class: k.id, teacher: e.target.value })}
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
                <Button variant="ghost" disabled={change.isPending} onClick={() => go("remove_from_class", { class: k.id, learner: l })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <div className="mt-2">
            <select
              className={input}
              aria-label={`Add a learner to ${k.name}`}
              value=""
              onChange={(e) => e.target.value && go("add_to_class", { class: k.id, learner: e.target.value })}
            >
              <option value="">+ Add a learner…</option>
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
