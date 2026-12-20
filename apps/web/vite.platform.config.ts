/// <reference types="vitest" />
/*
 * OGC Platform web build (ADR-040): a separate entry from the demo. It talks to the Platform API
 * only (same origin, `/v1/…` proxied by nginx) and must never contain the demo's mock adapters or
 * synthetic fixtures — `ops/release/check-bundle.mjs` enforces that on `dist-platform/`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execSync } from "node:child_process";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function buildId(): string {
  try {
    return readFileSync(new URL("../../.release-sha", import.meta.url), "utf8")
      .trim()
      .slice(0, 7);
  } catch {
    try {
      return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim();
    } catch {
      return "dev";
    }
  }
}

/** PWA: stamp the build id into the service worker, so each deploy gets fresh caches. */
function stampServiceWorker(): Plugin {
  let outDir = "dist-platform";
  return {
    name: "ogc-stamp-sw",
    apply: "build",
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    writeBundle() {
      const f = join(outDir, "sw.js");
      writeFileSync(f, readFileSync(f, "utf8").replace(/__OGC_BUILD__/g, buildId()));
    },
  };
}

export default defineConfig({
  plugins: [react(), stampServiceWorker()],
  define: { __OGC_BUILD__: JSON.stringify(buildId()) },
  // PWA files (manifest, service worker, icons, offline page) — the demo build does not get them
  publicDir: "public-platform",
  build: {
    outDir: "dist-platform",
    emptyOutDir: true,
    rollupOptions: { input: "platform.html" },
  },
  server: { host: "127.0.0.1", port: 5181 },
});
