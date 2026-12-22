/*
 * PB-1 (owner 22/12): the contact a visitor may leave on a public form — a phone (or Zalo) number
 * to call back and, optionally, a parent's name — always with consent to this exact purpose. The
 * server stores it for admissions staff only and removes it after 12 months unless the learner
 * enrolled.
 */
import { useT } from "../../i18n";

export interface ContactValue {
  phone: string;
  name: string;
  consent: boolean;
}
export const EMPTY_CONTACT: ContactValue = { phone: "", name: "", consent: false };
/** Vietnamese mobile, written any common way */
export const phoneOk = (p: string) => /^(\+?84|0)[35789]\d{8}$/.test(p.replace(/[\s.\-()]/g, ""));
export const contactReady = (c: ContactValue) => phoneOk(c.phone) && c.consent;
export const contactBody = (c: ContactValue) =>
  c.phone.trim()
    ? { contactPhone: c.phone.trim(), contactName: c.name.trim() || undefined, consent: c.consent }
    : {};

const input = "mt-1 block w-full rounded-2xl border border-border bg-surface px-4 py-2.5";

export function ContactFields({
  value,
  onChange,
  school,
}: {
  value: ContactValue;
  onChange: (v: ContactValue) => void;
  school: string;
}) {
  const t = useT();
  const bad = value.phone.trim() !== "" && !phoneOk(value.phone);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium">{t("Phone or Zalo number")}</span>
          <input
            inputMode="tel"
            autoComplete="tel"
            placeholder="0912 345 678"
            aria-invalid={bad}
            className={`${input} ${bad ? "border-danger" : ""}`}
            value={value.phone}
            onChange={(e) => onChange({ ...value, phone: e.target.value })}
          />
          {bad ? (
            <span className="mt-1 block text-xs text-danger">
              {t("A Vietnamese mobile number, e.g. 0912 345 678.")}
            </span>
          ) : null}
        </label>
        <label className="block text-sm">
          <span className="font-medium">{t("Parent's name (optional)")}</span>
          <input
            autoComplete="name"
            className={input}
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
          />
        </label>
      </div>
      <label className="flex items-start gap-2.5 rounded-2xl bg-surface-2 p-3 text-xs leading-relaxed">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={value.consent}
          onChange={(e) => onChange({ ...value, consent: e.target.checked })}
        />
        <span>
          {t(
            "I agree that {school} keeps this name and phone number to contact me about the course. Only its admissions staff see them; they are deleted after 12 months unless the learner enrols.",
            { school },
          )}
        </span>
      </label>
    </div>
  );
}
