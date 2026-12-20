// PWA (owner 20/12): the install offer appears when the browser offers installing, installs on
// "Cài đặt", and "Để sau" hides it for 14 days.
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { InstallPrompt } from "./InstallPrompt";
import { setupPwa, snooze, snoozed } from "./install";

function offer() {
  const e = new Event("beforeinstallprompt") as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  const prompt = vi.fn(async () => {});
  Object.assign(e, { prompt, userChoice: Promise.resolve({ outcome: "accepted" }) });
  act(() => {
    window.dispatchEvent(e);
  });
  return prompt;
}
const renderIt = () =>
  render(
    <I18nProvider>
      <InstallPrompt />
    </I18nProvider>,
  );

describe("install offer", () => {
  beforeAll(() => setupPwa());
  beforeEach(() => localStorage.clear());

  it("hidden until the browser offers installing; then installs on Cài đặt", async () => {
    renderIt();
    expect(screen.queryByRole("dialog", { name: "Cài OGC" })).toBeNull();
    const prompt = offer();
    expect(await screen.findByRole("dialog", { name: "Cài OGC" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cài đặt" }));
    expect(prompt).toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Cài OGC" })).toBeNull();
  });

  it("Để sau hides it for 14 days", async () => {
    renderIt();
    offer();
    await userEvent.click(await screen.findByRole("button", { name: "Để sau" }));
    expect(screen.queryByRole("dialog", { name: "Cài OGC" })).toBeNull();
    expect(snoozed()).toBe(true);
    snooze(Date.now() - 15 * 24 * 3600 * 1000);
    expect(snoozed()).toBe(false);
  });
});
