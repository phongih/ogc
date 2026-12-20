// Appearance (owner 20/12): presets, which background wins, and the picker saving to the account.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { VI } from "../../i18n/vi";
import { platformApi } from "../client";
import { AppearanceDialog } from "./AppearanceDialog";
import { backgroundCss, effectiveBackground, layerFor, PRESETS } from "./presets";

const session = {
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Anh Ngữ London",
  principalId: "p",
  displayName: "Monica",
  role: "learner" as const,
  orgAdmin: false,
};

describe("presets", () => {
  it("every preset has a light and a dark background, an id the API accepts and a Vietnamese name", () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      expect(p.id).toMatch(/^[a-z0-9-]{1,40}$/);
      expect(p.light.length).toBeGreaterThan(3);
      expect(p.dark.length).toBeGreaterThan(3);
      expect(VI[p.label], p.label).toBeTruthy();
    }
  });
  it("the member's choice wins over the center's; unknown presets fall back to the default", () => {
    expect(effectiveBackground({ kind: "preset", id: "sky" }, null)).toEqual({ kind: "preset", id: "sky" });
    expect(effectiveBackground({ kind: "preset", id: "sky" }, { kind: "preset", id: "dusk" })).toEqual({ kind: "preset", id: "dusk" });
    expect(backgroundCss({ kind: "preset", id: "sky" }, false)).toBe("#eaf2ff");
    expect(backgroundCss({ kind: "preset", id: "sky" }, true)).toBe("#0b1530");
    expect(backgroundCss({ kind: "preset", id: "gone" }, false)).toBeUndefined();
    expect(backgroundCss({ kind: "image", imageId: "x" }, false, "blob:1")).toContain('url("blob:1")');
    expect(backgroundCss(null, false)).toBeUndefined();
  });
});

describe("moving backgrounds", () => {
  it("an animated preset keeps its animation (paused by the layer when not moving)", () => {
    expect(layerFor({ kind: "preset", id: "anim-aurora" }, { dark: false, moving: false })).toMatchObject({ animation: "ogc-anim-aurora" });
  });
  it("a video preset plays only when moving; otherwise its poster is shown", () => {
    expect(layerFor({ kind: "preset", id: "video-bokeh" }, { dark: false, moving: true })?.video).toEqual({
      src: "/backgrounds/bokeh.mp4",
      poster: "/backgrounds/bokeh.jpg",
    });
    const still = layerFor({ kind: "preset", id: "video-bokeh" }, { dark: true, moving: false });
    expect(still?.video).toBeUndefined();
    expect(still?.css).toContain("/backgrounds/bokeh.jpg");
  });
  it("an uploaded video plays from its object URL when moving; still = its poster", () => {
    const bg = { kind: "video" as const, videoId: "v1" };
    expect(layerFor(bg, { dark: false, moving: true, videoUrl: "blob:v", mediaUrl: "blob:p" })?.video).toEqual({ src: "blob:v", poster: "blob:p" });
    expect(layerFor(bg, { dark: false, moving: false, mediaUrl: "blob:p" })?.css).toContain('url("blob:p")');
  });
});

describe("AppearanceDialog", () => {
  afterEach(() => vi.restoreAllMocks());
  it("saves a picked background and theme to the member's account; no center option for a learner", async () => {
    const mine = vi.spyOn(platformApi, "setMyAppearance").mockResolvedValue(undefined);
    const org = vi.spyOn(platformApi, "setOrgBackground").mockResolvedValue(undefined);
    render(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <AppearanceDialog session={session} onClose={() => {}} />
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(screen.getByRole("dialog", { name: "Hình nền & giao diện" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Áp dụng cho" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Bình minh" }));
    expect(mine).toHaveBeenCalledWith(session, { background: { kind: "preset", id: "dawn" } });
    await userEvent.click(screen.getByRole("radio", { name: "Tối" }));
    expect(mine).toHaveBeenLastCalledWith(session, { theme: "dark" });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    await userEvent.click(screen.getByRole("radio", { name: "Luôn đứng yên" }));
    expect(mine).toHaveBeenLastCalledWith(session, { motion: "off" });
    expect(screen.getByRole("button", { name: "Đốm sáng" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cực quang trôi" })).toBeInTheDocument();
    expect(org).not.toHaveBeenCalled();
  });
});
