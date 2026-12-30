/*
 * OGC release toolkit tests (NON-PRODUCTION). Happy paths AND failure scenarios.
 * Run: node ops/release/test/release.test.mjs   (exit 0 = all passed)
 *
 * Scripts are invoked as real child processes against throwaway temp directories so the
 * fail-closed behavior (non-zero exit on bad input) is exercised exactly as in production.
 */
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = dirname(dirname(fileURLToPath(import.meta.url))); // ops/release
const REPO = dirname(dirname(SCRIPTS)); // repo root
const SHA = execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

let pass = 0;
let fail = 0;
const tmps = [];
function tmp() {
  const d = mkdtempSync(join(tmpdir(), "ogc-rel-"));
  tmps.push(d);
  return d;
}
function check(name, fn) {
  try {
    fn();
    console.log(`PASS  ${name}`);
    pass++;
  } catch (e) {
    console.log(`FAIL  ${name} :: ${e.message}`);
    fail++;
  }
}
// Run a toolkit script; returns {code, stdout, stderr}. Never throws.
function run(script, args, env = {}) {
  try {
    const stdout = execFileSync("bash", [join(SCRIPTS, script), ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout, stderr: "" };
  } catch (e) {
    return {
      code: e.status ?? 1,
      stdout: e.stdout?.toString() ?? "",
      stderr: e.stderr?.toString() ?? "",
    };
  }
}
function expectOk(r, label) {
  if (r.code !== 0)
    throw new Error(`${label}: expected success, got code ${r.code} :: ${r.stderr.trim()}`);
}
function expectFail(r, label) {
  if (r.code === 0) throw new Error(`${label}: expected fail-closed non-zero exit, got success`);
}

// ─────────────────────────────── B-1: release-checkout ───────────────────────────────
check("checkout: snapshots the exact SHA into a fresh dest (non-destructive)", () => {
  const dest = join(tmp(), "snap");
  const before = execFileSync("git", ["-C", REPO, "status", "--porcelain"], { encoding: "utf8" });
  const r = run("release-checkout.sh", [REPO, SHA, dest]);
  expectOk(r, "checkout happy");
  if (!existsSync(join(dest, "package.json"))) throw new Error("snapshot missing package.json");
  const prov = readFileSync(join(dest, ".release-sha"), "utf8").trim();
  if (prov !== SHA) throw new Error(`.release-sha ${prov} != ${SHA}`);
  const after = execFileSync("git", ["-C", REPO, "status", "--porcelain"], { encoding: "utf8" });
  if (before !== after) throw new Error("source repo working tree changed (not non-destructive)");
});

check("checkout: rejects a non-existent commit", () => {
  const dest = join(tmp(), "snap");
  expectFail(run("release-checkout.sh", [REPO, "0".repeat(40), dest]), "missing commit");
  if (existsSync(join(dest, "package.json"))) throw new Error("left a partial snapshot");
});

check("checkout: rejects a short / non-hex sha", () => {
  expectFail(run("release-checkout.sh", [REPO, "deadbeef", join(tmp(), "s")]), "short sha");
  expectFail(run("release-checkout.sh", [REPO, "z".repeat(40), join(tmp(), "s")]), "non-hex sha");
});

check("checkout: rejects an unsafe (relative / ..) dest", () => {
  expectFail(run("release-checkout.sh", [REPO, SHA, "relative/dest"]), "relative dest");
  expectFail(run("release-checkout.sh", [REPO, SHA, "/tmp/../etc/dest"]), "dotdot dest");
});

check("checkout: refuses to overwrite an existing dest", () => {
  const dest = join(tmp(), "exists");
  mkdirSync(dest);
  writeFileSync(join(dest, "keep"), "x");
  expectFail(run("release-checkout.sh", [REPO, SHA, dest]), "existing dest");
});

// ────────────────────────── B-2: build-manifest / verify-artifact ───────────────────
function fakeDist() {
  const d = tmp();
  mkdirSync(join(d, "assets"), { recursive: true });
  writeFileSync(
    join(d, "index.html"),
    "<!doctype html><title>x</title><script src=/assets/app.js></script>",
  );
  writeFileSync(join(d, "assets", "app.js"), "console.log('ogc')");
  return d;
}
function makeManifest(dist, sha = "a".repeat(40), mode = "mock") {
  const out = join(tmp(), "manifest.json");
  execFileSync("node", [join(SCRIPTS, "make-manifest.mjs"), dist, sha, mode, out], {
    stdio: "ignore",
  });
  return out;
}

check("verify-artifact: accepts a dist that matches its manifest", () => {
  const dist = fakeDist();
  const man = makeManifest(dist);
  expectOk(run("verify-artifact.sh", [dist, man]), "verify happy");
});

check("verify-artifact: rejects a tampered asset (sha mismatch)", () => {
  const dist = fakeDist();
  const man = makeManifest(dist);
  writeFileSync(join(dist, "assets", "app.js"), "console.log('tampered')");
  expectFail(run("verify-artifact.sh", [dist, man]), "tamper");
});

check("verify-artifact: rejects a missing asset", () => {
  const dist = fakeDist();
  const man = makeManifest(dist);
  rmSync(join(dist, "assets", "app.js"));
  expectFail(run("verify-artifact.sh", [dist, man]), "missing asset");
});

check("verify-artifact: rejects an invalid manifest and a non-mock build mode", () => {
  const dist = fakeDist();
  const bad = join(tmp(), "bad.json");
  writeFileSync(bad, "{ not valid json");
  expectFail(run("verify-artifact.sh", [dist, bad]), "invalid manifest");
  const httpMan = makeManifest(dist, "a".repeat(40), "http");
  expectFail(run("verify-artifact.sh", [dist, httpMan]), "non-mock build mode");
});

check("build-manifest: rejects an unexpected build mode (no build performed)", () => {
  expectFail(
    run("build-manifest.sh", [REPO, join(tmp(), "m.json")], { OGC_BUILD_MODE: "http" }),
    "bad mode",
  );
});

check("make-manifest: creates a missing output parent directory (regression, fast)", () => {
  const dist = fakeDist();
  const out = join(tmp(), "no", "such", "dir", "manifest.json");
  execFileSync("node", [join(SCRIPTS, "make-manifest.mjs"), dist, "a".repeat(40), "mock", out], {
    stdio: "ignore",
  });
  if (!existsSync(out)) throw new Error("manifest not written into a missing parent dir");
  expectOk(run("verify-artifact.sh", [dist, out]), "verify after dir creation");
});

check("build-manifest: writes to a not-yet-existing manifest dir and verifies (regression)", () => {
  // Regression (AUTH-019): the manifest's parent dir may not exist. build-manifest.sh now
  // mkdir -p's it. Previously this failed with ENOENT.
  const man = join(tmp(), "nested", "deep", "release-manifest.json");
  expectOk(run("build-manifest.sh", [REPO, man]), "build-manifest happy");
  const m = JSON.parse(readFileSync(man, "utf8"));
  if (m.buildMode !== "mock") throw new Error(`buildMode ${m.buildMode}`);
  if (m.sha !== SHA) throw new Error(`manifest sha ${m.sha} != ${SHA}`);
  if (!m.assets.some((a) => a.path === "index.html")) throw new Error("no index.html in manifest");
  expectOk(run("verify-artifact.sh", [join(REPO, "apps/web/dist"), man]), "verify built artifact");
});

// ─────────────────────────────────── B-3: verify-https ──────────────────────────────
function makeCert() {
  const dir = tmp();
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  return { key, cert };
}

// The TLS server runs in a SEPARATE process: the test uses synchronous execFileSync for
// curl, which would otherwise block an in-process server's event loop.
const SERVER_SRC = `
const https = require("node:https"), fs = require("node:fs");
const s = https.createServer(
  { key: fs.readFileSync(process.argv[1]), cert: fs.readFileSync(process.argv[2]) },
  (req, res) => {
    if ((req.url || "/") === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(req.method === "HEAD" ? undefined : "<html><body>assets/app.js</body></html>");
    } else { res.writeHead(404); res.end(); }
  },
);
s.listen(0, "127.0.0.1", () => process.stdout.write("PORT=" + s.address().port + "\\n"));
`;

await (async () => {
  const cert = makeCert();
  const child = spawn("node", ["-e", SERVER_SRC, cert.key, cert.cert], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const port = await new Promise((resolve, reject) => {
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d;
      const m = buf.match(/PORT=(\d+)/);
      if (m) resolve(Number(m[1]));
    });
    child.on("exit", () => reject(new Error("tls server exited early")));
    setTimeout(() => reject(new Error("tls server start timeout")), 5000);
  });
  const base = `https://127.0.0.1:${port}`;
  // The container routes outbound HTTPS through an agent proxy that cannot reach this
  // in-process localhost server; clear proxy vars for these local curls (production VMs
  // have no proxy, so verify-https.sh itself needs no proxy handling).
  const noProxy = {
    no_proxy: "localhost,127.0.0.1",
    NO_PROXY: "localhost,127.0.0.1",
    HTTPS_PROXY: "",
    https_proxy: "",
    HTTP_PROXY: "",
    http_proxy: "",
    ALL_PROXY: "",
    all_proxy: "",
  };
  const trusted = { ...noProxy, OGC_CACERT: cert.cert };
  try {
    check("verify-https: accepts HTTP 200 over a validated cert with the expected asset", () => {
      expectOk(run("verify-https.sh", [`${base}/`, "assets/app.js"], trusted), "https happy");
    });
    check("verify-https: fails when the cert is not trusted (never disables checks)", () => {
      expectFail(run("verify-https.sh", [`${base}/`, "assets/app.js"], noProxy), "untrusted cert");
    });
    check("verify-https: fails on a non-200 response", () => {
      expectFail(run("verify-https.sh", [`${base}/missing`, "assets/app.js"], trusted), "404");
    });
    check("verify-https: fails when the expected asset is absent", () => {
      expectFail(run("verify-https.sh", [`${base}/`, "no-such-asset"], trusted), "missing asset");
    });
    check("verify-https: refuses a non-HTTPS url", () => {
      expectFail(run("verify-https.sh", ["http://localhost:1/"], trusted), "http refused");
    });
  } finally {
    child.kill();
  }
})();

// ─────────────────────────────────── B-4: smoke-routes ──────────────────────────────
// Playwright is a pre-installed global (by design, not a project dep). Where it is
// unavailable (e.g. a hosted CI runner without it) the browser smoke is skipped and
// non-blocking, exactly like the repo's E2E gates — the other release gates still run.
function hasPlaywright() {
  try {
    createRequire("/opt/npm-tools/node_modules/")("playwright");
    return true;
  } catch {
    return false;
  }
}
if (hasPlaywright()) {
  check("smoke-routes: all major routes render on the built dist", () => {
    const dist = join(REPO, "apps/web/dist");
    if (!existsSync(join(dist, "index.html")))
      throw new Error("dist not built (build-manifest test should run first)");
    try {
      execFileSync("node", [join(SCRIPTS, "smoke-routes.mjs"), dist], {
        stdio: "ignore",
        timeout: 120000,
      });
    } catch (e) {
      throw new Error(`smoke-routes exited non-zero :: ${e.stderr?.toString() || e.message}`);
    }
  });
} else {
  console.log("SKIP  smoke-routes: Playwright unavailable (non-blocking)");
}

// ──────────────────────────── B-5: promote / rollback rehearsal ─────────────────────
const A = "a".repeat(40);
const B = "b".repeat(40);
function fakeRelease(root, sha) {
  const d = join(root, "releases", sha);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "index.html"), `rel ${sha}`);
}
function currentIndex(root) {
  return readFileSync(join(root, "current", "index.html"), "utf8");
}

check(
  "promote + rollback rehearsal: atomic swap, previous preserved, before/after evidence",
  () => {
    const root = tmp();
    fakeRelease(root, A);
    fakeRelease(root, B);

    expectOk(run("promote.sh", [root, A]), "promote A");
    if (currentIndex(root) !== `rel ${A}`) throw new Error("current did not point at A");

    expectOk(run("promote.sh", [root, B]), "promote B");
    if (currentIndex(root) !== `rel ${B}`) throw new Error("current did not point at B");
    if (readFileSync(join(root, ".previous"), "utf8").trim() !== A)
      throw new Error(".previous != A");

    const r = run("rollback.sh", [root]);
    expectOk(r, "rollback");
    if (!/before=\S+ after=\S+/.test(r.stdout))
      throw new Error(`no before/after evidence: ${r.stdout}`);
    if (currentIndex(root) !== `rel ${A}`) throw new Error("rollback did not restore A");
    if (!existsSync(join(root, "releases", B, "index.html")))
      throw new Error("B release was not preserved");
  },
);

check("promote: refuses the sha that is already live and keeps the rollback target", () => {
  const root = tmp();
  fakeRelease(root, A);
  fakeRelease(root, B);
  expectOk(run("promote.sh", [root, A]), "promote A");
  expectOk(run("promote.sh", [root, B]), "promote B");
  expectFail(run("promote.sh", [root, B]), "re-promote B (already live)");
  if (readFileSync(join(root, ".previous"), "utf8").trim() !== A)
    throw new Error(".previous lost A");
  if (currentIndex(root) !== `rel ${B}`) throw new Error("current moved");
});

check("promote: rejects a missing release dir and an unsafe root", () => {
  const root = tmp();
  mkdirSync(root, { recursive: true });
  expectFail(run("promote.sh", [root, "c".repeat(40)]), "missing release dir");
  expectFail(run("promote.sh", ["relative/root", A]), "unsafe root");
});

check("promote/rollback: refuse the live VM root without OGC_LIVE", () => {
  expectFail(run("promote.sh", ["/var/www/ogc", A]), "live promote refused");
  expectFail(run("rollback.sh", ["/var/www/ogc"]), "live rollback refused");
});

// ─────────────────────────── B-6: make-release orchestrator (fail-closed) ────────────
check("make-release: rejects bad sha, unsafe stage, and the live root (fail-closed)", () => {
  expectFail(run("make-release.sh", [REPO, "deadbeef", tmp()]), "bad sha");
  expectFail(run("make-release.sh", [REPO, "a".repeat(40), "relative/stage"]), "unsafe stage");
  expectFail(run("make-release.sh", [REPO, "a".repeat(40), "/var/www/ogc"]), "live root refused");
});

// ─────────────────────── ADR-040 §5: check-bundle (demo ↔ platform separation) ───────────
function bundle(kind, files) {
  const d = tmp();
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(d, name)), { recursive: true });
    writeFileSync(join(d, name), text);
  }
  try {
    const stdout = execFileSync("node", [join(SCRIPTS, "check-bundle.mjs"), kind, d], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (e) {
    return {
      code: e.status ?? 1,
      stdout: e.stdout?.toString() ?? "",
      stderr: e.stderr?.toString() ?? "",
    };
  }
}

check("check-bundle: a clean platform build and a clean demo build pass", () => {
  expectOk(
    bundle("platform", {
      "platform.html": "<div id=root>",
      "assets/a.js": 'fetch("/v1/dev/login")',
    }),
    "platform",
  );
  expectOk(
    bundle("demo", { "index.html": "<div id=root>", "assets/a.js": 'const p="demo-teacher"' }),
    "demo",
  );
});

check(
  "check-bundle: demo personas or storage in the platform build fail, with the hit named",
  () => {
    for (const m of ["demo-teacher", "demo-admin", "ogc.demo", "registerPersistent"]) {
      const r = bundle("platform", { "assets/deep/x.js": `var a=${JSON.stringify(m)}` });
      expectFail(r, m);
      if (r.code !== 1 || !r.stderr.includes(m) || !r.stderr.includes("deep/x.js"))
        throw new Error(`${m}: hit not reported (${r.code}) ${r.stderr}`);
    }
  },
);

check("check-bundle: the Platform dev sign-in in the demo build fails", () => {
  expectFail(bundle("demo", { "assets/a.js": 'fetch("/v1/dev/login")' }), "dev login");
  expectFail(bundle("demo", { "assets/a.js.map": '"/v1/dev/personas"' }), "dev personas in a map");
});

check("check-bundle: bad usage and an empty dir are refused (exit 2)", () => {
  if (bundle("other", { "a.js": "" }).code !== 2) throw new Error("unknown kind");
  if (bundle("platform", { "a.png": "demo-teacher" }).code !== 2) throw new Error("no text files");
});

// ─────────────────────── VM2 platform: migrations diff, build, promote ───────────────────────
// No pnpm build and no systemctl here: the build is exercised only up to its fail-closed
// preconditions, and promote runs with OGC_VM2_NO_SERVICES=1 against a temp root.
function vm2Tree(dir, sha, { built = true, ok = true, migrations = {} } = {}) {
  const put = (p, s = "") => {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), s);
  };
  put(".release-sha", `${sha}\n`);
  if (built) {
    put("apps/web/dist-platform/platform.html", "<div id=root>");
    put("apps/web/dist-platform/assets/app.js", `const b="${sha.slice(0, 7)}"`);
    put("services/api/dist/main.mjs", "");
    put("services/iios-mock/dist/main.mjs", "");
  }
  for (const [f, s] of Object.entries(migrations)) put(`services/api/migrations/${f}`, s);
  if (ok) put(".vm2-build-ok", `${sha}\n`);
  return dir;
}
// A temp platform root with release A live; returns {root, snap(sha, opts)}.
function vm2Root(liveMigrations = {}) {
  const root = tmp();
  vm2Tree(join(root, "releases", A), A, { migrations: liveMigrations });
  execFileSync("ln", ["-s", join(root, "releases", A), join(root, "current")]);
  return { root, snap: (sha, opts) => vm2Tree(join(tmp(), sha), sha, opts) };
}
const vm2 = (root, extra = {}) => ({ OGC_PLATFORM_ROOT: root, OGC_VM2_NO_SERVICES: "1", ...extra });
const live = (root) =>
  execFileSync("readlink", ["-f", join(root, "current")], { encoding: "utf8" }).trim();

check(
  "vm2-migrations-diff: reports added / changed / removed migrations, nothing when equal",
  () => {
    const a = vm2Tree(tmp(), A, {
      migrations: { "0001_a.sql": "x", "0002_b.sql": "y", "0003_c.sql": "z" },
    });
    const same = vm2Tree(tmp(), B, {
      migrations: { "0001_a.sql": "x", "0002_b.sql": "y", "0003_c.sql": "z" },
    });
    const r0 = run("vm2-migrations-diff.sh", [a, same]);
    expectOk(r0, "equal");
    if (r0.stdout !== "") throw new Error(`expected no output, got ${r0.stdout}`);
    const b = vm2Tree(tmp(), B, {
      migrations: { "0001_a.sql": "x", "0002_b.sql": "CHANGED", "0004_d.sql": "n" },
    });
    const r = run("vm2-migrations-diff.sh", [a, b]);
    expectOk(r, "diff");
    const want = "M 0002_b.sql\nA 0004_d.sql\nD 0003_c.sql\n";
    if (r.stdout !== want) throw new Error(`got ${JSON.stringify(r.stdout)}`);
    expectFail(run("vm2-migrations-diff.sh", ["relative", b]), "unsafe path");
  },
);

check("vm2-build: refuses a non-snapshot dir and a host with no live release (wrong VM)", () => {
  const { root } = vm2Root();
  expectFail(run("vm2-build.sh", [tmp()], vm2(root)), "no .release-sha");
  const noLive = tmp();
  const r = run("vm2-build.sh", [vm2Tree(tmp(), B, { built: false, ok: false })], vm2(noLive));
  expectFail(r, "no current");
  if (!r.stderr.includes("WRONG VM")) throw new Error(`wrong-VM message missing: ${r.stderr}`);
});

check("vm2-promote: places + swaps atomically, records .previous, leaves no .partial", () => {
  const { root, snap } = vm2Root();
  const r = run("vm2-promote.sh", [snap(B)], vm2(root));
  expectOk(r, "promote B");
  if (live(root) !== join(root, "releases", B)) throw new Error(`current -> ${live(root)}`);
  if (readFileSync(join(root, ".previous"), "utf8").trim() !== A) throw new Error(".previous != A");
  if (existsSync(join(root, "releases", `${B}.partial`))) throw new Error("left a .partial");
  if (!r.stdout.includes(`VM2 PROMOTE DONE ${B}`)) throw new Error("no DONE line");
});

check(
  "vm2-promote: prunes old releases and other builds, keeps current, previous, one spare, this build",
  () => {
    const { root, snap } = vm2Root();
    const [C, D, E] = ["c", "d", "e"].map((x) => x.repeat(40));
    // older releases: C oldest, D newer; a stale .partial
    for (const [x, age] of [
      [C, 300],
      [D, 200],
    ]) {
      vm2Tree(join(root, "releases", x), x);
      const t = new Date(Date.now() - age * 1000);
      utimesSync(join(root, "releases", x), t, t);
    }
    mkdirSync(join(root, "releases", `${E}.partial`), { recursive: true });
    // builds in a work dir: this one (B) and an old one (C)
    const work = join(tmp(), "work");
    const mine = vm2Tree(join(work, B), B);
    const old = vm2Tree(join(work, C), C);
    const keepMe = join(work, "notes");
    mkdirSync(keepMe);
    expectOk(run("vm2-promote.sh", [mine], vm2(root)), "promote B");
    // current B, previous A, spare D (newest other); C and the .partial go
    for (const x of [B, A, D])
      if (!existsSync(join(root, "releases", x)))
        throw new Error(`release ${x.slice(0, 1)} pruned`);
    if (existsSync(join(root, "releases", C))) throw new Error("old release kept");
    if (existsSync(join(root, "releases", `${E}.partial`))) throw new Error(".partial kept");
    if (!existsSync(mine)) throw new Error("this build pruned");
    if (existsSync(old)) throw new Error("old build kept");
    if (!existsSync(keepMe)) throw new Error("a non-sha dir was pruned");
  },
);

check("vm2-promote: refuses an incomplete or unmarked build, touching nothing live", () => {
  const { root, snap } = vm2Root();
  expectFail(run("vm2-promote.sh", [snap(B, { ok: false })], vm2(root)), "no .vm2-build-ok");
  const other = snap(B);
  writeFileSync(join(other, ".vm2-build-ok"), `${"c".repeat(40)}\n`);
  expectFail(run("vm2-promote.sh", [other], vm2(root)), "marker for another sha");
  const half = snap(B);
  rmSync(join(half, "services/api/dist/main.mjs"));
  expectFail(run("vm2-promote.sh", [half], vm2(root)), "api not built");
  if (live(root) !== join(root, "releases", A)) throw new Error("current changed");
  if (existsSync(join(root, "releases", B))) throw new Error("release placed despite guard");
});

check("vm2-promote: pending migrations require --migrated", () => {
  const { root, snap } = vm2Root({ "0001_a.sql": "x" });
  const s = snap(B, { migrations: { "0001_a.sql": "x", "0002_b.sql": "y" } });
  writeFileSync(join(s, ".migrate-needed"), "A 0002_b.sql\n");
  expectFail(run("vm2-promote.sh", [s], vm2(root)), "without --migrated");
  if (live(root) !== join(root, "releases", A)) throw new Error("current changed");
  expectFail(run("vm2-promote.sh", [s, "--force"], vm2(root)), "unknown option");
  expectOk(run("vm2-promote.sh", [s, "--migrated"], vm2(root)), "with --migrated");
});

check("vm2-promote: refuses already-live, wrong VM, and the live root without OGC_LIVE", () => {
  const { root, snap } = vm2Root();
  expectOk(run("vm2-promote.sh", [snap(B)], vm2(root)), "promote B");
  const again = run("vm2-promote.sh", [snap(B)], vm2(root));
  expectFail(again, "already live");
  if (readFileSync(join(root, ".previous"), "utf8").trim() !== A)
    throw new Error(".previous overwritten");
  expectFail(run("vm2-promote.sh", [snap(B)], vm2(tmp())), "no current (wrong VM)");
  expectFail(
    run("vm2-promote.sh", [snap(B)], { OGC_PLATFORM_ROOT: "/opt/ogc-platform" }),
    "live root, no OGC_LIVE",
  );
  expectFail(
    run("vm2-promote.sh", [snap(B)], {
      OGC_PLATFORM_ROOT: "/opt/ogc-platform",
      OGC_LIVE: "1",
      OGC_VM2_NO_SERVICES: "1",
    }),
    "no-services on live root",
  );
});

// ───────────────────────────────────── summary ──────────────────────────────────────
for (const d of tmps) rmSync(d, { recursive: true, force: true });
console.log(`\n${pass}/${pass + fail} release-toolkit checks passed`);
process.exit(fail === 0 ? 0 : 1);
