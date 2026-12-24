// SI-1 (OGC-ADR-086): sign in with Microsoft 365 — the browser's half of the OpenID Connect code flow
// with PKCE (work and school accounts: the "organizations" endpoint). The verifier and a state stay
// in this tab while Microsoft asks the person; Microsoft comes back to /login/microsoft with a code,
// which goes with the verifier to OGC → IIOS (which holds the client secret and checks the tenant).
const KEY = "ogc.microsoftAuth";
const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const microsoftRedirectUri = () => `${window.location.origin}/login/microsoft`;

/** The authorization URL (exported for tests); the verifier and state are kept in this tab. */
export async function microsoftUrl(clientId: string): Promise<string> {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const verifier = Array.from(crypto.getRandomValues(new Uint8Array(64)), (x) => A[x % 62]).join(
    "",
  );
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  sessionStorage.setItem(KEY, JSON.stringify({ verifier, state }));
  const u = new URL("https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize");
  u.searchParams.set("client_id", clientId);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", microsoftRedirectUri());
  u.searchParams.set("response_mode", "query");
  u.searchParams.set("scope", "openid profile email");
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("state", state);
  u.searchParams.set("prompt", "select_account");
  return u.toString();
}

export async function startMicrosoft(clientId: string): Promise<void> {
  window.location.assign(await microsoftUrl(clientId));
}

/** Microsoft came back: the code with this tab's verifier, if the state matches. Read once. */
export function finishMicrosoft(
  params: URLSearchParams,
): { code: string; codeVerifier: string } | "mismatch" | "refused" | null {
  const code = params.get("code");
  const error = params.get("error");
  if (!code && !error) return null;
  let saved: { verifier?: string; state?: string } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as typeof saved;
  } catch {
    /* nothing saved */
  }
  sessionStorage.removeItem(KEY);
  if (error) return "refused";
  if (!saved.verifier || !saved.state || saved.state !== params.get("state")) return "mismatch";
  return { code: code!, codeVerifier: saved.verifier };
}
