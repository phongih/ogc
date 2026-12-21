// OGC-ADR-060: what the Platform app needs to know when it runs as the Zalo Mini App. The Mini App
// entry (src/miniapp/main.tsx) provides it; the web build never imports Zalo's SDK.
import { createContext, useContext } from "react";

export interface MiniAppHost {
  /** Zalo's access token for the person who opened the Mini App (zmp-sdk getAccessToken). */
  getZaloToken(): Promise<string>;
  /** A center's link code, when the Mini App was opened from an invitation link. */
  invite?: string;
}

export const MiniAppCtx = createContext<MiniAppHost | null>(null);
export const useMiniApp = () => useContext(MiniAppCtx);

/** Where people open OGC on the web: links (invitations) must point there, not at the Mini App host. */
export const publicOrigin = (): string =>
  (import.meta.env.VITE_PUBLIC_ORIGIN as string | undefined) || window.location.origin;
