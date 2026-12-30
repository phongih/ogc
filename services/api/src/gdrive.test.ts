// SP-5a: the Shared Drive client — token, folders, resumable chunks, a foreign file refused.
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { httpDrive } from "./gdrive.js";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

describe("httpDrive", () => {
  it("signs in, makes folders once, uploads in chunks, refuses files of another drive", async () => {
    const calls: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      calls.push(`${init?.method ?? "GET"} ${u.pathname}`);
      const ok = (b: unknown, status = 200, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(b), { status, headers });
      if (u.hostname === "oauth2.googleapis.com") {
        const assertion = new URLSearchParams(String(init?.body)).get("assertion")!;
        expect(assertion.split(".")).toHaveLength(3);
        return ok({ access_token: "tok", expires_in: 3600 });
      }
      expect((init?.headers as Record<string, string>)?.authorization ?? "Bearer tok").toBe(
        "Bearer tok",
      );
      if (u.pathname === "/drive/v3/files" && (init?.method ?? "GET") === "GET")
        return ok({ files: [] });
      if (u.pathname === "/drive/v3/files" && init?.method === "POST")
        return ok({ id: `folder${calls.length}xxxxxxxx` });
      if (u.searchParams.get("upload_id") === "abc") {
        const range = (init?.headers as Record<string, string>)["content-range"]!;
        return range.endsWith("-262143/300000")
          ? new Response(null, { status: 308, headers: { range: "bytes=0-262143" } })
          : ok({ id: "fileABCDEFGHIJ" });
      }
      if (u.pathname === "/upload/drive/v3/files")
        return new Response(null, {
          status: 200,
          headers: { location: "https://www.googleapis.com/upload/drive/v3/files?upload_id=abc" },
        });
      if (u.pathname === "/drive/v3/files/fileABCDEFGHIJ")
        return ok({
          id: "fileABCDEFGHIJ",
          size: "300000",
          mimeType: "image/jpeg",
          driveId: "otherDriveXYZ",
        });
      return ok({}, 404);
    }) as unknown as typeof fetch;
    const d = httpDrive(
      { driveId: "sharedDrive123", email: "sa@x.iam.gserviceaccount.com", privateKey: pem },
      f,
    );
    const folder = await d.ensureFolder(["ogc-portfolio", "org", "l1"]);
    expect(folder).toMatch(/^folder/);
    await d.ensureFolder(["ogc-portfolio", "org", "l1"]);
    expect(calls.filter((c) => c === "POST /drive/v3/files")).toHaveLength(3);
    const session = await d.startUpload(folder, "x.jpg", "image/jpeg", 300000);
    expect(await d.putChunk(session, new Uint8Array(262144), 0, 300000)).toEqual({
      received: 262144,
      fileId: null,
    });
    expect(await d.putChunk(session, new Uint8Array(300000 - 262144), 262144, 300000)).toEqual({
      received: 300000,
      fileId: "fileABCDEFGHIJ",
    });
    // a file of another Shared Drive is not OGC's to serve
    expect(await d.stat("fileABCDEFGHIJ")).toBeNull();
    expect(calls.filter((c) => c.startsWith("POST /token"))).toHaveLength(1);
  });
  it("tells why Google refused (for the API's log)", async () => {
    const f = (async (url: string) => {
      const u = new URL(url);
      if (u.hostname === "oauth2.googleapis.com")
        return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }));
      return new Response(
        JSON.stringify({ error: { message: "Shared drive not found: 1038844" } }),
        { status: 404 },
      );
    }) as unknown as typeof fetch;
    const d = httpDrive(
      { driveId: "wrongDrive12345", email: "sa@x.iam.gserviceaccount.com", privateKey: pem },
      f,
    );
    await expect(d.ensureFolder(["ogc-portfolio"])).rejects.toThrow(
      "drive folder list HTTP 404: Shared drive not found: 1038844",
    );
  });
});
