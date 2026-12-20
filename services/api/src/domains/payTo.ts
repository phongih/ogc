// The organization's bank account for tuition and the VietQR code of an invoice (OGC-ADR-055).
import type { TenantTx } from "../db.js";
import { vietQrPayload } from "./vietqr.js";

export interface PayTo {
  bin: string;
  account: string;
  name: string;
}
/** The organization's account, when it is complete. */
export async function payToOf(tx: TenantTx): Promise<PayTo | null> {
  const a = await tx.selectFrom("org_payment_account").select(["bank_bin", "account_no", "account_name"]).executeTakeFirst();
  return a && a.bank_bin && a.account_no ? { bin: a.bank_bin, account: a.account_no, name: a.account_name } : null;
}
/** A VietQR payload for what is still owed on a tuition invoice. */
export const tuitionQr = (to: PayTo | null, inv: { no: string; balanceVnd: number; status: string }) =>
  to && inv.balanceVnd > 0 && inv.status !== "void" ? vietQrPayload({ bin: to.bin, account: to.account, amount: inv.balanceVnd, purpose: inv.no }) : null;

