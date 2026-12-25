/*
 * R-2 (owner 22/12): "Import a roster" on the Classes page. Pick a file (Excel/CSV) or paste from
 * Google Sheets → a preview that says what each row would do → confirm → the changes are queued
 * in order. Afterwards: what is still to do by hand (parent consent, guardian verification).
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui";
import { useT } from "../i18n";
import { download, ImportError } from "../features/studio/importKit";
import { platformApi, type MembersView } from "./client";
import { useSession } from "./App";
import { learnerCapFor } from "@ogc/contracts";
import { useOwnLearnerCap, usePackages } from "./packages";
import {
  planRoster,
  rosterTemplate,
  rowsOfFile,
  rowsOfPaste,
  runPlan,
  type Plan,
  type RowIssue,
  type RowNote,
  type RunStep,
} from "./rosterKit";
import { Card as ToneCard } from "./pages/DashboardPage";

const ISSUE: Record<RowIssue, string> = {
  no_name: "No learner name",
  no_class: "No class",
  bad_email: "The learner's e-mail is not valid",
  bad_parent_email: "The parent's e-mail is not valid",
  email_in_use: "This e-mail is already used by another member",
  duplicate: "Repeated row",
  already_in_class: "Already in this class",
  learner_cap: "Over the learner limit of your package",
};
const NOTE: Record<RowNote, string> = {
  new_learner: "New learner",
  existing_learner: "Existing learner",
  new_class: "New class",
  parent_no_email: "Parent skipped: no e-mail",
  parent_exists: "Parent already a member: link by hand",
  new_parent: "New parent (invited)",
  teacher_unknown: "Teacher not found: none set",
};
const IMPORT_ERR: Record<string, string> = {
  too_big: "The file is too big (2 MB at most).",
  old_format: "Old .xls files are not supported: save as .xlsx or CSV.",
  unsupported: "Use an .xlsx or .csv file, or paste from Google Sheets.",
};

export function RosterImport({ v, onClose }: { v: MembersView; onClose: () => void }) {
  const t = useT();
  const { session } = useSession();
  const packages = usePackages(session);
  const cap = learnerCapFor(packages, useOwnLearnerCap(session));
  const qc = useQueryClient();
  const [paste, setPaste] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [center, setCenter] = useState(v.centers[0]?.id ?? "");
  const [steps, setSteps] = useState<RunStep[] | null>(null);
  const [running, setRunning] = useState(false);
  const read = async (
    get: () => Promise<ReturnType<typeof rowsOfPaste>> | ReturnType<typeof rowsOfPaste>,
  ) => {
    setError(null);
    try {
      const rows = await get();
      if (!rows.length) return setError(t("No rows found."));
      setPlan(planRoster(rows, v, cap));
    } catch (e) {
      setError(
        t(
          e instanceof ImportError
            ? (IMPORT_ERR[e.message] ?? "Could not read this file.")
            : "Could not read this file.",
        ),
      );
    }
  };
  const run = async () => {
    if (!plan || !session) return;
    setRunning(true);
    const done: RunStep[] = [];
    setSteps([]);
    await runPlan(
      plan,
      center,
      (kind, payload) => platformApi.directoryChange(session, kind, payload),
      (s) => {
        done.push(s);
        setSteps([...done]);
      },
    );
    setRunning(false);
    void qc.invalidateQueries({ queryKey: ["members"] });
  };
  const ok = plan?.rows.filter((r) => !r.skip) ?? [];
  const skipped = plan?.rows.filter((r) => r.skip) ?? [];
  const needsCenter = !!plan?.newClasses.length && v.centers.length > 1;

  return (
    <ToneCard
      title="Import a roster"
      sub={t("Excel, CSV or a paste from Google Sheets. The file stays on this device.")}
      glyph="users"
      tone={1}
      action={
        <button type="button" className="text-sm text-muted hover:underline" onClick={onClose}>
          {t("Close")}
        </button>
      }
    >
      {steps ? (
        <div className="space-y-4 text-sm">
          <p className="font-medium">
            {running
              ? t("Queueing… {n} done", { n: steps.length })
              : t("{ok} changes queued, {bad} refused.", {
                  ok: steps.filter((s) => s.ok).length,
                  bad: steps.filter((s) => !s.ok).length,
                })}
          </p>
          <ul className="max-h-56 space-y-1 overflow-y-auto rounded-xl bg-surface-2 p-3 text-xs">
            {steps.map((s, i) => (
              <li key={i} className={s.ok ? "" : "text-danger"}>
                {s.ok ? "✓" : "✕"}{" "}
                {t(
                  s.what === "class"
                    ? "Class"
                    : s.what === "learner"
                      ? "Learner"
                      : s.what === "enrol"
                        ? "Into class"
                        : "Parent",
                )}
                : {s.label}
                {s.error ? ` — ${s.error}` : ""}
              </li>
            ))}
          </ul>
          {!running ? (
            <div className="space-y-2 rounded-2xl border border-dashed border-border p-4">
              <p className="font-semibold">{t("Still to do by hand")}</p>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                <li>
                  {t(
                    "The server applies these changes within about a minute — see Recent changes below.",
                  )}
                </li>
                <li>
                  {t("Record each parent's consent: a learner signs in only after it.")}{" "}
                  <Link to="/members" className="text-brand underline">
                    {t("Members")}
                  </Link>
                </li>
                {plan?.newParents ? (
                  <li>
                    {t(
                      "Verify each parent link — done by a staff member who is not that parent (D-14).",
                    )}
                  </li>
                ) : null}
              </ul>
              <Button onClick={onClose}>{t("Done")}</Button>
            </div>
          ) : null}
        </div>
      ) : !plan ? (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-brand px-4 py-2 font-medium text-brand-fg hover:opacity-90">
              {t("Choose a file")}
              <input
                type="file"
                accept=".xlsx,.csv"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void read(() => rowsOfFile(f));
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className="text-brand underline"
              onClick={() =>
                download(
                  rosterTemplate(),
                  "danh-sach-lop.xlsx",
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
              }
            >
              {t("Download the template")}
            </button>
          </div>
          <label className="block">
            <span className="text-muted">{t("…or paste rows from Google Sheets or Excel")}</span>
            <textarea
              rows={5}
              className="mt-1 block w-full rounded-ogc border border-border bg-surface p-2 font-mono text-xs"
              placeholder={
                "Học viên\tLớp\tEmail học viên\tPhụ huynh\tEmail phụ huynh\nNguyễn Minh An\tStarters A1\t\tNguyễn Thu Hà\tthuha@example.com"
              }
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={!paste.trim()} onClick={() => void read(() => rowsOfPaste(paste))}>
              {t("Preview")}
            </Button>
            {error ? (
              <span role="alert" className="text-danger">
                {error}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted">
            {t(
              "Columns: Học viên, Lớp (required) · Email học viên, Phụ huynh, Email phụ huynh, Giáo viên (optional). At most {n} learners for your package.",
              { n: cap },
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-success-weak px-3 py-1 text-xs font-medium text-success-ink">
              {t("{n} rows to import", { n: ok.length })}
            </span>
            {skipped.length ? (
              <span className="rounded-full bg-danger-weak px-3 py-1 text-xs font-medium text-danger">
                {t("{n} rows skipped", { n: skipped.length })}
              </span>
            ) : null}
            <span className="rounded-full bg-surface-2 px-3 py-1 text-xs">
              {t("{n} new learners", { n: plan.newLearners })}
            </span>
            <span className="rounded-full bg-surface-2 px-3 py-1 text-xs">
              {t("{n} new classes", { n: plan.newClasses.length })}
            </span>
            <span className="rounded-full bg-surface-2 px-3 py-1 text-xs">
              {t("{n} parents invited", { n: plan.newParents })}
            </span>
          </div>
          <div className="max-h-80 overflow-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface-2 text-muted">
                <tr>
                  <th className="px-2 py-1.5">#</th>
                  <th className="px-2 py-1.5">{t("Learner")}</th>
                  <th className="px-2 py-1.5">{t("Class")}</th>
                  <th className="px-2 py-1.5">{t("Parent")}</th>
                  <th className="px-2 py-1.5">{t("What happens")}</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr
                    key={r.line}
                    className={`border-t border-border ${r.skip ? "bg-danger-weak/0 text-muted" : ""}`}
                  >
                    <td className="px-2 py-1.5">{r.line}</td>
                    <td className="px-2 py-1.5 font-medium">{r.learner || "—"}</td>
                    <td className="px-2 py-1.5">{r.cls || "—"}</td>
                    <td className="px-2 py-1.5">{r.guardian || r.guardianEmail || ""}</td>
                    <td className="px-2 py-1.5">
                      {r.skip ? (
                        <span className="text-danger">✕ {t(ISSUE[r.skip])}</span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {r.notes.map((n) => (
                            <span
                              key={n}
                              className={`rounded-full px-2 py-0.5 ${n.startsWith("parent_") || n === "teacher_unknown" ? "bg-amber-weak text-amber-ink" : "bg-surface-2"}`}
                            >
                              {t(NOTE[n])}
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {needsCenter ? (
            <label className="flex items-center gap-2">
              <span className="text-muted">{t("New classes open at")}</span>
              <select
                className="rounded-full border border-border bg-surface px-3 py-1.5"
                value={center}
                onChange={(e) => setCenter(e.target.value)}
              >
                {v.centers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={!ok.length} onClick={() => void run()}>
              {t("Import {n} rows", { n: ok.length })}
            </Button>
            <button
              type="button"
              className="text-muted hover:underline"
              onClick={() => setPlan(null)}
            >
              {t("Back")}
            </button>
          </div>
        </div>
      )}
    </ToneCard>
  );
}
