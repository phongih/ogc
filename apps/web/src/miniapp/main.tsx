// OGC Zalo Mini App entry (OGC-ADR-060): the Platform web app, run inside Zalo. Zalo serves its
// own index (mounting on #app) and lists our files from app-config.json (zmp-vite-plugin); the
// person is already signed in to Zalo, so OGC signs in with Zalo's access token on open.
import { ensureStorage } from "./storageShim";
ensureStorage();

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { getAccessToken } from "zmp-sdk/apis";
import "../design/tokens.css";
import "../index.css";
import { App } from "../platform/App";

const appId = (import.meta.env.VITE_ZALO_MINIAPP_ID as string | undefined) ?? "";
// a center's link code: https://zalo.me/s/<mini app id>/?invite=<code>
const invite = new URLSearchParams(window.location.search).get("invite") ?? undefined;
const basename = window.location.pathname.startsWith(`/zapps/${appId}`) && appId ? `/zapps/${appId}` : undefined;

const el = document.getElementById("app");
if (!el) throw new Error("#app not found");
createRoot(el).render(
  <StrictMode>
    <App
      {...(basename ? { basename } : {})}
      mini={{
        getZaloToken: () => getAccessToken(),
        ...(invite && /^[A-Za-z0-9_-]{16,64}$/.test(invite) ? { invite } : {}),
      }}
    />
  </StrictMode>,
);
