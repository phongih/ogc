/*
 * OGC Zalo Mini App build (OGC-ADR-060): the Platform app with the Mini App entry. Zalo's plugin
 * sets base "./", es2015 targets and writes app-config.json (our CSS and JS for Zalo's index).
 * The API is the production one across origins (OGC_CORS_ORIGINS on the API allows Zalo's host).
 *   ZALO_MINIAPP_ID=<id> pnpm --filter @ogc/web build:miniapp   → dist-miniapp/, then `zmp deploy`
 */
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import zaloMiniApp from "zmp-vite-plugin";

function buildId(): string {
  try {
    return readFileSync(new URL("../../.release-sha", import.meta.url), "utf8").trim().slice(0, 7);
  } catch {
    try {
      return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      return "dev";
    }
  }
}

const origin = process.env.OGC_PUBLIC_ORIGIN ?? "https://app.ogc.eduos.vn";
const appId = process.env.ZALO_MINIAPP_ID ?? "";
if (appId && !/^[0-9]{5,30}$/.test(appId)) throw new Error("ZALO_MINIAPP_ID must be the numeric Mini App id");

export default defineConfig({
  plugins: [
    react(),
    zaloMiniApp({
      app: {
        title: "OGC",
        headerColor: "#ffffff",
        textColor: "black",
        leftButton: "back",
        statusBar: "normal",
        actionBarHidden: false,
        hideIOSSafeAreaBottom: false,
        hideAndroidBottomNavigationBar: false,
      },
      listCSS: [],
      listSyncJS: [],
      listAsyncJS: [],
    }),
  ],
  define: {
    __OGC_BUILD__: JSON.stringify(buildId()),
    "import.meta.env.VITE_OGC_API_BASE": JSON.stringify(origin),
    "import.meta.env.VITE_PUBLIC_ORIGIN": JSON.stringify(origin),
    "import.meta.env.VITE_ZALO_MINIAPP_ID": JSON.stringify(appId),
    "import.meta.env.VITE_OGC_MINIAPP": JSON.stringify("1"),
  },
  publicDir: false,
  build: {
    outDir: "dist-miniapp",
    emptyOutDir: true,
    rollupOptions: { input: "miniapp.html" },
  },
  server: { host: "127.0.0.1", port: 5182 },
});
