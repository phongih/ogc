/*
 * CH-1 / CH-2: pieces shared by the chat page and its records (cards, forms).
 */
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ChatPerson } from "@ogc/contracts";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";

export const INPUT = "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm";
export const initials = (name: string) =>
  name
    .replace(/\(.*?\)/g, "")
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "?";
export const HUES = [
  "bg-brand",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-rose-500",
  "bg-violet-500",
  "bg-sky-500",
];
export const hue = (s: string) =>
  HUES[[...s].reduce((n, ch) => n + ch.charCodeAt(0), 0) % HUES.length]!;

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-0 sm:p-4">
      <button
        type="button"
        aria-label={t("Close")}
        className="absolute inset-0 bg-black/30"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        className={`relative flex max-h-full w-full flex-col overflow-hidden bg-surface shadow-xl sm:max-h-[90vh] sm:rounded-ogc ${wide ? "h-full sm:h-[90vh] sm:max-w-5xl" : "sm:max-w-lg"}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="rounded-full px-2 text-xl leading-none text-muted hover:bg-surface-2"
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

/** pick staff by name (search as you type) */
export function PeoplePicker({
  value,
  onChange,
  max,
  label,
}: {
  value: ChatPerson[];
  onChange: (v: ChatPerson[]) => void;
  max?: number;
  label: string;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const [q, setQ] = useState("");
  const found = useQuery({
    queryKey: ["chat", "people", q],
    queryFn: () => platformApi.chatPeople(s, q),
  });
  const chosen = new Set(value.map((p) => p.pid));
  return (
    <div className="space-y-2">
      <input
        className={INPUT}
        aria-label={t(label)}
        placeholder={t("Type a name…")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {value.length ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((p) => (
            <button
              key={p.pid}
              type="button"
              className="rounded-full bg-brand-weak px-3 py-1 text-xs font-medium"
              onClick={() => onChange(value.filter((x) => x.pid !== p.pid))}
              aria-label={`${t("Remove")} ${p.name}`}
            >
              {p.name} ×
            </button>
          ))}
        </div>
      ) : null}
      <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-ogc border border-border">
        {(found.data ?? [])
          .filter((p) => !chosen.has(p.pid))
          .map((p) => (
            <li key={p.pid}>
              <button
                type="button"
                disabled={!!max && value.length >= max}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2 disabled:opacity-50"
                onClick={() => onChange([...value, p])}
              >
                <span
                  className={`grid h-7 w-7 place-items-center rounded-full text-xs font-semibold text-white ${hue(p.name)}`}
                >
                  {initials(p.name)}
                </span>
                <span className="flex-1">{p.name}</span>
                <span className="text-xs text-muted">
                  {t(p.role === "teacher" ? "Teacher" : "Staff")}
                </span>
              </button>
            </li>
          ))}
        {found.data && found.data.length === 0 ? (
          <li className="px-3 py-2 text-sm text-muted">{t("Nobody found.")}</li>
        ) : null}
      </ul>
    </div>
  );
}
