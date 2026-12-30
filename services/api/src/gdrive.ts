/*
 * SP-5a (owner 30/12): portfolio files on the school's Google Shared Drive, with a service account,
 * as EduOS's IDC and submission archive do (code only). No dependency: a signed JWT, then the
 * Drive v3 REST API.
 *
 *  - Scope drive.file: OGC reads and writes only the files it made.
 *  - Every file lives under <Shared Drive>/ogc-portfolio/<org id>/<learner id>/ and is named
 *    <file id><.ext>: no name of a person ever reaches Drive; the original name stays in OGC.
 *  - Uploads are resumable sessions the server keeps (the session URL is a bearer capability);
 *    the browser sends chunks to the API, the API forwards each to Drive.
 *  - Nothing is ever deleted for good: a hidden item's files go to Drive's trash (restorable).
 *  - A file read back must belong to the configured Shared Drive (stat checks driveId).
 * Config: OGC_PORTFOLIO_DRIVE_ID (the Shared Drive) and OGC_GDRIVE_SA_KEY_FILE (the service
 * account's JSON key, readable by the API's user only). Unset → portfolios keep notes and links.
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
export const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,100}$/;
/** chunks are multiples of 256 KiB (Drive's rule for resumable uploads) */
export const CHUNK = 4 * 1024 * 1024;

export interface DriveFile {
  id: string;
  size: number;
  mimeType: string;
  driveId: string | null;
  trashed: boolean;
}
export interface DriveClient {
  /** the folder for these parts under the Shared Drive's root, made when missing */
  ensureFolder(parts: string[]): Promise<string>;
  /** a resumable upload session for a file of this size */
  startUpload(folderId: string, name: string, mime: string, size: number): Promise<string>;
  /** sends bytes [start, start+len) of `total`; Drive answers how much it has and, at the end, the file id */
  putChunk(
    session: string,
    bytes: Uint8Array,
    start: number,
    total: number,
  ): Promise<{ received: number; fileId: string | null }>;
  stat(fileId: string): Promise<DriveFile | null>;
  /** the file's bytes (a Range header passes through) */
  download(fileId: string, range?: string): Promise<Response>;
  thumbnail(fileId: string, px: number): Promise<{ bytes: Uint8Array; type: string } | null>;
  trash(fileId: string): Promise<void>;
}

export class DriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Google's own reason for a refused call ("Shared drive not found…"), short, for the log */
async function reasonOf(r: Response): Promise<string> {
  const j = (await r.json().catch(() => null)) as {
    error?: { message?: string } | string;
    error_description?: string;
  } | null;
  const m =
    typeof j?.error === "object" ? j.error.message : (j?.error_description ?? j?.error ?? "");
  return m ? `: ${String(m).slice(0, 160)}` : "";
}

const b64url = (b: Buffer | string) =>
  Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

export function driveFromEnv(env: NodeJS.ProcessEnv, f: typeof fetch = fetch): DriveClient | null {
  const driveId = env.OGC_PORTFOLIO_DRIVE_ID ?? "";
  if (!DRIVE_ID_RE.test(driveId)) return null;
  const file = env.OGC_GDRIVE_SA_KEY_FILE || "/etc/ogc/gdrive-sa.json";
  let key: { client_email: string; private_key: string };
  try {
    key = JSON.parse(readFileSync(file, "utf8")) as typeof key;
  } catch {
    return null;
  }
  if (!key.client_email || !key.private_key) return null;
  return httpDrive({ driveId, email: key.client_email, privateKey: key.private_key }, f);
}

export function httpDrive(
  cfg: { driveId: string; email: string; privateKey: string },
  f: typeof fetch = fetch,
): DriveClient {
  let tok: { value: string; until: number } | null = null;
  const folders = new Map<string, string>();
  const token = async () => {
    if (tok && tok.until > Date.now() + 60_000) return tok.value;
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claim = b64url(
      JSON.stringify({ iss: cfg.email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
    );
    const sig = b64url(createSign("RSA-SHA256").update(`${head}.${claim}`).sign(cfg.privateKey));
    const r = await f(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${head}.${claim}.${sig}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new DriveError(502, `drive token HTTP ${r.status}${await reasonOf(r)}`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    tok = { value: j.access_token, until: Date.now() + j.expires_in * 1000 };
    return tok.value;
  };
  const call = async (url: string, init: RequestInit = {}, ms = 15_000) => {
    const r = await f(url, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        authorization: `Bearer ${await token()}`,
      },
      signal: AbortSignal.timeout(ms),
    });
    return r;
  };
  const q = (p: Record<string, string>) =>
    new URLSearchParams({ supportsAllDrives: "true", ...p }).toString();
  const json = async <T>(r: Response, what: string): Promise<T> => {
    if (!r.ok)
      throw new DriveError(
        r.status === 404 ? 404 : 502,
        `drive ${what} HTTP ${r.status}${await reasonOf(r)}`,
      );
    return (await r.json()) as T;
  };
  const folderIn = async (parent: string, name: string) => {
    const k = `${parent}/${name}`;
    const known = folders.get(k);
    if (known) return known;
    const found = await json<{ files: { id: string }[] }>(
      await call(
        `${API}/files?${q({
          includeItemsFromAllDrives: "true",
          corpora: "drive",
          driveId: cfg.driveId,
          q: `'${parent}' in parents and name = '${name.replace(/'/g, "")}' and mimeType = '${FOLDER}' and trashed = false`,
          fields: "files(id)",
        })}`,
      ),
      "folder list",
    );
    let id = found.files[0]?.id;
    if (!id)
      id = (
        await json<{ id: string }>(
          await call(`${API}/files?${q({ fields: "id" })}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }),
          }),
          "folder create",
        )
      ).id;
    folders.set(k, id);
    return id;
  };
  return {
    async ensureFolder(parts) {
      let parent = cfg.driveId;
      for (const p of parts) parent = await folderIn(parent, p);
      return parent;
    },
    async startUpload(folderId, name, mime, size) {
      const r = await call(`${UPLOAD}/files?${q({ uploadType: "resumable", fields: "id" })}`, {
        method: "POST",
        headers: {
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-type": mime,
          "x-upload-content-length": String(size),
        },
        body: JSON.stringify({ name, parents: [folderId] }),
      });
      const loc = r.headers.get("location");
      if (!r.ok || !loc || !loc.startsWith("https://www.googleapis.com/"))
        throw new DriveError(502, `drive session HTTP ${r.status}${await reasonOf(r)}`);
      return loc;
    },
    async putChunk(session, bytes, start, total) {
      if (!session.startsWith("https://www.googleapis.com/"))
        throw new DriveError(400, "bad session");
      const end = start + bytes.length - 1;
      const r = await f(session, {
        method: "PUT",
        headers: { "content-range": `bytes ${start}-${end}/${total}` },
        body: bytes,
        signal: AbortSignal.timeout(60_000),
      });
      if (r.status === 200 || r.status === 201) {
        const j = (await r.json()) as { id: string };
        return { received: total, fileId: j.id };
      }
      if (r.status === 308) {
        const rg = r.headers.get("range"); // "bytes=0-N"
        return { received: rg ? Number(rg.split("-")[1]) + 1 : 0, fileId: null };
      }
      throw new DriveError(
        r.status === 404 || r.status === 410 ? 410 : 502,
        `drive chunk HTTP ${r.status}`,
      );
    },
    async stat(fileId) {
      if (!DRIVE_ID_RE.test(fileId)) return null;
      const r = await call(
        `${API}/files/${fileId}?${q({ fields: "id,size,mimeType,driveId,trashed" })}`,
      );
      if (r.status === 404) return null;
      const j = await json<{
        id: string;
        size?: string;
        mimeType: string;
        driveId?: string;
        trashed?: boolean;
      }>(r, "stat");
      // a file outside the school's Shared Drive is not OGC's to serve
      if (j.driveId !== cfg.driveId) return null;
      return {
        id: j.id,
        size: Number(j.size ?? 0),
        mimeType: j.mimeType,
        driveId: j.driveId ?? null,
        trashed: !!j.trashed,
      };
    },
    async download(fileId, range) {
      if (!DRIVE_ID_RE.test(fileId)) throw new DriveError(400, "bad file id");
      return call(
        `${API}/files/${fileId}?${q({ alt: "media" })}`,
        range ? { headers: { range } } : {},
        120_000,
      );
    },
    async thumbnail(fileId, px) {
      if (!DRIVE_ID_RE.test(fileId)) return null;
      const m = await json<{ hasThumbnail?: boolean; thumbnailLink?: string; driveId?: string }>(
        await call(`${API}/files/${fileId}?${q({ fields: "hasThumbnail,thumbnailLink,driveId" })}`),
        "thumbnail",
      );
      if (!m.hasThumbnail || !m.thumbnailLink || m.driveId !== cfg.driveId) return null;
      const link = m.thumbnailLink.replace(/=s\d+$/, `=s${Math.max(100, Math.min(1600, px))}`);
      if (!/^https:\/\/[a-z0-9.-]+\.(googleusercontent|google)\.com\//.test(link)) return null;
      const t = await call(link);
      if (!t.ok) return null;
      return {
        bytes: new Uint8Array(await t.arrayBuffer()),
        type: t.headers.get("content-type") ?? "image/jpeg",
      };
    },
    async trash(fileId) {
      if (!DRIVE_ID_RE.test(fileId)) return;
      await call(`${API}/files/${fileId}?${q({})}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ trashed: true }),
      });
    },
  };
}
