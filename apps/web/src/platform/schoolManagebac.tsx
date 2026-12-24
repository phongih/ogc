/*
 * K12-MB-1 (owner 24/12, OGC-ADR-090): the ManageBac tab of the School pages (staff).
 *  - Connection: the org admin saves a READ-ONLY ManageBac token (OGC refuses one that can write);
 *    it is sealed and never shown again.
 *  - Structure: preview, then import, the current and coming years — years and terms, holidays,
 *    subjects — into the OGC programmes they match. Nothing in OGC is deleted or renamed; no person
 *    is read (teachers and classes come next, students and parents after the agreement).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PlanHow, StructurePlan } from "@ogc/contracts";
import { Button, Card, Chip, ErrorState, Spinner, StatTile, type ChipTone } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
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
      <p className="text-xs text-muted">
        {t(
          "Step 1 of 3: the structure only, no person. Next: teachers, classes and timetables; then students and parents, after the data processing agreement.",
        )}
      </p>
    </div>
  );
}

function Connection({ v }: { v: import("@ogc/contracts").ManagebacView }) {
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
              preview.mutate({ path: "/managebac/structure", body: { apply: false } });
            }}
          >
            {preview.isPending ? t("Reading ManageBac…") : t("Preview")}
          </Button>
          <Button
            disabled={!preview.data?.ok || run.isPending}
            onClick={() =>
              run.mutate(
                { path: "/managebac/structure", body: { apply: true } },
                { onSuccess: () => preview.reset() },
              )
            }
          >
            {t("Import")}
          </Button>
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
