/*
 * HB-2 (owner 29/12): the học bạ of GDPT THCS / THPT learners (TT 22/2021 as amended by TT
 * 89/2026). The school tab lists a homeroom's học bạ with what is still missing; the homeroom
 * teacher writes the year's comment; the principal's step releases complete ones to families.
 * The card itself is the official document's content, in Vietnamese; it prints on A4. The Excel
 * export carries the same columns, for the MOET học bạ số software (OGC does not sign).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  GdptLevel,
  GdptOutcome,
  GdptSubjectResult,
  HocBa,
  HocBaIssue,
  HocBaRow,
} from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner } from "../ui";
import { useT } from "../i18n";
import { useSignedIn } from "./App";
import { platformApi } from "./client";
import { download, xlsxOf } from "../features/studio/importKit";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
export const LEVEL_VI: Record<GdptLevel, string> = {
  tot: "Tốt",
  kha: "Khá",
  dat: "Đạt",
  chua_dat: "Chưa đạt",
};
export const OUTCOME_VI: Record<GdptOutcome, string> = {
  len_lop: "Được lên lớp",
  kiem_tra_lai: "Kiểm tra, đánh giá lại trong hè",
  ren_luyen_he: "Rèn luyện trong hè",
  o_lai_lop: "Ở lại lớp",
};
const TITLE_VI = { xuat_sac: "Học sinh Xuất sắc", gioi: "Học sinh Giỏi" } as const;
const lv = (x: GdptLevel | null) => (x ? LEVEL_VI[x] : "—");
const res = (r: GdptSubjectResult | null) =>
  !r
    ? "—"
    : r.assess === "score"
      ? r.avg === null
        ? "—"
        : r.avg.toFixed(1)
      : r.pass === null
        ? "—"
        : r.pass
          ? "Đ"
          : "CĐ";

function issueText(i: HocBaIssue, t: ReturnType<typeof useT>) {
  const term = (x: string) =>
    x === "hk1" ? t("semester I") : x === "hk2" ? t("semester II") : t("the year");
  switch (i.code) {
    case "no_semesters":
      return t("The school year needs two semesters.");
    case "marks_missing":
      return t("{s}: marks of {term} missing", { s: i.subject, term: term(i.term) });
    case "not_final":
      return t("{s}: marks not finalised", { s: i.subject });
    case "conduct_missing":
      return t("Conduct rating of {term} missing", { term: term(i.term) });
    case "comment_missing":
      return t("Homeroom teacher's comment missing");
  }
}

/** the học bạ as the official document reads, in Vietnamese; prints on A4 */
export function HocBaCardView({ c, school }: { c: HocBa; school: string }) {
  return (
    <Card className="space-y-4 text-sm print:border-0 print:shadow-none">
      <div lang="vi" className="space-y-4">
        <div className="text-center">
          <p className="text-xs uppercase tracking-wide text-muted">{c.school || school}</p>
          <h1 className="text-xl font-semibold">HỌC BẠ</h1>
          <p className="text-xs text-muted">
            {c.programme} · Năm học {c.year}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
          <dt className="text-muted">Họ và tên</dt>
          <dd className="font-semibold">{c.name}</dd>
          <dt className="text-muted">Ngày sinh</dt>
          <dd>{c.dateOfBirth ? c.dateOfBirth.split("-").reverse().join("/") : "—"}</dd>
          <dt className="text-muted">Mã học sinh</dt>
          <dd>{c.studentCode ?? "—"}</dd>
          <dt className="text-muted">Lớp</dt>
          <dd>
            {c.homeroom ?? "—"}
            {c.grade ? ` (${c.grade})` : ""}
          </dd>
        </dl>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted">
              <th className="py-1 text-left">Môn học, hoạt động giáo dục</th>
              <th className="px-2">Học kỳ I</th>
              <th className="px-2">Học kỳ II</th>
              <th className="px-2">Cả năm</th>
              <th className="px-2 text-left">Nhận xét của giáo viên môn học</th>
            </tr>
          </thead>
          <tbody>
            {c.subjects.map((s) => (
              <tr key={s.subjectId} className="border-b border-border align-top">
                <td className="py-1">
                  {s.name}
                  {s.teacher ? <span className="block text-xs text-muted">{s.teacher}</span> : null}
                </td>
                <td className="px-2 text-center">{res(s.hk1)}</td>
                <td className="px-2 text-center">{res(s.hk2)}</td>
                <td className="px-2 text-center font-semibold">{res(s.year)}</td>
                <td className="px-2 text-xs">{s.comment ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted">
              <th className="py-1 text-left" />
              <th className="px-2">Học kỳ I</th>
              <th className="px-2">Học kỳ II</th>
              <th className="px-2">Cả năm</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border">
              <td className="py-1">Kết quả rèn luyện</td>
              <td className="px-2 text-center">{lv(c.conduct.hk1)}</td>
              <td className="px-2 text-center">{lv(c.conduct.hk2)}</td>
              <td className="px-2 text-center font-semibold">{lv(c.conduct.year)}</td>
            </tr>
            <tr className="border-b border-border">
              <td className="py-1">Kết quả học tập</td>
              <td className="px-2 text-center">{lv(c.learning.hk1)}</td>
              <td className="px-2 text-center">{lv(c.learning.hk2)}</td>
              <td className="px-2 text-center font-semibold">{lv(c.learning.year)}</td>
            </tr>
          </tbody>
        </table>
        <dl className="grid gap-1 sm:grid-cols-[14rem_1fr]">
          <dt className="text-muted">Tổng số buổi nghỉ học</dt>
          <dd>{c.daysAbsent}</dd>
          <dt className="text-muted">Danh hiệu</dt>
          <dd>{c.title ? TITLE_VI[c.title] : "—"}</dd>
          <dt className="text-muted">Kết quả cuối năm</dt>
          <dd>{c.outcome ? OUTCOME_VI[c.outcome] : "—"}</dd>
          <dt className="text-muted">Nhận xét của giáo viên chủ nhiệm</dt>
          <dd className="whitespace-pre-line">{c.comment ?? ""}</dd>
        </dl>
        <div className="flex flex-wrap justify-between gap-10 pt-6 text-center text-xs">
          <div className="min-w-48">
            <p className="font-semibold">Giáo viên chủ nhiệm</p>
            <p className="pt-10">{c.homeroomTeacher ?? ""}</p>
          </div>
          <div className="min-w-48">
            <p className="font-semibold">Hiệu trưởng</p>
          </div>
        </div>
        <p className="text-xs text-muted print:hidden">
          Học bạ số chính thức được ký số trên phần mềm của Sở / Bộ GDĐT; bản này để gia đình theo
          dõi.
        </p>
      </div>
    </Card>
  );
}

/** one sheet, a row per learner: the columns of the học bạ */
export function hocBaSheet(rows: HocBaRow[]): Uint8Array {
  const subjects = [...new Set(rows.flatMap((r) => r.card.subjects.map((s) => s.name)))];
  const head = [
    "Mã học sinh",
    "Họ và tên",
    "Ngày sinh",
    "Lớp",
    ...subjects.flatMap((s) => [`${s} HK I`, `${s} HK II`, `${s} Cả năm`]),
    "Rèn luyện HK I",
    "Rèn luyện HK II",
    "Rèn luyện cả năm",
    "Học tập HK I",
    "Học tập HK II",
    "Học tập cả năm",
    "Số buổi nghỉ",
    "Danh hiệu",
    "Kết quả cuối năm",
    "Nhận xét GVCN",
  ];
  const body = rows.map(({ card: c }) => [
    c.studentCode ?? "",
    c.name,
    c.dateOfBirth ? c.dateOfBirth.split("-").reverse().join("/") : "",
    c.homeroom ?? "",
    ...subjects.flatMap((n) => {
      const s = c.subjects.find((x) => x.name === n);
      return s
        ? [res(s.hk1), res(s.hk2), res(s.year)].map((x) => (x === "—" ? "" : x))
        : ["", "", ""];
    }),
    ...[
      c.conduct.hk1,
      c.conduct.hk2,
      c.conduct.year,
      c.learning.hk1,
      c.learning.hk2,
      c.learning.year,
    ].map((x) => (x ? LEVEL_VI[x] : "")),
    String(c.daysAbsent),
    c.title ? TITLE_VI[c.title] : "",
    c.outcome ? OUTCOME_VI[c.outcome] : "",
    c.comment ?? "",
  ]);
  return xlsxOf([{ name: "Học bạ", rows: [head, ...body] }]);
}

export function HocBaTab() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [year, setYear] = useState("");
  const [homeroom, setHomeroom] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const q = useQuery({
    queryKey: ["school", "hoc-ba", year, homeroom],
    queryFn: () => platformApi.hocBa(s, year, homeroom),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const ready = v.rows.filter((r) => !r.card.issues.length && r.state !== "released");
  const needReason = ready.some((r) => r.state === "changed");
  const row = v.rows.find((r) => r.learnerId === open);
  const yearName = v.years.find((y) => y.id === v.yearId);
  const hrName = v.homerooms.find((h) => h.id === v.homeroomId)?.name ?? "";
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-3xl">
            <h2 className="font-semibold">{t("GDPT học bạ")}</h2>
            <p className="text-sm text-muted">
              {t(
                "THCS and THPT (TT 22/2021, amended by TT 89/2026). OGC assembles each learner's học bạ from the GDPT gradebook, the conduct ratings and homeroom attendance; the homeroom teacher writes the year's comment; the principal (the school's administrator or the academic manager) releases complete ones to the family. The official học bạ số is signed in the MOET software: export to Excel for it.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              className={INPUT}
              aria-label={t("School year")}
              value={v.yearId ?? ""}
              onChange={(e) => {
                setYear(e.target.value);
                setHomeroom("");
                setOpen(null);
              }}
            >
              {v.years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.programme} · {y.label}
                </option>
              ))}
            </select>
            <select
              className={INPUT}
              aria-label={t("Homeroom")}
              value={v.homeroomId ?? ""}
              onChange={(e) => {
                setHomeroom(e.target.value);
                setOpen(null);
              }}
            >
              {v.homerooms.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>
      {!v.years.length ? (
        <p className="text-sm text-muted">{t("No THCS / THPT school year yet.")}</p>
      ) : !v.homeroomId ? (
        <p className="text-sm text-muted">{t("No homeroom to show.")}</p>
      ) : (
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">
              {hrName} · {t("{n} students", { n: v.rows.length })}
            </h3>
            {v.rows.length ? (
              <button
                type="button"
                className="text-sm text-muted underline"
                onClick={() =>
                  download(
                    hocBaSheet(v.rows),
                    `Hoc_ba_${(yearName?.label ?? "").replace(/[^\w-]+/g, "_")}_${hrName.replace(/[^\w-]+/g, "_")}.xlsx`,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                  )
                }
              >
                {t("Export to Excel")}
              </button>
            ) : null}
            {v.canRelease && ready.length ? (
              <span className="ml-auto flex flex-wrap items-center gap-2">
                {needReason ? (
                  <input
                    className={`${INPUT} min-w-56`}
                    maxLength={500}
                    placeholder={t("Why it is released again")}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                ) : null}
                <Button
                  disabled={needReason && reason.trim().length < 3}
                  onClick={async () => {
                    const r = await platformApi.hocBaWrite(s, "release", {
                      yearId: v.yearId,
                      learnerIds: ready.map((x) => x.learnerId),
                      ...(needReason ? { reason: reason.trim() } : {}),
                    });
                    setNote(
                      r.ok
                        ? t("{n} học bạ released to families.", { n: r.released ?? 0 })
                        : t("Could not save: {r}", { r: r.reason }),
                    );
                    if (r.ok) await qc.invalidateQueries({ queryKey: ["school", "hoc-ba"] });
                  }}
                >
                  {t("Approve and release {n} học bạ", { n: ready.length })}
                </Button>
              </span>
            ) : null}
          </div>
          {note ? (
            <p role="status" className="mt-1 text-xs text-success-ink">
              {note}
            </p>
          ) : null}
          <table className="mt-2 w-full text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 text-left">{t("Student")}</th>
                <th className="px-2">{t("Conduct")}</th>
                <th className="px-2">{t("Learning")}</th>
                <th className="px-2 text-left">{t("Year-end")}</th>
                <th className="px-2 text-left">{t("Still missing")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {v.rows.map((r) => (
                <tr key={r.learnerId} className="border-t border-border align-top">
                  <td className="py-1">
                    <button
                      type="button"
                      className="font-medium text-brand-ink hover:underline"
                      onClick={() => setOpen(open === r.learnerId ? null : r.learnerId)}
                    >
                      {r.name}
                    </button>
                  </td>
                  <td className="px-2 text-center">{lv(r.card.conduct.year)}</td>
                  <td className="px-2 text-center">{lv(r.card.learning.year)}</td>
                  <td className="px-2 text-xs">
                    {r.card.title ? `${TITLE_VI[r.card.title]} · ` : ""}
                    {r.card.outcome ? OUTCOME_VI[r.card.outcome] : "—"}
                  </td>
                  <td className="px-2 text-xs text-danger">
                    {r.card.issues
                      .slice(0, 3)
                      .map((i) => issueText(i, t))
                      .join(" · ")}
                    {r.card.issues.length > 3 ? ` · +${r.card.issues.length - 3}` : ""}
                  </td>
                  <td className="px-2 text-xs">
                    {r.state === "released" ? (
                      <span className="text-success-ink">
                        {t("Released")}
                        {r.version && r.version > 1 ? ` · v${r.version}` : ""}
                      </span>
                    ) : r.state === "changed" ? (
                      <span className="text-amber-ink">{t("Changed since release")}</span>
                    ) : (
                      <span className="text-muted">{t("Draft")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {row && v.yearId ? (
        <div className="space-y-3">
          {v.canComment ? (
            <HomeroomComment key={row.learnerId} yearId={v.yearId} row={row} />
          ) : null}
          <div className="flex justify-end print:hidden">
            <Button variant="ghost" type="button" onClick={() => window.print()}>
              {t("Print")}
            </Button>
          </div>
          <HocBaCardView c={row.card} school={s.orgName} />
        </div>
      ) : null}
    </div>
  );
}

function HomeroomComment({ yearId, row }: { yearId: string; row: HocBaRow }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [text, setText] = useState(row.card.comment ?? "");
  const [note, setNote] = useState("");
  return (
    <Card className="print:hidden">
      <label className="block text-sm font-semibold" htmlFor="hb-comment">
        {t("Homeroom teacher's comment for the year")} · {row.name}
      </label>
      <textarea
        id="hb-comment"
        className="mt-1 w-full rounded-ogc border border-border bg-surface p-2 text-sm"
        rows={3}
        maxLength={2000}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-1 flex items-center gap-2">
        <Button
          variant="ghost"
          onClick={async () => {
            const r = await platformApi.hocBaWrite(s, "comment", {
              yearId,
              learnerId: row.learnerId,
              comment: text.trim(),
            });
            setNote(r.ok ? t("Saved.") : t("Could not save: {r}", { r: r.reason }));
            if (r.ok) await qc.invalidateQueries({ queryKey: ["school", "hoc-ba"] });
          }}
        >
          {t("Save")}
        </Button>
        {note ? <span className="text-xs text-muted">{note}</span> : null}
      </div>
    </Card>
  );
}
