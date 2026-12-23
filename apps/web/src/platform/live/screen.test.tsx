// TM-1 fix: the picked name on the projector closes (click, or the remote clears it) and the
// spin never freezes on a new pulse.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LivePulse, LiveState, LiveView } from "@ogc/contracts";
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

afterEach(() => vi.restoreAllMocks());

describe("projector — picked name", () => {
  it("shows the name, then closes on click and stays closed across pulses", async () => {
    const pick = { learnerId: "l1", name: "Monica", at: new Date().toISOString() };
    const state: LiveState = {
      lesson: 0,
      slide: 0,
      reveal: false,
      blank: false,
      timer: null,
      pick,
      cheer: null,
      ask: null,
    };
    const view = {
      id: "x",
      classId: "k",
      className: "B1",
      centerName: "c",
      sessionId: null,
      startedAt: pick.at,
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
    const pulses: ((p: LivePulse) => void)[] = [];
    vi.spyOn(platformApi, "livePulse").mockImplementation(() => new Promise((r) => pulses.push(r)));
    const sent = vi.spyOn(platformApi, "liveState").mockResolvedValue({ ok: true, version: 2 });
    render(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={["/live/x/screen"]}>
            <Routes>
              <Route path="/live/:id/screen" element={<LiveScreenPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    // the spin lands on the name (another pulse with the same pick must not freeze it)
    await waitFor(() => expect(pulses.length).toBe(1));
    await new Promise((r) => setTimeout(r, 300)); // mid-spin, as the echo of the teacher's own pick
    act(() =>
      pulses.shift()!({
        version: 2,
        state: { ...state, pick: { ...pick } },
        stars: {},
        ended: false,
        tally: null,
      }),
    );
    await new Promise((r) => setTimeout(r, 300));
    await waitFor(() => expect(pulses.length).toBe(1));
    act(() =>
      pulses.shift()!({
        version: 3,
        state: { ...state, pick: { ...pick } },
        stars: {},
        ended: false,
        tally: null,
      }),
    );
    // the spin ends: the dice gives way to the learner's initial and name
    await waitFor(() => expect(screen.queryByText("🎲")).toBeNull(), { timeout: 3000 });
    expect(screen.getByText("M")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Monica"));
    expect(sent).toHaveBeenCalledWith(session, "x", { pick: null });
    await waitFor(() => expect(screen.queryAllByText("Monica")).toHaveLength(0));
  });
});

describe("projector — lesson ended", () => {
  it("offers the way back to Teaching mode and OGC home", async () => {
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
      className: "B1",
      centerName: "c",
      sessionId: null,
      startedAt: "",
      endedAt: "2026-12-23T13:00:00Z",
      course: null,
      lessons: [],
      roster: [],
      state,
      version: 1,
      stars: {},
    } as LiveView;
    vi.spyOn(platformApi, "live").mockResolvedValue(view);
    vi.spyOn(platformApi, "livePulse").mockResolvedValue({
      version: 1,
      state,
      stars: {},
      ended: true,
      tally: null,
    });
    render(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={["/live/x/screen"]}>
            <Routes>
              <Route path="/live/:id/screen" element={<LiveScreenPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(
      await screen.findByRole("link", { name: /Back to Teaching mode|Về Chế độ dạy/ }),
    ).toHaveAttribute("href", "/teach");
    expect(screen.getByRole("link", { name: /OGC home|Về trang chủ OGC/ })).toHaveAttribute(
      "href",
      "/",
    );
  });
});
