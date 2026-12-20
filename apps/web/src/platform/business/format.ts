// OGC business management (OGC-ADR-053): money, dates and the banks a VietQR code can point to.

export const vnd = (n: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(n);

/** "2026-12" → "12/2026" (vi) or "Dec 2026" (en). */
export const monthLabel = (period: string, locale: string) => {
  const [y, m] = period.split("-").map(Number) as [number, number];
  if (locale.startsWith("vi")) return `${String(m).padStart(2, "0")}/${y}`;
  return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
};
/** For a chart axis: "12/26" (vi) or "Dec 26" (en). */
export const monthShort = (period: string, locale: string) => {
  const [y, m] = period.split("-").map(Number) as [number, number];
  if (locale.startsWith("vi")) return `${String(m).padStart(2, "0")}/${String(y).slice(2)}`;
  return new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
};

/** "2026-12-27" → a short local date. */
export const dayLabel = (day: string | null, locale: string) =>
  day ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)) : "—";

export const nextPeriod = (period: string) => {
  const [y, m] = period.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
};

/** NAPAS bank identification numbers (BIN) of common Vietnamese banks, for VietQR. */
export const BANKS: { bin: string; name: string }[] = [
  { bin: "970436", name: "Vietcombank" },
  { bin: "970415", name: "VietinBank" },
  { bin: "970418", name: "BIDV" },
  { bin: "970405", name: "Agribank" },
  { bin: "970407", name: "Techcombank" },
  { bin: "970422", name: "MB Bank" },
  { bin: "970416", name: "ACB" },
  { bin: "970432", name: "VPBank" },
  { bin: "970423", name: "TPBank" },
  { bin: "970403", name: "Sacombank" },
  { bin: "970441", name: "VIB" },
  { bin: "970443", name: "SHB" },
  { bin: "970437", name: "HDBank" },
  { bin: "970448", name: "OCB" },
  { bin: "970426", name: "MSB" },
  { bin: "970440", name: "SeABank" },
  { bin: "970431", name: "Eximbank" },
  { bin: "970449", name: "LPBank" },
  { bin: "970428", name: "Nam A Bank" },
  { bin: "970409", name: "Bac A Bank" },
];
export const bankName = (bin: string) => BANKS.find((b) => b.bin === bin)?.name ?? bin;
