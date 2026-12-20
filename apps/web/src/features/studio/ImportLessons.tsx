// Pick a lesson file (Word, Excel, CSV, PowerPoint) and read it in the browser into lessons
// (owner 20/12). Shared by the course wizard and the course editor.
import { useRef, useState } from "react";
import { useT } from "../../i18n";
import { IMPORT_ACCEPT, ImportError, docxTemplate, download, importFile, xlsxTemplate, type ImportResult } from "./importKit";

const REASON: Record<string, string> = {
  too_big: "The file is larger than 15 MB.",
  old_format: "Old Office format: open it and save as .docx, .xlsx or .pptx first.",
  unsupported: "Use a Word (.docx), Excel (.xlsx), CSV or PowerPoint (.pptx) file.",
  not_zip: "This file could not be opened. Is it damaged?",
  not_docx: "This Word file could not be read.",
  not_xlsx: "This Excel file could not be read.",
  not_pptx: "This PowerPoint file has no slides.",
};

export function importSummary(t: ReturnType<typeof useT>, r: ImportResult): string {
  const blocks = r.lessons.reduce((n, l) => n + l.blocks.length, 0);
  const words = r.lessons.reduce((n, l) => n + l.blocks.reduce((m, b) => m + (b.kind === "vocab" ? b.cards.length : 0), 0), 0);
  const qs = r.lessons.reduce((n, l) => n + l.blocks.reduce((m, b) => m + (b.kind === "practice" ? b.questions.length : 0), 0), 0);
  return [
    t("{l} lessons, {b} blocks ({w} words, {q} questions).", { l: r.lessons.length, b: blocks, w: words, q: qs }),
    r.images ? t("{n} pictures were not imported — add them in the editor.", { n: r.images }) : "",
    r.skipped ? t("{n} lines or rows could not be read and were skipped.", { n: r.skipped }) : "",
    r.truncated ? t("The file was longer than a course allows (20 lessons, 40 blocks each); the rest was left out.") : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function ImportLessons({ onResult, label = "Choose a file" }: { onResult: (r: ImportResult, fileName: string) => void; label?: string }) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError(null);
    try {
      const r = await importFile(f);
      if (!r.lessons.some((l) => l.blocks.length)) setError(t("Nothing could be read from this file. Check it follows the template."));
      else onResult(r, f.name);
    } catch (e) {
      setError(t(e instanceof ImportError ? REASON[e.message] ?? REASON.not_zip! : REASON.not_zip!));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  };
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <input ref={ref} type="file" accept={IMPORT_ACCEPT} className="sr-only" aria-label={t(label)} onChange={(e) => void pick(e.target.files?.[0])} />
        <button type="button" disabled={busy} onClick={() => ref.current?.click()} className="rounded-full border border-brand px-4 py-1.5 font-semibold text-brand hover:bg-brand-weak disabled:opacity-50">
          {busy ? t("Reading the file…") : t(label)}
        </button>
        <span className="text-xs text-muted">{t("Word, Excel, CSV or PowerPoint · read on this device")}</span>
      </div>
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">{t("How to prepare the file · templates")}</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>{t("Word: Heading 1 (or a line “Bài 1…”) starts a lesson; Heading 2 is a heading. Vocabulary: “word - meaning - example” lines. A question: the question, then its answers, the right one starting with *. Leave an empty line between groups. A table is read as vocabulary.")}</li>
          <li>{t("Excel / CSV: columns Bài | Từ | Nghĩa | Ví dụ for vocabulary; Bài | Câu hỏi | A | B | C | D | Đáp án for questions.")}</li>
          <li>{t("PowerPoint: each slide becomes a reading page; a slide titled “Bài 1…” starts a lesson.")}</li>
          <li>{t("Pictures are not imported yet.")}</li>
        </ul>
        <div className="mt-2 flex flex-wrap gap-3">
          <button type="button" className="text-brand underline" onClick={() => download(docxTemplate(), "mau-bai-day.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")}>
            {t("Word template")}
          </button>
          <button type="button" className="text-brand underline" onClick={() => download(xlsxTemplate(), "mau-tu-vung-cau-hoi.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}>
            {t("Excel template")}
          </button>
        </div>
      </details>
      {error ? (
        <p role="alert" className="rounded-ogc bg-danger-weak px-3 py-2 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
