// Sign-in with Zalo (OGC-ADR-059): the browser's half of OAuth v4 with PKCE. The verifier and a
// state stay in this tab (sessionStorage) while Zalo asks the person; Zalo comes back to
// /login/zalo with a code, which goes with the verifier to OGC → IIOS (which holds the secret).
const KEY = "ogc.zaloAuth";
const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const zaloRedirectUri = () => `${window.location.origin}/login/zalo`;

export async function startZalo(appId: string, invite?: string): Promise<void> {
  // 43 letters and digits: the plainest verifier every PKCE server accepts
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const verifier = Array.from(crypto.getRandomValues(new Uint8Array(43)), (x) => A[x % 62]).join("");
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  sessionStorage.setItem(KEY, JSON.stringify({ verifier, state, invite: invite ?? null }));
  const u = new URL("https://oauth.zaloapp.com/v4/permission");
  u.searchParams.set("app_id", appId);
  u.searchParams.set("redirect_uri", zaloRedirectUri());
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("state", state);
  window.location.assign(u.toString());
}

/** Zalo came back: the code with this tab's verifier and invite, if the state matches. Read once. */
export function finishZalo(params: URLSearchParams): { code: string; codeVerifier: string; invite?: string } | "mismatch" | null {
  const code = params.get("code");
  if (!code) return null;
  let saved: { verifier?: string; state?: string; invite?: string | null } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as typeof saved;
  } catch {
    /* nothing saved */
  }
  sessionStorage.removeItem(KEY);
  if (!saved.verifier || !saved.state || saved.state !== params.get("state")) return "mismatch";
  return { code, codeVerifier: saved.verifier, ...(saved.invite ? { invite: saved.invite } : {}) };
}
