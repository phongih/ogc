/*
 * VietQR (NAPAS) payment payload, EMVCo merchant-presented format, built on the server so the
 * bank details and the amount come from one place. The browser only draws the QR code.
 *
 *   00 01 · 01 12 (dynamic: has an amount) · 38 { 00 A000000727 · 01 { 00 BIN · 01 account } ·
 *   02 QRIBFTTA } · 53 704 · 54 amount · 58 VN · 62 { 08 purpose } · 63 CRC16-CCITT
 */
const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), as EMVCo requires. "123456789" → 29B1. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** The purpose text a bank app shows: ASCII letters, digits and spaces, at most 25 characters. */
export function purposeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .replace(/[^A-Za-z0-9 -]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 25);
}

export function vietQrPayload(p: { bin: string; account: string; amount: number; purpose: string }): string {
  if (!/^[0-9]{6}$/.test(p.bin) || !/^[0-9A-Za-z]{1,19}$/.test(p.account)) throw new Error("vietqr: bad bank details");
  if (!Number.isInteger(p.amount) || p.amount < 0 || p.amount > 9_999_999_999) throw new Error("vietqr: bad amount");
  const merchant = tlv("00", "A000000727") + tlv("01", tlv("00", p.bin) + tlv("01", p.account)) + tlv("02", "QRIBFTTA");
  const purpose = purposeText(p.purpose);
  const body =
    tlv("00", "01") +
    tlv("01", p.amount > 0 ? "12" : "11") +
    tlv("38", merchant) +
    tlv("53", "704") +
    (p.amount > 0 ? tlv("54", String(p.amount)) : "") +
    tlv("58", "VN") +
    (purpose ? tlv("62", tlv("08", purpose)) : "") +
    "6304";
  return body + crc16(body);
}
