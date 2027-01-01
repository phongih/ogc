// The projector's "All tools": a drawer over the slide — the projector never leaves /screen.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveState, LiveView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { LiveScreenPage } from "../pages/TeachPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Anh Ngữ London",
  principalId: "t",
  displayName: "Johnny",
  role: "teacher" as const,
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
vi.mock("../avatars", () => ({ Avatar: ({ name }: { name: string }) => <span>{name}</span> }));

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

describe("projector — All tools", () => {
  it("opens a drawer over the slide, acts at once or opens a panel, closes on Escape", async () => {
    localStorage.setItem("ogc.lang", "vi");
    const state: LiveState = {
      lesson: 0,
      slide: 0,
      reveal: false,
      blank: false,
      timer: null,
      pick: null,
      cheer: null,
      ask: null,
    };
    const view = {
      id: "x",
      classId: "k",
      className: "A1",
      centerName: "c",
      sessionId: null,
      startedAt: new Date().toISOString(),
      endedAt: null,
      course: null,
      lessons: [],
      roster: [
        { id: "l1", name: "Monica" },
        { id: "l2", name: "Hà My" },
      ],
      state,
      version: 1,
      stars: {},
    } as LiveView;
    vi.spyOn(platformApi, "live").mockResolvedValue(view);
    vi.spyOn(platformApi, "livePulse").mockImplementation(() => new Promise(() => {}));
    const sent = vi.spyOn(platformApi, "liveState").mockResolvedValue({ ok: true, version: 2 });
    const popup = vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={["/live/x/screen"]}>
            <Routes>
              <Route
                path="/live/:id/screen"
                element={
                  <>
                    <LiveScreenPage />
                    <Where />
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    const u = userEvent.setup();
    const open = async () => {
      await u.click(await screen.findByRole("button", { name: /Tất cả công cụ/ }));
      return screen.findByRole("dialog", { name: "Tất cả công cụ" });
    };
    let d = await open();
    // the projector stays on the lesson: no popup, no other page
    expect(popup).not.toHaveBeenCalled();
    expect(screen.getByTestId("where").textContent).toBe("/live/x/screen");
    for (const g of ["Tương tác", "Tiện ích", "Hiển thị"])
      expect(within(d).getByText(g)).toBeTruthy();
    // a toggle acts at once and closes the drawer
    await u.click(within(d).getByRole("button", { name: /Tắt màn chiếu/ }));
    expect(sent).toHaveBeenCalledWith(session, "x", { blank: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // a tool opens its panel in the drawer; the slide stays behind
    d = await open();
    expect(within(d).getByRole("button", { name: /Tắt màn chiếu|Bật màn chiếu/ })).toBeTruthy();
    await u.click(within(d).getByRole("button", { name: /Hẹn giờ/ }));
    d = await screen.findByRole("dialog", { name: "Hẹn giờ" });
    await u.click(within(d).getByRole("button", { name: "1′" }));
    expect(sent).toHaveBeenLastCalledWith(
      session,
      "x",
      expect.objectContaining({ timer: expect.objectContaining({ seconds: 60 }) }),
    );
    // back to the cards: the timer shows as on
    await u.click(within(d).getByRole("button", { name: /Tất cả công cụ/ }));
    d = await screen.findByRole("dialog", { name: "Tất cả công cụ" });
    const timer = within(d).getByRole("button", { name: /Hẹn giờ/ });
    expect(timer.getAttribute("aria-pressed")).toBe("true");
    expect(within(timer).getByText("Đang bật")).toBeTruthy();
    // the phone remote: a QR and a link to /remote, opened only on request
    await u.click(within(d).getByRole("button", { name: /Điều khiển bằng điện thoại/ }));
    d = await screen.findByRole("dialog", { name: "Điều khiển bằng điện thoại" });
    expect(within(d).getByText(/\/live\/x\/remote$/)).toBeTruthy();
    await u.click(within(d).getByRole("button", { name: "Mở trang điều khiển trong tab mới" }));
    expect(popup).toHaveBeenCalledWith("/live/x/remote", "_blank", "noopener");
    // Escape closes; the slide keys do not move the lesson while the drawer is open
    const before = sent.mock.calls.length;
    await u.keyboard("{ArrowRight}");
    expect(sent.mock.calls.length).toBe(before);
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: /Tất cả công cụ/ })).toBe(document.activeElement);
    // pick from the drawer: a learner's name goes to the board
    d = await open();
    await u.click(within(d).getByRole("button", { name: /Gọi tên ngẫu nhiên/ }));
    expect(sent).toHaveBeenLastCalledWith(
      session,
      "x",
      expect.objectContaining({ pick: expect.objectContaining({ name: expect.any(String) }) }),
    );
  });
});
