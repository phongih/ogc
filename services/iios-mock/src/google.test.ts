// OGC-ADR-047 §2: Google ID-token verification, against a locally generated RSA key + stub JWKS.
import { generateKeyPairSync, sign as rsaSign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { googleVerifier } from "./google.js";

const CLIENT = "123-test.apps.googleusercontent.com";
const NOW = Date.parse("2026-12-11T12:00:00Z");
const T = Math.floor(NOW / 1000);

function keypair(kid: string) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" } };
}
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function token(key: KeyObject, kid: string, claims: Record<string, unknown>, header: object = {}) {
  const h = b64({ alg: "RS256", kid, typ: "JWT", ...header });
  const p = b64(claims);
  const s = rsaSign("RSA-SHA256", Buffer.from(`${h}.${p}`), key).toString("base64url");
  return `${h}.${p}.${s}`;
}
const good = (extra: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT,
  sub: "1100000000000000000001",
  email: "Parent@Example.com",
  email_verified: true,
  name: "A Parent",
  iat: T - 10,
  exp: T + 3600,
  ...extra,
});

function setup() {
  const a = keypair("k-a");
  const b = keypair("k-b");
  let published = [a.jwk];
  let fetches = 0;
  let now = NOW;
  const v = googleVerifier({
    clientId: CLIENT,
    fetchJwks: async () => {
      fetches++;
      return { keys: published };
    },
    now: () => now,
  });
  return {
    a,
    b,
    v,
    publish: (k: typeof published) => (published = k),
    fetches: () => fetches,
    advance: (ms: number) => (now += ms),
  };
}

describe("Google ID-token verification", () => {
  it("accepts a valid token and returns sub + lower-cased verified e-mail", async () => {
    const { a, v } = setup();
    expect(await v.verify(token(a.privateKey, a.kid, good()))).toEqual({
      sub: "1100000000000000000001",
      email: "parent@example.com",
      name: "A Parent",
    });
    expect(await v.verify(token(a.privateKey, a.kid, good({ iss: "accounts.google.com" })))).not.toBeNull();
  });

  it("refuses wrong audience, issuer, expiry, future iat, unverified e-mail, missing sub", async () => {
    const { a, v } = setup();
    for (const bad of [
      { aud: "someone-else.apps.googleusercontent.com" },
      { aud: [CLIENT, "other"] },
      { iss: "https://evil.example.com" },
      { exp: T - 61 },
      { iat: T + 120 },
      { email_verified: false },
      { email_verified: "true" },
      { sub: "" },
      { email: "no-at-sign" },
    ])
      expect(await v.verify(token(a.privateKey, a.kid, good(bad))), JSON.stringify(bad)).toBeNull();
  });

  it("refuses a bad signature, alg none / HS256, an unknown kid and malformed input", async () => {
    const { a, b, v } = setup();
    expect(await v.verify(token(b.privateKey, a.kid, good()))).toBeNull(); // signed by another key
    const t = token(a.privateKey, a.kid, good());
    const [h, p] = t.split(".");
    expect(await v.verify(`${b64({ alg: "none", kid: a.kid })}.${p}.`)).toBeNull();
    expect(await v.verify(`${b64({ alg: "HS256", kid: a.kid })}.${p}.${t.split(".")[2]}`)).toBeNull();
    expect(await v.verify(`${h}.${b64(good({ email: "attacker@example.com" }))}.${t.split(".")[2]}`)).toBeNull();
    expect(await v.verify(token(b.privateKey, b.kid, good()))).toBeNull(); // kid not published
    for (const junk of ["", "a.b", "a.b.c.d", "x".repeat(9000), 42 as unknown as string])
      expect(await v.verify(junk)).toBeNull();
  });

  it("refreshes the JWKS on an unknown kid (rotation), at most once a minute", async () => {
    const { b, v, publish, fetches, advance } = setup();
    publish([b.jwk]);
    // first unknown kid → fetch (the cache was empty anyway)
    expect(await v.verify(token(b.privateKey, b.kid, good()))).not.toBeNull();
    const n = fetches();
    expect(await v.verify(token(b.privateKey, "k-unknown", good()))).toBeNull();
    expect(await v.verify(token(b.privateKey, "k-unknown-2", good()))).toBeNull();
    expect(fetches()).toBe(n); // throttled
    advance(61_000);
    expect(await v.verify(token(b.privateKey, "k-unknown-3", good()))).toBeNull();
    expect(fetches()).toBe(n + 1);
  });

  it("fails closed when the JWKS cannot be fetched", async () => {
    const a = keypair("k-a");
    const v = googleVerifier({
      clientId: CLIENT,
      fetchJwks: async () => {
        throw new Error("network down");
      },
      now: () => NOW,
    });
    expect(await v.verify(token(a.privateKey, a.kid, good()))).toBeNull();
  });
});
