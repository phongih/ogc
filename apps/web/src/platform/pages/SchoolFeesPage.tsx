/*
 * K12-4d (owner 29/12): a K-12 school's fees for the year — fee items per grade and instalment
 * ("đợt"), approved by an org admin who did not propose them; optional extras by sign-up;
 * discounts; then one invoice per learner per instalment, on OGC's existing invoices (payment,
 * VietQR, SePay and the families' Tuition page as they are).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SCHOOL_FEE_CATEGORIES,
  type SchoolFeeCategory,
  type SchoolFeeDiscount,
  type SchoolFeeGenerate,
  type SchoolFeeItem,
  type SchoolFeesView,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const vnd = (n: number) => `${n.toLocaleString("vi-VN")} ₫`;
const CATEGORY: Record<SchoolFeeCategory, string> = {
  tuition: "Tuition",
  enrolment: "Enrolment fee",
  facilities: "Facilities",
  bus: "School bus",
  meal: "Meals",
  uniform: "Uniform",
  activity: "Activities",
  exam: "Exams",
  boarding: "Boarding",
  other: "Other",
};
const REASON: Record<SchoolFeeDiscount["reason"], string> = {
  sibling: "Siblings",
  scholarship: "Scholarship",
  staff: "Staff child",
  early_payment: "Early payment",
  other: "Other",
};
const STATUS: Record<SchoolFeeItem["status"], string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  retired: "Retired",
};

function useFeesWrite() {
  const s = useSignedIn();
  const qc = useQueryClient();
  const { t } = useI18n();
  const [msg, setMsg] = useState<string | null>(null);
  const write = async (path: string, body: object) => {
    const r = await platformApi.schoolFeesWrite(s, path, body);
    setMsg(r.ok ? null : t("Could not save: {r}", { r: r.reason }));
    if (r.ok) await qc.invalidateQueries({ queryKey: ["school-fees"] });
    return r;
  };
  return { write, msg };
}

export function SchoolFeesPage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const [year, setYear] = useState("");
  const q = useQuery({
    queryKey: ["school-fees", year],
    queryFn: () => platformApi.schoolFees(s, year),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  return (
    <section className="space-y-5">
      <PageHeader
        title="School fees"
        subtitle="The year's fee items per grade and instalment, extras by sign-up, discounts; then the invoices. Payment, VietQR and SePay are as in Billing."
      />
      {!v.yearId ? (
        <EmptyState title="No school year yet." />
      ) : (
        <>
          <Card>
            <select
              className={INPUT}
              aria-label={t("School year")}
              value={v.yearId}
              onChange={(e) => setYear(e.target.value)}
            >
              {v.years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.programme} · {y.label}
                </option>
              ))}
            </select>
          </Card>
          <Items v={v} />
          <Discounts v={v} />
          <Generate v={v} />
        </>
      )}
    </section>
  );
}

function Items({ v }: { v: SchoolFeesView }) {
  const { t } = useI18n();
  const { write, msg } = useFeesWrite();
  const [adding, setAdding] = useState(false);
  const [signups, setSignups] = useState<string | null>(null);
  const [f, setF] = useState({
    category: "tuition" as SchoolFeeCategory,
    name: "",
    amount: "",
    period: "",
    dueDate: "",
    optional: false,
    grades: [] as string[],
  });
  const grade = (id: string) => v.grades.find((g) => g.id === id)?.label ?? "?";
  const periods = [...new Set(v.items.map((i) => i.period))];
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t("Fee items")}</h2>
        {v.canPropose ? (
          <button
            type="button"
            className="text-sm font-semibold text-brand hover:underline"
            onClick={() => setAdding(!adding)}
          >
            {t("+ Fee item")}
          </button>
        ) : null}
      </div>
      {adding ? (
        <div className="mt-2 space-y-2 rounded-ogc border border-border p-2 text-sm">
          <div className="flex flex-wrap gap-2">
            <select
              className={INPUT}
              aria-label={t("Category")}
              value={f.category}
              onChange={(e) => setF({ ...f, category: e.target.value as SchoolFeeCategory })}
            >
              {SCHOOL_FEE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(CATEGORY[c])}
                </option>
              ))}
            </select>
            <input
              className={`${INPUT} min-w-56`}
              maxLength={160}
              aria-label={t("Fee name")}
              placeholder={t("Fee name")}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
            <input
              className={`${INPUT} w-36`}
              type="number"
              min={1000}
              aria-label={t("Amount (VND)")}
              placeholder={t("Amount (VND)")}
              value={f.amount}
              onChange={(e) => setF({ ...f, amount: e.target.value })}
            />
            <input
              className={INPUT}
              maxLength={40}
              list="fee-periods"
              aria-label={t("Instalment")}
              placeholder={t("Instalment, e.g. Semester 1")}
              value={f.period}
              onChange={(e) => setF({ ...f, period: e.target.value })}
            />
            <datalist id="fee-periods">
              {periods.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
            <input
              className={INPUT}
              type="date"
              aria-label={t("Due date")}
              value={f.dueDate}
              onChange={(e) => setF({ ...f, dueDate: e.target.value })}
            />
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={f.optional}
                onChange={(e) => setF({ ...f, optional: e.target.checked })}
              />
              {t("Extra: only for learners signed up")}
            </label>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("Grades")}>
            <span className="text-xs text-muted">{t("Grades (none ticked: every grade)")}</span>
            {v.grades.map((g) => (
              <label key={g.id} className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={f.grades.includes(g.id)}
                  onChange={(e) =>
                    setF({
                      ...f,
                      grades: e.target.checked
                        ? [...f.grades, g.id]
                        : f.grades.filter((x) => x !== g.id),
                    })
                  }
                />
                {g.label}
              </label>
            ))}
          </div>
          <Button
            disabled={!f.name.trim() || !f.amount || !f.period.trim() || !f.dueDate}
            onClick={async () => {
              const r = await write("/items", {
                yearId: v.yearId,
                gradeIds: f.grades,
                category: f.category,
                name: f.name.trim(),
                amountVnd: Number(f.amount),
                period: f.period.trim(),
                dueDate: f.dueDate,
                optional: f.optional,
              });
              if (r.ok) {
                setAdding(false);
                setF({ ...f, name: "", amount: "" });
              }
            }}
          >
            {t("Propose the fee item")}
          </Button>
        </div>
      ) : null}
      {!v.items.length ? (
        <p className="mt-2 text-sm text-muted">{t("No fee item yet.")}</p>
      ) : (
        periods.map((p) => (
          <div key={p} className="mt-3">
            <h3 className="text-sm font-semibold">{p}</h3>
            <table className="mt-1 w-full text-sm">
              <tbody>
                {v.items
                  .filter((i) => i.period === p)
                  .map((i) => (
                    <tr key={i.id} className="border-t border-border">
                      <td className="py-1 pr-3">
                        <span className="font-medium">{i.name}</span>
                        <span className="block text-xs text-muted">
                          {t(CATEGORY[i.category])} ·{" "}
                          {i.gradeIds.length ? i.gradeIds.map(grade).join(", ") : t("Every grade")}{" "}
                          · {t("due {d}", { d: i.dueDate })}
                          {i.optional ? ` · ${t("extra, {n} signed up", { n: i.signedUp })}` : ""}
                          {i.invoiced ? ` · ${t("{n} invoiced", { n: i.invoiced })}` : ""}
                        </span>
                      </td>
                      <td className="py-1 pr-3 text-right font-semibold">{vnd(i.amountVnd)}</td>
                      <td className="py-1 pr-3 text-xs text-muted">
                        {t(STATUS[i.status])} · {i.proposedBy}
                      </td>
                      <td className="py-1 text-right text-xs">
                        {v.canApprove && i.status === "pending" && !i.mine ? (
                          <>
                            <button
                              type="button"
                              className="mr-2 font-semibold text-brand hover:underline"
                              onClick={() => void write(`/items/${i.id}/approve`, {})}
                            >
                              {t("Approve")}
                            </button>
                            <button
                              type="button"
                              className="text-muted underline"
                              onClick={() => void write(`/items/${i.id}/reject`, {})}
                            >
                              {t("Reject")}
                            </button>
                          </>
                        ) : null}
                        {v.canApprove && i.status === "approved" ? (
                          <button
                            type="button"
                            className="text-muted underline"
                            onClick={() => void write(`/items/${i.id}/retire`, {})}
                          >
                            {t("Retire")}
                          </button>
                        ) : null}
                        {i.optional &&
                        v.canPropose &&
                        i.status !== "retired" &&
                        i.status !== "rejected" ? (
                          <button
                            type="button"
                            className="ml-2 text-brand hover:underline"
                            onClick={() => setSignups(signups === i.id ? null : i.id)}
                          >
                            {t("Sign-ups")}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {signups && v.items.find((i) => i.id === signups)?.period === p ? (
              <Signups itemId={signups} />
            ) : null}
          </div>
        ))
      )}
      {msg ? (
        <p role="status" className="mt-2 text-xs text-danger">
          {msg}
        </p>
      ) : null}
    </Card>
  );
}

function Signups({ itemId }: { itemId: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const { write } = useFeesWrite();
  const q = useQuery({
    queryKey: ["school-fees", "optins", itemId],
    queryFn: () => platformApi.schoolFeeOptins(s, itemId),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return null;
  return (
    <div className="mt-2 rounded-ogc border border-border p-2">
      <p className="text-xs text-muted">
        {t("Learners signed up for {n}", { n: q.data.item.name })}
      </p>
      <ul className="mt-1 grid max-h-64 grid-cols-2 gap-1 overflow-auto text-sm sm:grid-cols-3">
        {q.data.learners.map((l) => (
          <li key={l.id}>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.signedUp}
                onChange={(e) =>
                  void write("/optins", { itemId, learnerIds: [l.id], on: e.target.checked })
                }
              />
              {l.name}
              {l.grade ? <span className="text-xs text-muted">· {l.grade}</span> : null}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Discounts({ v }: { v: SchoolFeesView }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const { write, msg } = useFeesWrite();
  const [find, setFind] = useState("");
  const [learner, setLearner] = useState<{ id: string; name: string } | null>(null);
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const [appliesTo, setAppliesTo] = useState<"tuition" | "all">("tuition");
  const [reason, setReason] = useState<SchoolFeeDiscount["reason"]>("sibling");
  const found = useQuery({
    queryKey: ["school-fees", "learners", v.yearId, find],
    queryFn: () => platformApi.schoolFeeLearners(s, v.yearId!, find),
    enabled: v.canPropose && find.trim().length >= 2,
  });
  return (
    <Card>
      <h2 className="font-semibold">{t("Discounts")}</h2>
      {v.discounts.length ? (
        <ul className="mt-1 text-sm">
          {v.discounts.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center gap-2 border-t border-border py-1 first:border-t-0"
            >
              <span className="font-medium">{d.learnerName}</span>
              <span className="text-xs text-muted">
                {d.kind === "percent" ? `${d.value}%` : vnd(d.value)} ·{" "}
                {t(d.appliesTo === "tuition" ? "on tuition" : "on every fee")} ·{" "}
                {t(REASON[d.reason])} · {t(STATUS[d.status])} · {d.proposedBy}
              </span>
              {v.canApprove && d.status === "pending" && !d.mine ? (
                <span className="ml-auto text-xs">
                  <button
                    type="button"
                    className="mr-2 font-semibold text-brand hover:underline"
                    onClick={() => void write(`/discounts/${d.id}/approve`, {})}
                  >
                    {t("Approve")}
                  </button>
                  <button
                    type="button"
                    className="text-muted underline"
                    onClick={() => void write(`/discounts/${d.id}/reject`, {})}
                  >
                    {t("Reject")}
                  </button>
                </span>
              ) : v.canApprove && d.status === "approved" ? (
                <button
                  type="button"
                  className="ml-auto text-xs text-muted underline"
                  onClick={() => void write(`/discounts/${d.id}/retire`, {})}
                >
                  {t("Retire")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted">{t("No discount yet.")}</p>
      )}
      {v.canPropose ? (
        <div className="mt-2 space-y-2 text-sm">
          {learner ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{learner.name}</span>
              <button
                type="button"
                className="text-xs text-muted underline"
                onClick={() => setLearner(null)}
              >
                {t("Choose another learner")}
              </button>
              <select
                className={INPUT}
                aria-label={t("Discount kind")}
                value={kind}
                onChange={(e) => setKind(e.target.value as "percent" | "amount")}
              >
                <option value="percent">%</option>
                <option value="amount">{t("VND over the year")}</option>
              </select>
              <input
                className={`${INPUT} w-32`}
                type="number"
                min={1}
                aria-label={t("Discount")}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              <select
                className={INPUT}
                aria-label={t("Applies to")}
                value={appliesTo}
                onChange={(e) => setAppliesTo(e.target.value as "tuition" | "all")}
              >
                <option value="tuition">{t("on tuition")}</option>
                <option value="all">{t("on every fee")}</option>
              </select>
              <select
                className={INPUT}
                aria-label={t("Reason")}
                value={reason}
                onChange={(e) => setReason(e.target.value as SchoolFeeDiscount["reason"])}
              >
                {(Object.keys(REASON) as SchoolFeeDiscount["reason"][]).map((r) => (
                  <option key={r} value={r}>
                    {t(REASON[r])}
                  </option>
                ))}
              </select>
              <Button
                disabled={!value}
                onClick={async () => {
                  const r = await write("/discounts", {
                    yearId: v.yearId,
                    learnerId: learner.id,
                    kind,
                    value: Number(value),
                    appliesTo,
                    reason,
                  });
                  if (r.ok) {
                    setLearner(null);
                    setValue("");
                  }
                }}
              >
                {t("Propose the discount")}
              </Button>
            </div>
          ) : (
            <>
              <input
                className={`${INPUT} min-w-64`}
                placeholder={t("Find a learner for a discount…")}
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
              {found.data?.length ? (
                <ul className="flex flex-wrap gap-2">
                  {found.data.map((l) => (
                    <li key={l.id}>
                      <button
                        type="button"
                        className="rounded-full border border-border px-3 py-1 text-sm hover:bg-surface-2"
                        onClick={() => setLearner(l)}
                      >
                        {l.name}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {msg ? (
        <p role="status" className="mt-2 text-xs text-danger">
          {msg}
        </p>
      ) : null}
    </Card>
  );
}

function Generate({ v }: { v: SchoolFeesView }) {
  const { t } = useI18n();
  const { write, msg } = useFeesWrite();
  const [period, setPeriod] = useState("");
  const [preview, setPreview] = useState<SchoolFeeGenerate | null>(null);
  const [done, setDone] = useState<string[] | null>(null);
  if (!v.canPropose) return null;
  const HELD: Record<SchoolFeeGenerate["held"][number]["reason"], string> = {
    already_invoiced: "already invoiced",
    nothing_to_bill: "nothing to bill",
    fully_discounted: "fully discounted",
  };
  return (
    <Card>
      <h2 className="font-semibold">{t("Invoices for an instalment")}</h2>
      {!v.periods.length ? (
        <p className="mt-1 text-sm text-muted">{t("No approved fee item yet.")}</p>
      ) : (
        <div className="mt-2 space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <select
              className={INPUT}
              aria-label={t("Instalment")}
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value);
                setPreview(null);
                setDone(null);
              }}
            >
              <option value="">{t("Choose an instalment")}</option>
              {v.periods.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              disabled={!period}
              onClick={async () => {
                const r = await write("/generate", { yearId: v.yearId, period, dryRun: true });
                if (r.ok) setPreview(r as unknown as SchoolFeeGenerate);
              }}
            >
              {t("Preview")}
            </Button>
          </div>
          {preview ? (
            <>
              <p className="text-xs text-muted">
                {t("{n} invoices, {total} in all", {
                  n: preview.invoices.length,
                  total: vnd(preview.invoices.reduce((s, x) => s + x.totalVnd, 0)),
                })}
                {preview.held.length ? ` · ${t("{n} held back", { n: preview.held.length })}` : ""}
              </p>
              <table className="w-full text-sm">
                <tbody>
                  {preview.invoices.slice(0, 200).map((x) => (
                    <tr key={x.learnerId} className="border-t border-border">
                      <td className="py-1 pr-3">
                        {x.name}{" "}
                        {x.grade ? <span className="text-xs text-muted">· {x.grade}</span> : null}
                      </td>
                      <td className="py-1 pr-3 text-xs text-muted">
                        {x.lines
                          .map(
                            (l) => `${l.name}${l.discountVnd ? ` (−${vnd(l.discountVnd)})` : ""}`,
                          )
                          .join(" · ")}
                      </td>
                      <td className="py-1 text-right font-semibold">{vnd(x.totalVnd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.held.length ? (
                <p className="text-xs text-muted">
                  {preview.held.map((h) => `${h.name}: ${t(HELD[h.reason])}`).join(" · ")}
                </p>
              ) : null}
              {preview.invoices.length ? (
                <Button
                  onClick={async () => {
                    const r = await write("/generate", { yearId: v.yearId, period, dryRun: false });
                    if (r.ok) {
                      setDone((r as unknown as SchoolFeeGenerate).created);
                      setPreview(null);
                    }
                  }}
                >
                  {t("Issue {n} invoices", { n: preview.invoices.length })}
                </Button>
              ) : null}
            </>
          ) : null}
          {done ? (
            <p role="status" className="text-sm text-success-ink">
              {t("{n} invoices issued; families see them on their Tuition page.", {
                n: done.length,
              })}
            </p>
          ) : null}
        </div>
      )}
      {msg ? (
        <p role="status" className="mt-2 text-xs text-danger">
          {msg}
        </p>
      ) : null}
    </Card>
  );
}
