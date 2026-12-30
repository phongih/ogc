/*
 * K12-MB-1 (owner 24/12, OGC-ADR-090): the ManageBac tab of the School pages (staff).
 *  - Connection: the org admin saves a READ-ONLY ManageBac token (OGC refuses one that can write);
 *    it is sealed and never shown again.
 *  - Structure: preview, then import, the current and coming years — years and terms, holidays,
 *    subjects — into the OGC programmes they match. Nothing in OGC is deleted or renamed; no person
 *    is read (teachers and classes come next, students and parents after the agreement).
 */
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type {
  AttendanceRead,
  ClassAttendanceRead,
  BehaviourRead,
  StudentsPlan,
  StudentsRead,
  StudentsStepResult,
  ManagebacView,
  PeoplePlan,
  UnassignedChoice,
  PlanHow,
  StructurePlan,
  TasksRead,
  GradesRead,
  TimetableImportResult,
  UnitsRead,
  UnitsReadNext,
} from "@ogc/contracts";
import { Button, Card, Chip, ErrorState, Spinner, StatTile, type ChipTone } from "../ui";
import { useT } from "../i18n";
import { ApiError, platformApi } from "./client";
import { useSignedIn } from "./App";
import { Field, INPUT, useSchoolWrite } from "./schoolKit";

const HOSTS = ["api.managebac.com", "api.managebac.cn", "api.us.managebac.com", "api.managebac.us"];
const CONNECT_PROBLEM: Record<string, string> = {
  token_can_write:
    "This token can also change ManageBac. Make a read-only token (API Manager → Toggle: Read-only) and paste that one.",
  token_refused: "ManageBac refused this token. Check it, and the server.",
  managebac_unreachable: "ManageBac did not answer. Try again in a moment.",
  token_too_short: "That does not look like a ManageBac token.",
  secrets_key_missing: "OGC cannot store secrets yet (OGC_SECRETS_KEY): ask OGC.",
  not_connected: "Connect ManageBac first.",
  no_center: "Add a campus first: staff belong to a campus.",
};
const HOW: Record<PlanHow, { label: string; tone: ChipTone }> = {
  create: { label: "new", tone: "success" },
  matched: { label: "matched", tone: "info" },
  linked: { label: "already linked", tone: "muted" },
  exists: { label: "already there", tone: "muted" },
  missing: { label: "no OGC programme", tone: "warn" },
  outside: { label: "outside the OGC year", tone: "warn" },
};

export function ManagebacTab() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({
    queryKey: ["school", "managebac"],
    queryFn: () => platformApi.schoolManagebac(s),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError)
    return <ErrorState message="Could not load ManageBac." onRetry={() => q.refetch()} />;
  const v = q.data!;
  return (
    <div className="space-y-4">
      <Connection v={v} />
      {v.connected ? <Structure canImport={v.canImport} last={v.lastImport} /> : null}
      {v.connected ? <People v={v} /> : null}
      {v.connected ? <Timetables canImport={v.canImport} /> : null}
      {v.connected && v.canImport ? <UnitsAndTasks /> : null}
      {v.connected && v.canImport ? <HomeroomAttendanceRead /> : null}
      {v.connected && v.canImport ? <BehaviourReadCard /> : null}
      {v.connected && v.canImport ? <ClassAttendanceReadCard /> : null}
      {v.connected ? <StudentsStep v={v} /> : null}
      {v.connected && v.sync ? <SyncCard v={v} /> : null}
      <p className="text-xs text-muted">
        {t(
          "Steps: 1. the structure; 2. teachers, classes, homerooms and timetables; 3. students and parents, after the data processing agreement.",
        )}
      </p>
    </div>
  );
}

// ── K12-MB-sync: every night, the same steps by the system ───────────────────────────────────
function SyncCard({ v }: { v: ManagebacView }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const sync = v.sync!;
  const [problem, setProblem] = useState("");
  const q = useQuery({
    queryKey: ["school", "managebac", "sync"],
    queryFn: () => platformApi.schoolManagebac(s),
    refetchInterval: (x) => (x.state.data?.sync?.running ? 10_000 : false),
    initialData: v,
  });
  const live = q.data?.sync ?? sync;
  const act = async (path: string, method: "PUT" | "POST", body: object) => {
    setProblem("");
    try {
      const r = await platformApi.managebacSync(s, path, method, body);
      if (!r.ok) setProblem(CONNECT_PROBLEM[r.reason] ?? STUDENT_PROBLEM[r.reason] ?? r.reason);
    } catch {
      setProblem("OGC did not finish answering. Press again: the import goes on where it stopped.");
    }
    void qc.invalidateQueries({ queryKey: ["school", "managebac"] });
  };
  const last = live.last;
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Nightly sync")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Between 02:00 and 04:00 every night OGC runs the steps above by itself: structure, teachers, classes, homerooms, students and parents, timetables, and sessions again where a timetable changed (sessions already used stay). Students ManageBac no longer has leave: their sign-in is closed and they leave their classes; their records stay. Parent links still wait for an administrator to verify them.",
        )}
      </p>
      {v.canConnect ? (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={live.nightly}
              onChange={(e) =>
                void act("/v1/school/managebac/sync", "PUT", { nightly: e.target.checked })
              }
            />
            {t("Sync every night")}
          </label>
          <Button
            variant="ghost"
            disabled={live.running}
            onClick={() => void act("/v1/school/managebac/sync/run", "POST", {})}
          >
            {live.running ? t("Running… (a few minutes)") : t("Run now")}
          </Button>
          {problem ? (
            <span role="alert" className="text-danger">
              {t(problem)}
            </span>
          ) : null}
        </div>
      ) : null}
      {last ? (
        <div className="space-y-1 text-sm">
          <p className={last.finishedAt ? (last.ok ? "text-success" : "text-danger") : ""}>
            {t("Last run: {at} ({how})", {
              at: new Date(last.startedAt).toLocaleString(),
              how: last.trigger === "night" ? t("at night") : t("run now"),
            })}
            {last.finishedAt
              ? last.ok
                ? " ✔"
                : ` · ${last.error ?? t("with problems")}`
              : ` · ${t("running")}`}
          </p>
          <ul className="text-xs text-muted">
            {last.steps.map((x, i) => (
              <li key={i} className={x.ok ? "" : "text-danger"}>
                {x.ok ? "✔" : "✗"} {x.step}: {x.detail}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted">{t("Not run yet.")}</p>
      )}
    </Card>
  );
}

// ── K12-MB-3a: students and parents wait for the signed data privacy agreement ─────────────────
const DPA_PROBLEM: Record<string, string> = {
  invalid: "Fill in every field.",
  dpa_future: "The signing date cannot be in the future.",
  not_org_admin: "Only the school's administrator records the agreement.",
};
function StudentsStep({ v }: { v: ManagebacView }) {
  const t = useT();
  const save = useSchoolWrite();
  const [f, setF] = useState({ signedOn: "", version: "", reference: "", signatory: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const d = v.dpa;
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Students and parents")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Students and parents come from ManageBac only once the school and OGC have signed the student data privacy agreement. The school's administrator records it here (kept, never changed).",
        )}
      </p>
      {d ? (
        <p
          role="status"
          className="mb-3 rounded-ogc border border-success bg-success/10 px-3 py-2 text-sm"
        >
          {t("Agreement in force: {version}, signed {date} by {who} ({ref}).", {
            version: d.version,
            date: d.signedOn,
            who: d.signatory,
            ref: d.reference,
          })}
        </p>
      ) : (
        <p className="mb-3 rounded-ogc border border-amber bg-amber/10 px-3 py-2 text-sm">
          {t("No signed agreement recorded: students and parents cannot be imported yet.")}
        </p>
      )}
      {v.canConnect ? (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ path: "/managebac/dpa", body: f });
          }}
        >
          <Field label="Signed on">
            <input type="date" className={INPUT} value={f.signedOn} onChange={set("signedOn")} />
          </Field>
          <Field label="Version of the agreement">
            <input className={INPUT} value={f.version} onChange={set("version")} maxLength={60} />
          </Field>
          <Field label="Reference (number or file of the signed copy)">
            <input
              className={INPUT}
              value={f.reference}
              onChange={set("reference")}
              maxLength={200}
            />
          </Field>
          <Field label="Signed for the school by">
            <input
              className={INPUT}
              value={f.signatory}
              onChange={set("signatory")}
              maxLength={120}
            />
          </Field>
          <div className="flex items-center gap-3 sm:col-span-2">
            <Button
              type="submit"
              disabled={save.isPending || !f.signedOn || !f.version || !f.reference || !f.signatory}
            >
              {d ? t("Record a new agreement") : t("Record the signed agreement")}
            </Button>
            {save.data && !save.data.ok ? (
              <span role="alert" className="text-sm text-danger">
                {t(DPA_PROBLEM[save.data.reason] ?? save.data.reason)}
              </span>
            ) : null}
          </div>
        </form>
      ) : null}
      {d ? <StudentsImport v={v} /> : null}
      {d ? <PhotoBasis v={v} /> : null}
    </Card>
  );
}

/** K12-MB-3c: staff see students' photos once the school recorded the parents' photo consent. */
function PhotoBasis({ v }: { v: ManagebacView }) {
  const t = useT();
  const save = useSchoolWrite();
  const [source, setSource] = useState("");
  const b = v.photoBasis;
  return (
    <div className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
      <h3 className="font-semibold">{t("Students' photos")}</h3>
      <p className="text-muted">
        {t(
          "Staff (not teachers, students or parents) see a student's photo, fetched from ManageBac when they open it; OGC never stores photos. They show once the school records where parents consented (the enrolment agreement). A parent who withdraws: turn that student's photo off.",
        )}
      </p>
      {b ? (
        <p role="status" className="text-success">
          {t("Photos shown, on the basis of: {source} (recorded {date}).", {
            source: b.source,
            date: b.recordedAt.slice(0, 10),
          })}
        </p>
      ) : (
        <p className="text-amber">{t("No basis recorded: no photo is shown.")}</p>
      )}
      {v.canConnect ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ path: "/managebac/photo-basis", body: { source } });
          }}
        >
          <Field label="Where parents consented to the photos">
            <input
              className={INPUT}
              value={source}
              maxLength={200}
              placeholder={t("e.g. Enrolment agreement, photo clause")}
              onChange={(e) => setSource(e.target.value)}
            />
          </Field>
          <Button type="submit" disabled={save.isPending || !source.trim()}>
            {t("Record the basis")}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

const STUDENT_PROBLEM: Record<string, string> = {
  no_dpa: "Record the signed agreement first.",
  nothing_read: "Read from ManageBac first.",
  self_verify: "You imported these parents: another administrator of the school must verify them.",
  needs_admin:
    "Only a school administrator (not the importer) can verify parents: staff accounts may verify only within their own center.",
  not_org_admin: "Only the school's administrator imports students and parents.",
};
const SKIP_REASON: Record<string, string> = {
  no_programme: "programme or current year not in OGC",
  email_in_use: "e-mail already used by another person",
  over_cap: "over the learner limit",
  no_email: "no e-mail in ManageBac",
};
function StudentsImport({ v }: { v: ManagebacView }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [read, setRead] = useState<StudentsRead | null>(null);
  const [plan, setPlan] = useState<StudentsPlan | null>(null);
  const [step, setStep] = useState<{ what: string; r: StudentsStepResult } | null>(null);
  const fail = (r: { ok: boolean; reason?: string }) =>
    setProblem(
      STUDENT_PROBLEM[r.reason ?? ""] ?? CONNECT_PROBLEM[r.reason ?? ""] ?? r.reason ?? "",
    );
  const loop = async (what: string, run: () => Promise<boolean>) => {
    setBusy(what);
    setProblem("");
    let tries = 0;
    try {
      for (;;) {
        try {
          if (!(await run())) break;
          tries = 0;
        } catch (e) {
          if (tries++ < 2 && !(e instanceof ApiError && e.status === 502)) {
            await new Promise((ok) => setTimeout(ok, 3000));
            continue;
          }
          throw e;
        }
      }
    } catch {
      setProblem("OGC did not finish answering. Press again: the import goes on where it stopped.");
    } finally {
      setBusy("");
      void qc.invalidateQueries({ queryKey: ["school"] });
    }
  };
  const readAll = () => {
    let next: StudentsRead["next"] = null;
    let first = true;
    return loop("read", async () => {
      const r = await platformApi.schoolWrite(s, "/managebac/students/read", { next });
      if (!r.ok || !r.read) {
        fail(r.ok ? { ok: false, reason: "invalid" } : r);
        return false;
      }
      setRead(r.read);
      next = r.read.next;
      const go = first || next !== null;
      first = false;
      return go && next !== null;
    });
  };
  const importAll = (apply: boolean) =>
    loop(apply ? "import" : "preview", async () => {
      const r = await platformApi.schoolWrite(s, "/managebac/students", { apply });
      if (!r.ok || !r.students) {
        fail(r.ok ? { ok: false, reason: "invalid" } : r);
        return false;
      }
      setPlan(r.students);
      return apply && r.students.more;
    });
  const stepAll = (what: "verify" | "consent") => {
    let acc: StudentsStepResult = { done: 0, left: 0, failed: 0 };
    return loop(what, async () => {
      const r = await platformApi.schoolWrite(s, `/managebac/students/${what}`, {});
      if (!r.ok || !r.step) {
        fail(r.ok ? { ok: false, reason: "invalid" } : r);
        return false;
      }
      acc = {
        done: acc.done + r.step.done,
        left: r.step.left,
        failed: acc.failed + r.step.failed,
        reason: r.step.reason,
      };
      setStep({ what, r: acc });
      if (r.step.reason) fail({ ok: false, reason: r.step.reason });
      return !r.step.reason && r.step.done > 0 && r.step.left > 0;
    });
  };
  const p = plan;
  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4 text-sm">
      {v.canConnect ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!!busy} onClick={() => void readAll()}>
            {busy === "read" ? t("Reading…") : t("1. Read from ManageBac")}
          </Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => void importAll(false)}>
            {t("Preview")}
          </Button>
          <Button disabled={!!busy} onClick={() => void importAll(true)}>
            {busy === "import" ? t("Importing…") : t("2. Import")}
          </Button>
        </div>
      ) : null}
      {v.canImport ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" disabled={!!busy} onClick={() => void stepAll("verify")}>
            {t("3. Verify the parents (another administrator)")}
          </Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => void stepAll("consent")}>
            {t("4. Record consent from the enrolment records")}
          </Button>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="text-danger">
          {t(problem)}
        </p>
      ) : null}
      {read ? (
        <p role="status">
          {t("Read: {s} students, {p} parents, {m} class places", {
            s: read.counts.students,
            p: read.counts.parents,
            m: read.counts.memberships,
          })}
          {read.next ? ` · ${t("page {n} / {of}", { n: read.page, of: read.pages })}` : ` ✔`}
        </p>
      ) : null}
      {p ? (
        <div className="space-y-1">
          <p className={p.applied && !p.more ? "text-success" : ""}>
            {t(
              "Students: {linked} linked · {matched} matched · {create} to add · {waiting} waiting for the queue. Parents: {glinked} linked · {gmatched} matched · {gcreate} to add · {claims} children to link · {gwaiting} waiting for their children.",
              {
                linked: p.students.linked,
                matched: p.students.matched,
                create: p.students.create,
                waiting: p.students.waiting,
                glinked: p.guardians.linked,
                gmatched: p.guardians.matched,
                gcreate: p.guardians.create,
                claims: p.guardians.claims,
                gwaiting: p.guardians.waiting,
              },
            )}
          </p>
          <p>
            {t(
              "{r} students to add to {c} classes · profiles {ps}, enrolments {pe}, homerooms {ph} · learners {now} / {limit} · parent links to verify {v} · consents to record {k}",
              {
                r: p.roster.learners,
                c: p.roster.classes,
                ps: p.records.students,
                pe: p.records.enrolments,
                ph: p.records.homerooms,
                now: p.cap.now,
                limit: p.cap.limit,
                v: p.toVerify,
                k: p.toConsent,
              },
            )}
          </p>
          {[...p.students.skipped, ...p.guardians.skipped].map((x) => (
            <p key={x.reason} className="text-amber">
              {t("Left out: {n} ({why})", { n: x.n, why: t(SKIP_REASON[x.reason] ?? x.reason) })}
            </p>
          ))}
          {p.applied ? (
            <p className="text-xs text-muted">
              {p.more
                ? t("Stopped to answer in time: press Import again.")
                : t(
                    "{q} requests queued. The directory queue adds about 200 a minute: import again a few minutes later to add parents, classes and records.",
                    { q: p.queued },
                  )}
            </p>
          ) : null}
        </div>
      ) : null}
      {step ? (
        <p role="status">
          {t("{what}: {done} done, {left} left, {failed} not done", {
            what: step.what === "verify" ? t("Parent links verified") : t("Consents recorded"),
            done: step.r.done,
            left: step.r.left,
            failed: step.r.failed,
          })}
        </p>
      ) : null}
    </div>
  );
}

function Connection({ v }: { v: ManagebacView }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [host, setHost] = useState(v.host ?? HOSTS[0]!);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const save = async (tok: string) => {
    setBusy(true);
    setProblem("");
    try {
      const r = await platformApi.managebacConnect(s, host, tok);
      if (!r.ok) setProblem(CONNECT_PROBLEM[r.reason] ?? r.reason);
      else {
        setToken("");
        void qc.invalidateQueries({ queryKey: ["school", "managebac"] });
      }
    } catch {
      setProblem("ManageBac did not answer. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">{t("ManageBac connection")}</h2>
        {v.connected ? (
          <Chip tone="success">{t("Connected · read-only")}</Chip>
        ) : (
          <Chip tone="muted">{t("Not connected")}</Chip>
        )}
      </div>
      {v.connected ? (
        <div className="mb-3 grid gap-3 sm:grid-cols-3">
          <StatTile
            label={t("School in ManageBac")}
            value={v.school ?? "—"}
            icon="building"
            tone="blue"
          />
          <StatTile label={t("Permissions (read)")} value={v.grants} icon="check" tone="green" />
          <StatTile
            label={t("Saved")}
            value={v.setAt ? new Date(v.setAt).toLocaleDateString("vi-VN") : "—"}
            hint={v.host ?? undefined}
            icon="clock"
            tone="purple"
          />
        </div>
      ) : null}
      {v.canConnect ? (
        <>
          <p className="mb-3 text-sm text-muted">
            {t(
              "In ManageBac: Settings → Develop: API Manager → new token, Toggle: Read-only, save. Paste it here: OGC tests it, refuses it if it can write, stores it encrypted and never shows it again.",
            )}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Server">
              <select
                className={INPUT}
                value={host}
                onChange={(e) => setHost(e.target.value)}
                aria-label={t("Server")}
              >
                {HOSTS.map((h) => (
                  <option key={h}>{h}</option>
                ))}
              </select>
            </Field>
            <Field label="Read-only token">
              <input
                type="password"
                autoComplete="off"
                className={`${INPUT} w-80`}
                value={token}
                aria-label={t("Read-only token")}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <Button
              disabled={busy || token.length < 16 || !v.secretsReady}
              onClick={() => void save(token)}
            >
              {v.connected ? t("Replace the token") : t("Test and save")}
            </Button>
            {v.connected ? (
              <Button variant="ghost" disabled={busy} onClick={() => void save("")}>
                {t("Disconnect")}
              </Button>
            ) : null}
          </div>
          {problem ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              {t(problem)}
            </p>
          ) : null}
          {!v.secretsReady ? (
            <p className="mt-2 text-sm text-danger">{t(CONNECT_PROBLEM.secrets_key_missing!)}</p>
          ) : null}
        </>
      ) : !v.connected ? (
        <p className="text-sm text-muted">{t("The school's org admin connects ManageBac.")}</p>
      ) : null}
    </Card>
  );
}

function Structure({ canImport, last }: { canImport: boolean; last: StructurePlan | null }) {
  const t = useT();
  const preview = useSchoolWrite();
  const run = useSchoolWrite();
  const [align, setAlign] = useState(false);
  const plan =
    (run.data?.ok ? run.data.structure : undefined) ??
    (preview.data?.ok ? preview.data.structure : undefined) ??
    null;
  const shown = plan ?? last;
  const problem = (r?: { ok: boolean; reason?: string }) =>
    r && !r.ok ? (
      <span role="alert" className="text-sm text-danger">
        {t(CONNECT_PROBLEM[r.reason ?? ""] ?? r.reason ?? "")}
      </span>
    ) : null;
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Import the structure")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "The current and coming years of the programmes OGC has (IB PYP, MYP, DP; the MOET subjects ps / ms / hs as GDPT 2018; the AP courses into the AP programme): years and terms, holidays, subjects. OGC adds and links; it never deletes or renames. Importing again adds only what is new.",
        )}
      </p>
      {canImport ? (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Button
            variant="ghost"
            disabled={preview.isPending}
            onClick={() => {
              run.reset();
              preview.mutate({ path: "/managebac/structure", body: { apply: false, align } });
            }}
          >
            {preview.isPending ? t("Reading ManageBac…") : t("Preview")}
          </Button>
          <Button
            disabled={!preview.data?.ok || run.isPending}
            onClick={() =>
              run.mutate(
                { path: "/managebac/structure", body: { apply: true, align } },
                { onSuccess: () => preview.reset() },
              )
            }
          >
            {t("Import")}
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={align}
              onChange={(e) => {
                setAlign(e.target.checked);
                preview.reset();
              }}
            />
            {t(
              "Follow ManageBac: give matched years ManageBac's dates and remove their terms ManageBac does not have",
            )}
          </label>
          {problem(preview.data)}
          {problem(run.data)}
        </div>
      ) : (
        <p className="mb-3 text-sm text-muted">
          {t("Read-only: only staff with school:manage import.")}
        </p>
      )}
      {shown ? <PlanView p={shown} /> : null}
    </Card>
  );
}

function How({ how }: { how: PlanHow }) {
  const t = useT();
  return <Chip tone={HOW[how].tone}>{t(HOW[how].label)}</Chip>;
}

function PlanView({ p }: { p: StructurePlan }) {
  const t = useT();
  return (
    <div className="space-y-4">
      <p role="status" className={`text-sm ${p.applied ? "text-success" : ""}`}>
        {p.applied
          ? t("Imported {at}", { at: new Date(p.at).toLocaleString("vi-VN") })
          : t("Preview {at}: nothing is changed yet.", {
              at: new Date(p.at).toLocaleString("vi-VN"),
            })}
      </p>
      <div className="grid gap-3 sm:grid-cols-4">
        <StatTile label={t("New years")} value={p.counts.years} icon="clock" tone="blue" />
        <StatTile label={t("New terms")} value={p.counts.terms} icon="book" tone="purple" />
        <StatTile label={t("New holidays")} value={p.counts.holidays} icon="star" tone="orange" />
        <StatTile label={t("New subjects")} value={p.counts.subjects} icon="chart" tone="green" />
      </div>
      <section>
        <h3 className="mb-1 text-sm font-semibold">{t("Programmes")}</h3>
        <ul className="divide-y divide-border text-sm">
          {p.programmes.map((x) => (
            <li key={x.code} className="flex flex-wrap items-center gap-2 py-1.5">
              <code className="w-20 text-xs">{x.code}</code>
              <span className="flex-1">
                {x.name} → {x.ogc ?? t("add a programme of this kind on the Programmes tab")}
              </span>
              <How how={x.how} />
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="mb-1 text-sm font-semibold">{t("Years, terms and holidays")}</h3>
        <ul className="space-y-3 text-sm">
          {p.years.map((y) => (
            <li key={`${y.code}-${y.name}`} className="rounded-ogc border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-xs">{y.code}</code>
                <span className="font-medium">{y.name}</span>
                <span className="text-muted tabular-nums">
                  {y.startsOn} → {y.endsOn}
                </span>
                {y.ogc ? <span className="text-muted">→ {y.ogc}</span> : null}
                <span className="flex-1" />
                <How how={y.how} />
              </div>
              {y.dates ? (
                <p className="mt-1 text-xs text-amber">
                  {t("OGC dates become {from} → {to}", { from: y.dates.from, to: y.dates.to })}
                </p>
              ) : null}
              {y.removeTerms?.length ? (
                <p className="mt-1 text-xs text-danger">
                  {t("OGC terms removed (not in ManageBac): {list}", {
                    list: y.removeTerms.join(", "),
                  })}
                </p>
              ) : null}
              {y.terms.length ? (
                <ul className="mt-2 space-y-1">
                  {y.terms.map((x) => (
                    <li
                      key={x.name + x.startsOn}
                      className="flex flex-wrap items-center gap-2 text-xs"
                    >
                      <span className="w-60">{x.name}</span>
                      <span className="tabular-nums text-muted">
                        {x.startsOn} → {x.endsOn}
                      </span>
                      <How how={x.how} />
                    </li>
                  ))}
                </ul>
              ) : null}
              {y.holidays.length ? (
                <p className="mt-2 text-xs text-muted">
                  {t("Holidays")}:{" "}
                  {y.holidays
                    .map(
                      (h) =>
                        `${h.from === h.to ? h.from : `${h.from} → ${h.to}`}${h.how === "create" ? " ✚" : ""}`,
                    )
                    .join(" · ")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="mb-1 text-sm font-semibold">
          {t("Subjects")} ·{" "}
          {t("{n} new", { n: p.subjects.filter((x) => x.how === "create").length })}
        </h3>
        <div className="space-y-2">
          {[...new Set(p.subjects.map((x) => x.code))].map((code) => {
            const list = p.subjects.filter((x) => x.code === code);
            const prog = p.programmes.find((x) => x.code === code);
            return (
              <div key={code} className="grid grid-cols-[9rem_1fr] items-start gap-2">
                <div className="pt-0.5 text-xs">
                  <div className="font-medium">{prog?.ogc ?? prog?.name ?? code}</div>
                  <div className="text-muted">
                    {t("{n} new", { n: list.filter((x) => x.how === "create").length })} /{" "}
                    {list.length}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((x) => (
                    <span
                      key={`${x.code}-${x.name}`}
                      title={`${x.group ? `${x.group} · ` : ""}${t(HOW[x.how].label)}`}
                      className={`rounded-full border px-2 py-0.5 text-xs ${
                        x.how === "create"
                          ? "border-success bg-success/10"
                          : x.how === "missing"
                            ? "border-amber bg-amber/10"
                            : "border-border text-muted"
                      }`}
                    >
                      {x.name}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted">
          {t(
            "Green: new subject. Grey: already in OGC (same name), linked. Hover a subject for its group.",
          )}
        </p>
      </section>
    </div>
  );
}

// ── MB-2a: teachers, classes and homerooms ────────────────────────────────────────────────────
const GROUP_REASON: Record<"no_programme" | "no_year" | "no_grade", string> = {
  no_programme: "no OGC programme of this kind",
  no_year: "the OGC programme has no current year",
  no_grade: "no OGC grade with this number or name",
};
const PRESET_SHORT: Record<string, string> = {
  ib_pyp: "IB PYP",
  ib_myp: "IB MYP",
  ib_dp: "IB DP",
  gdpt_primary: "Tiểu học",
  gdpt_lower: "THCS",
  gdpt_upper: "THPT",
  us_ap: "AP",
};

function People({ v }: { v: ManagebacView }) {
  const t = useT();
  const [center, setCenter] = useState(v.centers[0]?.id ?? "");
  const preview = useSchoolWrite();
  const run = useSchoolWrite();
  const shown =
    (run.data?.ok ? run.data.people : undefined) ??
    (preview.data?.ok ? preview.data.people : undefined) ??
    v.lastPeople;
  const problem = (r?: { ok: boolean; reason?: string }) =>
    r && !r.ok ? (
      <span role="alert" className="text-sm text-danger">
        {t(CONNECT_PROBLEM[r.reason ?? ""] ?? r.reason ?? "")}
      </span>
    ) : null;
  const body = (apply: boolean) => ({
    path: "/managebac/people",
    body: { apply, ...(center ? { center } : {}) },
  });
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Teachers, classes and homerooms")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Teachers are matched to OGC people by e-mail; the others are invited (they can sign in with that e-mail; no e-mail is sent). The classes of the imported years are created by the directory queue, about 50 a minute; import again a few minutes later to attach them to their year, subject and grade, and add co-teachers. Year groups become homerooms with their homeroom advisor. No student or parent is read.",
        )}
      </p>
      {v.canConnect ? (
        <div className="mb-3 flex flex-wrap items-end gap-3">
          {v.centers.length > 1 ? (
            <Field label="Campus for the classes">
              <select
                className={INPUT}
                value={center}
                onChange={(e) => setCenter(e.target.value)}
                aria-label={t("Campus for the classes")}
              >
                {v.centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Button
            variant="ghost"
            disabled={preview.isPending}
            onClick={() => {
              run.reset();
              preview.mutate(body(false));
            }}
          >
            {preview.isPending ? t("Reading ManageBac…") : t("Preview")}
          </Button>
          <Button
            disabled={!preview.data?.ok || run.isPending}
            onClick={() => run.mutate(body(true), { onSuccess: () => preview.reset() })}
          >
            {run.isPending ? t("Importing…") : t("Import")}
          </Button>
          {problem(preview.data)}
          {problem(run.data)}
        </div>
      ) : (
        <p className="mb-3 text-sm text-muted">
          {t("Only the school's org admin imports people.")}
        </p>
      )}
      {shown ? <PeopleView p={shown} /> : null}
      {v.canConnect && shown?.unassigned ? (
        <Unassigned
          u={shown.unassigned}
          center={center}
          onDone={() => {
            run.reset();
            preview.mutate(body(false));
          }}
        />
      ) : null}
    </Card>
  );
}

/*
 * MB-2i (owner 27/12): ManageBac people who teach no class. Each defaults to staff with Basic
 * access (no staff page until the administrator gives department roles); teacher or skip instead.
 */
const CHOICE_LABEL: Record<UnassignedChoice, string> = {
  staff: "Staff (Basic)",
  teacher: "Teacher",
  skip: "Skip",
};
function Unassigned({
  u,
  center,
  onDone,
}: {
  u: NonNullable<PeoplePlan["unassigned"]>;
  center: string;
  onDone: () => void;
}) {
  const t = useT();
  const send = useSchoolWrite();
  const [choice, setChoice] = useState<Record<string, UnassignedChoice>>({});
  const people = u.people;
  if (!people)
    return u.count ? (
      <p className="mt-3 rounded-ogc border border-amber bg-amber/10 px-3 py-2 text-sm">
        {t("{n} ManageBac people teach no class and wait for a role. Preview to choose for each.", {
          n: u.count,
        })}
      </p>
    ) : null;
  const of = (id: string) => choice[id] ?? "staff";
  const done = send.data?.ok ? send.data : null;
  return (
    <section className="mt-4 space-y-2">
      <h3 className="font-semibold">
        {t("People who teach no class ({n})", { n: people.length })}
      </h3>
      <p className="text-sm text-muted">
        {t(
          "Active ManageBac staff who are not in OGC and teach no class. Staff start with Basic access (their own profile) until you give them roles on the Members page. Nothing is sent by e-mail; the nightly sync never invites them.",
        )}
        {u.skipped ? ` ${t("{n} skipped earlier.", { n: u.skipped })}` : ""}
      </p>
      {done ? (
        <p role="status" className="text-sm text-success">
          {t("Queued: {a} staff, {b} teachers; {c} skipped{f}.", {
            a: done.staff ?? 0,
            b: done.teachers ?? 0,
            c: done.skipped ?? 0,
            f: done.failed ? ` · ${t("{n} refused", { n: done.failed })}` : "",
          })}
        </p>
      ) : null}
      {people.length ? (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            {(["staff", "teacher", "skip"] as const).map((c) => (
              <button
                key={c}
                type="button"
                className="rounded-full border border-border px-2.5 py-1 hover:bg-surface-2"
                onClick={() => setChoice(Object.fromEntries(people.map((p) => [p.mbId, c])))}
              >
                {t("All: {c}", { c: t(CHOICE_LABEL[c]) })}
              </button>
            ))}
          </div>
          <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-ogc border border-border">
            {people.map((p) => (
              <li key={p.mbId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{p.name}</span>
                  <span className="ml-2 text-xs text-muted">{p.email}</span>
                </span>
                <select
                  className={INPUT}
                  aria-label={t("Role for {name}", { name: p.name })}
                  value={of(p.mbId)}
                  onChange={(e) =>
                    setChoice((x) => ({ ...x, [p.mbId]: e.target.value as UnassignedChoice }))
                  }
                >
                  {(["staff", "teacher", "skip"] as const).map((c) => (
                    <option key={c} value={c}>
                      {t(CHOICE_LABEL[c])}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              disabled={send.isPending}
              onClick={() =>
                send.mutate(
                  {
                    path: "/managebac/unassigned",
                    body: {
                      ...(center ? { center } : {}),
                      choices: people.slice(0, 100).map((p) => ({ mbId: p.mbId, as: of(p.mbId) })),
                    },
                  },
                  { onSuccess: (r) => (r.ok ? onDone() : undefined) },
                )
              }
            >
              {send.isPending ? t("Inviting…") : t("Invite")}
            </Button>
            {people.length > 100 ? (
              <span className="text-xs text-muted">{t("The first 100 now; the rest after.")}</span>
            ) : null}
            {send.data && !send.data.ok ? (
              <span role="alert" className="text-sm text-danger">
                {t(CONNECT_PROBLEM[send.data.reason] ?? send.data.reason)}
              </span>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

function PeopleView({ p }: { p: PeoplePlan }) {
  const t = useT();
  return (
    <div className="space-y-3">
      <p role="status" className={`text-sm ${p.applied ? "text-success" : ""}`}>
        {p.applied
          ? t("Imported {at}: {q} requests queued{f}.", {
              at: new Date(p.at).toLocaleString("vi-VN"),
              q: p.queued,
              f: p.failed ? ` · ${t("{n} refused", { n: p.failed })}` : "",
            })
          : t("Preview {at}: nothing is changed yet.", {
              at: new Date(p.at).toLocaleString("vi-VN"),
            })}
      </p>
      {p.pending ? (
        <p className="rounded-ogc border border-amber bg-amber/10 px-3 py-2 text-sm">
          {t(
            "The directory queue is still creating people and classes. Import again in a few minutes to attach the rest.",
          )}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile
          label={t("Teachers")}
          value={p.teachers.linked + p.teachers.matched + p.teachers.invite + p.teachers.waiting}
          hint={t("{a} linked · {b} matched · {c} to invite · {d} waiting", {
            a: p.teachers.linked,
            b: p.teachers.matched,
            c: p.teachers.invite,
            d: p.teachers.waiting,
          })}
          icon="users"
          tone="blue"
        />
        <StatTile
          label={t("Subject classes")}
          value={p.classes.linked + p.classes.waiting + p.classes.create}
          hint={t("{a} new · {b} waiting · {c} attached now · {d} co-teachers", {
            a: p.classes.create,
            b: p.classes.waiting,
            c: p.classes.attach,
            d: p.classes.coTeachers,
          })}
          icon="book"
          tone="green"
        />
        <StatTile
          label={t("Homerooms")}
          value={p.homerooms.create + p.homerooms.linked}
          hint={t("{a} new · {b} with a homeroom advisor", {
            a: p.homerooms.create,
            b: p.homerooms.teacher,
          })}
          icon="building"
          tone="purple"
        />
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {p.center ? <Chip tone="muted">{t("Campus: {name}", { name: p.center.name })}</Chip> : null}
        {p.classes.byProgramme.map((x) => (
          <Chip key={x.programme} tone="info">
            {PRESET_SHORT[x.programme] ?? x.programme}: {x.classes}
          </Chip>
        ))}
        {p.classes.skipped.noSubject ? (
          <Chip tone="warn">
            {t("{n} classes without a subject", { n: p.classes.skipped.noSubject })}
          </Chip>
        ) : null}
        {p.classes.skipped.pastYear ? (
          <Chip tone="muted">
            {t("{n} classes of other years", { n: p.classes.skipped.pastYear })}
          </Chip>
        ) : null}
        {p.classes.skipped.noProgramme ? (
          <Chip tone="warn">
            {t("{n} classes of a subject not imported", { n: p.classes.skipped.noProgramme })}
          </Chip>
        ) : null}
        {p.homerooms.skipped ? (
          <Chip tone="warn">
            {t("{n} year groups without an OGC year or grade", { n: p.homerooms.skipped })}
          </Chip>
        ) : null}
      </div>
      {p.classes.regrade || p.homerooms.regrade ? (
        <p className="text-xs text-amber">
          {t(
            "Moved to their right grade: {c} classes, {h} homerooms (ManageBac's grade number is the grade plus one).",
            {
              c: p.classes.regrade ?? 0,
              h: p.homerooms.regrade ?? 0,
            },
          )}
        </p>
      ) : null}
      {p.classes.newSubjects?.length ? (
        <p className="text-xs text-muted">
          {t("Subjects made for these classes: {list}", { list: p.classes.newSubjects.join(", ") })}
        </p>
      ) : null}
      {(p.classes.unmatchedSubjects ?? []).map((u) => (
        <p key={u.code} className="text-xs text-danger">
          {t(
            "{code}: classes of these ManageBac subjects match no OGC subject (add or import them, then import again): {names}",
            {
              code: u.code,
              names: u.names.join(", "),
            },
          )}
        </p>
      ))}
      {(p.homerooms.skippedGroups ?? []).length ? (
        <ul className="text-xs text-muted">
          {p.homerooms.skippedGroups!.map((g) => (
            <li key={`${g.code}-${g.name}`}>
              {g.name} ({g.code}
              {g.grade ? ` · ${g.grade}` : ""}): {t(GROUP_REASON[g.reason])}
            </li>
          ))}
        </ul>
      ) : null}
      {p.teachers.staff.length ? (
        <p className="text-xs text-muted">
          {t(
            "Their e-mail belongs to an admin or staff member of OGC, so they are not made teachers: {names}",
            {
              names: p.teachers.staff.join(", "),
            },
          )}
        </p>
      ) : null}
    </div>
  );
}

// ── MB-2b: class timetables, in chunks ─────────────────────────────────────────────────────────
function Timetables({ canImport }: { canImport: boolean }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [sum, setSum] = useState<TimetableImportResult | null>(null);
  const [problem, setProblem] = useState("");
  // where an import that stopped goes on from (the next press continues it)
  const [resume, setResume] = useState<{
    offset: number;
    acc: TimetableImportResult | null;
  } | null>(null);
  const run = async () => {
    setBusy(true);
    setProblem("");
    let offset: number | null = resume?.offset ?? 0;
    let acc: TimetableImportResult | null = resume?.acc ?? null;
    if (!resume) setSum(null);
    setResume(null);
    let tries = 0;
    try {
      while (offset !== null) {
        let r;
        try {
          r = await platformApi.schoolWrite(s, "/managebac/timetable", { offset });
        } catch (e) {
          // a slow answer (proxy timeout) or a lost connection: the same part, twice more
          const status = e instanceof ApiError ? e.status : 0;
          if (status !== 502 && tries < 2) {
            tries++;
            await new Promise((ok) => setTimeout(ok, 3000));
            continue;
          }
          throw e;
        }
        tries = 0;
        if (!r.ok || !r.timetable) {
          setResume({ offset, acc });
          setProblem(r.ok ? "invalid" : r.reason);
          break;
        }
        const x: TimetableImportResult = r.timetable;
        const merge = (a: { programme: string; periods: number[] }[], b: typeof a) => {
          const m = new Map(a.map((y) => [y.programme, new Set(y.periods)]));
          for (const y of b)
            for (const p of y.periods) m.set(y.programme, (m.get(y.programme) ?? new Set()).add(p));
          return [...m].map(([programme, ps]) => ({
            programme,
            periods: [...ps].sort((p, q) => p - q),
          }));
        };
        acc = acc
          ? {
              ...x,
              done: acc.done + x.done,
              slots: acc.slots + x.slots,
              noSlots: acc.noSlots + x.noSlots,
              unread: (acc.unread ?? 0) + (x.unread ?? 0),
              placeholders: [...new Set([...acc.placeholders, ...x.placeholders])],
              skippedYears: [...new Set([...acc.skippedYears, ...x.skippedYears])],
              missingPeriods: merge(acc.missingPeriods, x.missingPeriods),
              timetables: [
                ...acc.timetables,
                ...x.timetables.filter((y) => !acc!.timetables.some((z) => z.id === y.id)),
              ],
            }
          : x;
        setProgress({ done: acc.done, total: x.total });
        setSum(acc);
        offset = x.next;
      }
    } catch (e) {
      setResume(offset === null ? null : { offset, acc });
      const reason =
        e instanceof ApiError && e.body && typeof e.body === "object" && "reason" in e.body
          ? String((e.body as { reason: unknown }).reason)
          : "";
      setProblem(
        reason || "OGC did not finish answering. Press again: the import goes on where it stopped.",
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["school"] });
    }
  };
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Class timetables")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Each attached class's timetable in ManageBac goes into a weekly timetable called ManageBac in its year (a class's lessons are replaced by ManageBac's each time). ManageBac period n goes to the OGC period numbered n; a programme with no bell schedule gets periods 1…N with placeholder times to correct. No session is generated: check the bell times, then generate sessions on the Timetable tab.",
        )}
      </p>
      {canImport ? (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Button disabled={busy} onClick={() => void run()}>
            {busy
              ? t("Importing…")
              : resume
                ? t("Go on with the import")
                : t("Import the timetables")}
          </Button>
          {progress ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="h-2 w-40 overflow-hidden rounded-full bg-surface-2">
                <span
                  className="block h-full bg-brand transition-all"
                  style={{
                    width: `${progress.total ? Math.round((100 * progress.done) / progress.total) : 100}%`,
                  }}
                />
              </span>
              {t("{done} / {total} classes", progress)}
            </span>
          ) : null}
          {problem ? (
            <span role="alert" className="text-sm text-danger">
              {t(CONNECT_PROBLEM[problem] ?? problem)}
            </span>
          ) : null}
        </div>
      ) : (
        <p className="mb-3 text-sm text-muted">
          {t("Read-only: only staff with school:manage import.")}
        </p>
      )}
      {sum ? (
        <div className="space-y-2 text-sm">
          {!sum.total ? (
            <p className="text-muted">
              {t("No class is attached yet: import teachers and classes first.")}
            </p>
          ) : (
            <p role="status" className={sum.next === null ? "text-success" : ""}>
              {t("{slots} lessons placed · {none} classes without a timetable in ManageBac", {
                slots: sum.slots,
                none: sum.noSlots,
              })}
            </p>
          )}
          {sum.unread ? (
            <p className="text-amber">
              {t(
                "ManageBac did not give the timetable of {n} classes this time; they were left as they were. Import again later.",
                { n: sum.unread },
              )}
            </p>
          ) : null}
          {sum.placeholders.length ? (
            <p className="rounded-ogc border border-amber bg-amber/10 px-3 py-2">
              {t(
                "Placeholder bell times were made for: {list}. Correct them on Timetable → Bell schedule before generating sessions.",
                {
                  list: sum.placeholders.join(", "),
                },
              )}
            </p>
          ) : null}
          {sum.missingPeriods.map((m) => (
            <p key={m.programme} className="text-danger">
              {t(
                "{programme}: no OGC period numbered {periods}; those lessons were left out. Add them to the bell schedule and import again.",
                {
                  programme: m.programme,
                  periods: m.periods.join(", "),
                },
              )}
            </p>
          ))}
          {sum.offsets?.some((o) => o.offset !== 0) ? (
            <p className="text-xs text-muted">
              {t("Numbered as on ManageBac's screen: {list}", {
                list: sum.offsets
                  .filter((o) => o.offset !== 0)
                  .map((o) => `${o.programme} (${t("from period 0")})`)
                  .join(", "),
              })}
            </p>
          ) : null}
          {sum.skippedYears.length ? (
            <p className="text-muted">
              {t("Left alone, they already have another timetable for those dates: {list}", {
                list: sum.skippedYears.join(", "),
              })}
            </p>
          ) : null}
          {sum.timetables.length ? (
            <Link className="text-brand underline" to="/school?tab=timetable">
              {t("Open the Timetable tab")}
            </Link>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

// ── K12-MB-4: units (with their planner) and coursework, read only ────────────────────────────
function UnitsAndTasks() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const st = useQuery({
    queryKey: ["school", "managebac", "units"],
    queryFn: () => platformApi.mbUnitsState(s),
  });
  const [busy, setBusy] = useState<"units" | "tasks" | "grades" | null>(null);
  const [resumeGrades, setResumeGrades] = useState<number | null>(null);
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState("");
  const [resumeUnits, setResumeUnits] = useState<UnitsReadNext>(null);
  const [resumeTasks, setResumeTasks] = useState<number | null>(null);
  const reasonOf = (e: unknown) =>
    e instanceof ApiError && e.body && typeof e.body === "object" && "reason" in e.body
      ? String((e.body as { reason: unknown }).reason)
      : "OGC did not finish answering. Press again: the reading goes on where it stopped.";
  const runUnits = async () => {
    setBusy("units");
    setProblem("");
    let next: UnitsReadNext = resumeUnits;
    setResumeUnits(null);
    let tries = 0;
    let planners = 0;
    try {
      for (let i = 0; i < 1000; i++) {
        let r;
        try {
          r = await platformApi.mbUnitsStep(s, next);
        } catch (e) {
          if (tries++ < 2) {
            await new Promise((ok) => setTimeout(ok, 3000));
            continue;
          }
          throw e;
        }
        tries = 0;
        if (!r.ok) {
          setResumeUnits(next);
          setProblem(r.reason);
          return;
        }
        const u: UnitsRead = r.units;
        planners += u.details;
        setLine(
          u.phase === "detail" || u.phase === "done"
            ? t("Planners: {n} read, {left} left", { n: planners, left: u.left })
            : t("Units list: page {page} of {pages}", { page: u.page, pages: u.pages }),
        );
        next = u.next;
        if (!next) break;
      }
      setLine(t("Units are up to date."));
    } catch (e) {
      setResumeUnits(next);
      setProblem(reasonOf(e));
    } finally {
      setBusy(null);
      void qc.invalidateQueries({ queryKey: ["school", "managebac", "units"] });
    }
  };
  const runTasks = async () => {
    setBusy("tasks");
    setProblem("");
    let offset: number | null = resumeTasks ?? 0;
    setResumeTasks(null);
    let tries = 0;
    let n = 0;
    try {
      while (offset !== null) {
        let r;
        try {
          r = await platformApi.mbTasksStep(s, offset);
        } catch (e) {
          if (tries++ < 2) {
            await new Promise((ok) => setTimeout(ok, 3000));
            continue;
          }
          throw e;
        }
        tries = 0;
        if (!r.ok) {
          setResumeTasks(offset);
          setProblem(r.reason);
          return;
        }
        const x: TasksRead = r.tasks;
        n += x.tasks;
        setLine(
          t("Coursework: {done} of {total} classes, {n} tasks", {
            done: x.next ?? x.total,
            total: x.total,
            n,
          }),
        );
        offset = x.next;
      }
    } catch (e) {
      setResumeTasks(offset);
      setProblem(reasonOf(e));
    } finally {
      setBusy(null);
      void qc.invalidateQueries({ queryKey: ["school", "managebac", "units"] });
    }
  };
  // K12-3a: the gradebooks, class × term, from an offset
  const runGrades = async () => {
    setBusy("grades");
    setProblem("");
    let offset: number | null = resumeGrades ?? 0;
    setResumeGrades(null);
    let tries = 0;
    let n = 0;
    try {
      while (offset !== null) {
        let r;
        try {
          r = await platformApi.mbGradesStep(s, offset);
        } catch (e) {
          if (tries++ < 2) {
            await new Promise((ok) => setTimeout(ok, 3000));
            continue;
          }
          throw e;
        }
        tries = 0;
        if (!r.ok) {
          setResumeGrades(offset);
          setProblem(r.reason);
          return;
        }
        const x: GradesRead = r.grades;
        n += x.results;
        setLine(
          t("Grades: {done} of {total} class-terms, {n} results", {
            done: x.next ?? x.total,
            total: x.total,
            n,
          }),
        );
        offset = x.next;
      }
    } catch (e) {
      setResumeGrades(offset);
      setProblem(reasonOf(e));
    } finally {
      setBusy(null);
      void qc.invalidateQueries({ queryKey: ["school", "managebac", "units"] });
    }
  };
  const v = st.data;
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Units and coursework")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Read only: ManageBac stays the source. Each subject (and grade) gets a course holding its units, with their planner put into the programme's OGC template; the classes using a unit follow that course unless their teachers chose another. Coursework is each class's published tasks (no grades). The nightly sync reads both again.",
        )}
      </p>
      {v ? (
        <p className="mb-3 text-sm">
          {t(
            "{units} units in {courses} courses, used by {classes} classes · {tasks} tasks in {withTasks} classes",
            {
              units: v.units,
              courses: v.courses,
              classes: v.classes,
              tasks: v.tasks,
              withTasks: v.classesWithTasks,
            },
          )}
          {v.left ? ` · ${t("{n} planners still to read", { n: v.left })}` : ""}
          {v.results !== undefined ? ` · ${t("{n} grades", { n: v.results })}` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!!busy} onClick={() => void runUnits()}>
          {busy === "units"
            ? t("Reading…")
            : resumeUnits
              ? t("Go on reading units")
              : t("Read units and planners")}
        </Button>
        <Button variant="ghost" disabled={!!busy} onClick={() => void runTasks()}>
          {busy === "tasks"
            ? t("Reading…")
            : resumeTasks !== null
              ? t("Go on reading coursework")
              : t("Read coursework")}
        </Button>
        <Button variant="ghost" disabled={!!busy} onClick={() => void runGrades()}>
          {busy === "grades"
            ? t("Reading…")
            : resumeGrades !== null
              ? t("Go on reading grades")
              : t("Read grades")}
        </Button>
        {line ? <span className="text-sm text-muted">{line}</span> : null}
      </div>
      {problem ? <p className="mt-2 text-sm text-danger">{t(problem)}</p> : null}
    </Card>
  );
}

// ── SP-2a: homeroom attendance from the start of the school year, read only ───────────────────
function HomeroomAttendanceRead() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [resume, setResume] = useState<number | null>(null);
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState("");
  const run = async () => {
    setBusy(true);
    setProblem("");
    let offset: number | null = resume ?? 0;
    setResume(null);
    let tries = 0;
    const sum = { marks: 0, removed: 0, unread: 0 };
    try {
      while (offset !== null) {
        let r;
        try {
          r = await platformApi.mbAttendanceStep(s, offset);
        } catch (e) {
          if (tries++ < 2) {
            await new Promise((ok) => setTimeout(ok, 3000));
            continue;
          }
          throw e;
        }
        tries = 0;
        if (!r.ok) {
          setResume(offset);
          setProblem(r.reason);
          return;
        }
        const x: AttendanceRead = r.attendance;
        sum.marks += x.marks;
        sum.removed += x.removed;
        sum.unread += x.unread;
        setLine(
          t("Homeroom days: {done} of {total} read, {n} marks written", {
            done: x.next ?? x.total,
            total: x.total,
            n: sum.marks,
          }) +
            (sum.removed ? ` · ${t("{n} taken back in ManageBac", { n: sum.removed })}` : "") +
            (sum.unread ? ` · ${t("{n} days not read", { n: sum.unread })}` : ""),
        );
        offset = x.next;
      }
    } catch {
      setResume(offset);
      setProblem(
        "OGC did not finish answering. Press again: the reading goes on where it stopped.",
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["student-profile"] });
    }
  };
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Homeroom attendance")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Read only: each year group's daily homeroom marks from the first day of the school year to today (weekdays, without holidays). Present, late, absent and excused (health issue counted as excused); a mark not taken in ManageBac is not stored. Marks entered in OGC are never overwritten. The nightly sync reads the last two weeks again.",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={() => void run()}>
          {busy
            ? t("Reading…")
            : resume !== null
              ? t("Go on reading attendance")
              : t("Read attendance since the start of the year")}
        </Button>
        {line ? <span className="text-sm text-muted">{line}</span> : null}
      </div>
      {problem ? <p className="mt-2 text-sm text-danger">{t(problem)}</p> : null}
    </Card>
  );
}

// ── SP-4a: behaviour notes, read only ─────────────────────────────────────────────────────────
function BehaviourReadCard() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [resume, setResume] = useState<number | null>(null);
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState("");
  const run = async () => {
    setBusy(true);
    setProblem("");
    let page: number | null = resume ?? 1;
    setResume(null);
    let tries = 0;
    const sum = { notes: 0, skipped: 0 };
    try {
      while (page !== null) {
        let r;
        try {
          r = await platformApi.mbBehaviourStep(s, page);
        } catch (e) {
          if (tries++ < 2) {
            await new Promise((ok) => setTimeout(ok, 3000));
            continue;
          }
          throw e;
        }
        tries = 0;
        if (!r.ok) {
          setResume(page);
          setProblem(r.reason);
          return;
        }
        const x: BehaviourRead = r.behaviour;
        sum.notes += x.notes;
        sum.skipped += x.skipped;
        setLine(
          t("Pages: {done} of {total} read, {n} notes written", {
            done: x.next ? x.next - 1 : x.pages,
            total: x.pages,
            n: sum.notes,
          }) +
            (sum.skipped
              ? ` · ${t("{n} for students OGC does not have", { n: sum.skipped })}`
              : ""),
        );
        page = x.next;
      }
    } catch {
      setResume(page);
      setProblem(
        "OGC did not finish answering. Press again: the reading goes on where it stopped.",
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["student-behaviour"] });
      void qc.invalidateQueries({ queryKey: ["student-profile"] });
    }
  };
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Behaviour notes")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Read only: every behaviour note in ManageBac (type, date, details, next step, who it is shared with), for the Behaviour tab of the student profile. OGC never writes to ManageBac. The nightly sync reads the notes changed since the last read.",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={() => void run()}>
          {busy
            ? t("Reading…")
            : resume !== null
              ? t("Go on reading behaviour notes")
              : t("Read behaviour notes")}
        </Button>
        {line ? <span className="text-sm text-muted">{line}</span> : null}
      </div>
      {problem ? <p className="mt-2 text-sm text-danger">{t(problem)}</p> : null}
    </Card>
  );
}

// ── SP-2b: class (per-period) attendance, read only: the last week again, then the year ──────
function ClassAttendanceReadCard() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [stop, setStop] = useState(false);
  const [line, setLine] = useState("");
  const [problem, setProblem] = useState("");
  const halt = useRef(false);
  const run = async () => {
    setBusy(true);
    setStop(false);
    halt.current = false;
    setProblem("");
    const since = new Date().toISOString();
    const sum = { read: 0, marks: 0, unread: 0 };
    try {
      for (const mode of ["recent", "backfill"] as const) {
        for (let tries = 0; ;) {
          if (halt.current) return;
          let r;
          try {
            r = await platformApi.mbClassAttendanceStep(
              s,
              mode,
              mode === "recent" ? since : undefined,
            );
          } catch (e) {
            if (tries++ < 2) {
              await new Promise((ok) => setTimeout(ok, 3000));
              continue;
            }
            throw e;
          }
          tries = 0;
          if (!r.ok) {
            setProblem(r.reason);
            return;
          }
          const x: ClassAttendanceRead = r.classAttendance;
          sum.read += x.read;
          sum.marks += x.marks;
          sum.unread += x.unread;
          setLine(
            t("{n} class-days read, {m} period marks · {left} class-days left", {
              n: sum.read,
              m: sum.marks,
              left: x.left,
            }) + (sum.unread ? ` · ${t("{n} days not read", { n: sum.unread })}` : ""),
          );
          if (!x.left || !x.read) break;
        }
      }
    } catch {
      setProblem(
        "OGC did not finish answering. Press again: the reading goes on where it stopped.",
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["attendance-intel"] });
    }
  };
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{t("Class attendance (periods)")}</h2>
      <p className="mb-3 text-sm text-muted">
        {t(
          "Read only: each subject class's period marks, on the days it meets in OGC's timetable. The year is long (a call for each class and day): the night sync reads the last week again and goes on with the year for 40 minutes a night, newest days first. You can also read here while the page stays open; stopping loses nothing.",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={() => void run()}>
          {busy ? t("Reading…") : t("Read class attendance")}
        </Button>
        {busy ? (
          <Button
            variant="ghost"
            disabled={stop}
            onClick={() => {
              halt.current = true;
              setStop(true);
            }}
          >
            {t("Stop")}
          </Button>
        ) : null}
        {line ? <span className="text-sm text-muted">{line}</span> : null}
      </div>
      {problem ? <p className="mt-2 text-sm text-danger">{t(problem)}</p> : null}
    </Card>
  );
}
