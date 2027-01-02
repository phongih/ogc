// PTC-1: parent–teacher conferences — a family picks a time with their child's teacher and books;
// the school sees its conferences with their numbers; a teacher writes a note and sends it.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ConferenceBooking,
  ConferenceDetail,
  ConferencesOverview,
  FamilyConferences,
} from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ConferencePage, ConferencesPage } from "./ConferencesPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Mai",
  role: "guardian" as "guardian" | "teacher" | "staff",
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
vi.mock("../children", () => ({ useChildren: () => ({ kids: [], active: "", loaded: true }) }));
afterEach(() => vi.restoreAllMocks());

const at = (path: string) =>
  render(
    <I18nProvider initial="en">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/conferences" element={<ConferencesPage />} />
            <Route path="/conferences/:id" element={<ConferencePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

const W = { start: "2030-01-20T01:00:00.000Z", end: "2030-01-20T03:00:00.000Z" };
const family: FamilyConferences = {
  conferences: [
    {
      id: "c1",
      name: "PTC Semester 1",
      kind: "parent_teacher",
      state: "open",
      windows: [W],
      note: "Please come 5 minutes early.",
      opensAt: null,
      closesAt: "2030-01-19T10:00:00.000Z",
      maxPerLearner: null,
      bookable: true,
      children: [
        {
          learnerId: "l1",
          name: "Linh",
          teachers: [
            {
              teacherId: "t1",
              name: "Tara",
              what: "English",
              room: "P.201",
              online: true,
              bookingId: null,
              free: [
                { slotId: "s1", start: W.start, end: "2030-01-20T01:15:00.000Z" },
                {
                  slotId: "s2",
                  start: "2030-01-20T01:20:00.000Z",
                  end: "2030-01-20T01:35:00.000Z",
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  bookings: [],
};

const booking: ConferenceBooking = {
  id: "b1",
  conferenceId: "c1",
  conferenceName: "PTC Semester 1",
  kind: "parent_teacher",
  slotId: "s1",
  teacherId: "t1",
  teacherName: "Tara",
  learnerId: "l1",
  learnerName: "Linh",
  homeroom: "7A",
  start: W.start,
  end: "2030-01-20T01:15:00.000Z",
  state: "checked_in",
  mode: "in_person",
  question: "How is her writing?",
  bookedBy: "Mai",
  bookedByRole: "guardian",
  channel: "web",
  room: "P.201",
  meetingUrl: null,
  checkedInAt: "2030-01-20T01:01:00.000Z",
  sharedAt: null,
  entries: [
    {
      id: "e1",
      kind: "note",
      body: "Strong ideas",
      shared: true,
      owner: null,
      dueOn: null,
      doneAt: null,
      authorName: "Tara",
      at: "2030-01-20T01:10:00.000Z",
      mine: true,
    },
  ],
  canCancel: false,
};

describe("Parent–teacher conferences", () => {
  it("a family chooses a time with the child's teacher and books it", async () => {
    session.role = "guardian";
    vi.spyOn(platformApi, "familyConferences").mockResolvedValue(family);
    const write = vi
      .spyOn(platformApi, "conferencesWrite")
      .mockResolvedValue({ ok: true, id: "b1" });
    at("/conferences");
    expect(await screen.findByText("PTC Semester 1")).toBeTruthy();
    expect(screen.getByText("Please come 5 minutes early.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Choose a time" }));
    await userEvent.click(screen.getByRole("button", { name: "08:20" }));
    await userEvent.click(screen.getByLabelText("Online"));
    await userEvent.type(
      screen.getByLabelText("What would you like to talk about? (optional)"),
      "Writing",
    );
    await userEvent.click(screen.getByRole("button", { name: "Book 08:20" }));
    expect(write).toHaveBeenCalledWith(session, "/c1/book", {
      slotId: "s2",
      learnerId: "l1",
      mode: "online",
      question: "Writing",
      channel: "web",
    });
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("the school: conferences with their numbers", async () => {
    session.role = "staff";
    const v: ConferencesOverview = {
      canCreate: true,
      programmes: [{ id: "p1", name: "MYP" }],
      stats: { openNow: 1, slots: 40, booked: 10, filledPct: 25 },
      conferences: [
        {
          id: "c1",
          name: "PTC Semester 1",
          kind: "parent_teacher",
          state: "open",
          windows: [W],
          slotMin: 15,
          bufferMin: 5,
          opensAt: null,
          closesAt: null,
          programmeIds: ["p1"],
          teachers: 4,
          slots: 40,
          booked: 10,
          mine: false,
        },
      ],
    };
    vi.spyOn(platformApi, "conferences").mockResolvedValue(v);
    at("/conferences");
    expect(await screen.findByText("PTC Semester 1")).toBeTruthy();
    expect(screen.getByText("25%")).toBeTruthy();
    expect(screen.getByText("Open for booking")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "+ New conference" }));
    expect(screen.getByLabelText("MYP")).toBeTruthy();
  });

  it("a teacher opens a booking, writes a note and sends the shared ones to the family", async () => {
    session.role = "teacher";
    const d: ConferenceDetail = {
      conference: {
        id: "c1",
        name: "PTC Semester 1",
        kind: "parent_teacher",
        state: "open",
        windows: [W],
        slotMin: 15,
        bufferMin: 5,
        opensAt: null,
        closesAt: null,
        programmeIds: ["p1"],
        teachers: 1,
        slots: 2,
        booked: 1,
        mine: true,
        note: null,
        maxPerLearner: null,
        respectTimetable: true,
        notifyEmail: true,
        invitedAt: null,
        locked: true,
      },
      access: { manage: false, desk: false, teacherId: "t1" },
      teachers: [
        {
          teacherId: "t1",
          name: "Tara",
          room: "P.201",
          meetingUrl: null,
          slots: 2,
          booked: 1,
          blocked: 0,
        },
      ],
      slots: [
        {
          id: "s1",
          teacherId: "t1",
          start: W.start,
          end: booking.end,
          state: "open",
          blockedReason: null,
          source: "generated",
          booking,
        },
        {
          id: "s2",
          teacherId: "t1",
          start: "2030-01-20T01:20:00.000Z",
          end: "2030-01-20T01:35:00.000Z",
          state: "open",
          blockedReason: null,
          source: "generated",
          booking: null,
        },
      ],
      candidates: [],
      programmes: [{ id: "p1", name: "MYP" }],
      analytics: null,
      mail: null,
    };
    vi.spyOn(platformApi, "conference").mockResolvedValue(d);
    const write = vi.spyOn(platformApi, "conferencesWrite").mockResolvedValue({ ok: true });
    at("/conferences/c1");
    // a teacher has their slots and bookings only
    expect(await screen.findByRole("tab", { name: "My conference slots" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Analytics" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /08:00\s*Linh/ }));
    const panel = screen.getByRole("dialog");
    expect(within(panel).getByText("How is her writing?")).toBeTruthy();
    await userEvent.click(within(panel).getByRole("button", { name: "Action item" }));
    await userEvent.type(within(panel).getByLabelText("Write"), "Read every evening");
    await userEvent.click(within(panel).getByLabelText("Share with the family"));
    await userEvent.click(within(panel).getByRole("button", { name: "Add" }));
    expect(write).toHaveBeenCalledWith(session, "/bookings/b1/entries", {
      kind: "action",
      body: "Read every evening",
      shared: true,
      owner: "family",
      dueOn: null,
    });
    await userEvent.click(within(panel).getByRole("button", { name: "Send to the family" }));
    expect(write).toHaveBeenCalledWith(session, "/bookings/b1/share", {});
    await userEvent.click(within(panel).getByRole("button", { name: "Mark met" }));
    expect(write).toHaveBeenCalledWith(session, "/bookings/b1", { action: "complete" });
  });

  it("a manager e-mails the families without a booking (PTC-2)", async () => {
    session.role = "staff";
    const base = {
      id: "c1",
      name: "PTC Semester 1",
      kind: "parent_teacher" as const,
      state: "open" as const,
      windows: [W],
      slotMin: 15,
      bufferMin: 5,
      opensAt: null,
      closesAt: null,
      programmeIds: [],
      teachers: 0,
      slots: 0,
      booked: 0,
      mine: false,
      note: null,
      maxPerLearner: null,
      respectTimetable: true,
      notifyEmail: true,
      invitedAt: null,
      locked: false,
    };
    const d: ConferenceDetail = {
      conference: base,
      access: { manage: true, desk: false, teacherId: null },
      teachers: [],
      slots: [],
      candidates: [],
      programmes: [],
      analytics: {
        learners: 10,
        withBooking: 4,
        byState: { booked: 4, checked_in: 0, completed: 0, no_show: 0, cancelled: 0 },
        byChannel: { web: 4, miniapp: 0, staff: 0 },
        byHomeroom: [],
        notBooked: [],
      },
      mail: { queued: 2, sent: 7, failed: 0, skipped: 1, noAddress: 1, invitesQueued: 2 },
    };
    vi.spyOn(platformApi, "conference").mockResolvedValue(d);
    const write = vi
      .spyOn(platformApi, "conferencesWrite")
      .mockResolvedValue({ ok: true, families: 5, learners: 6 });
    at("/conferences/c1");
    expect(await screen.findByText("E-mail to families")).toBeTruthy();
    expect(screen.getByText("6 students have no booking yet.")).toBeTruthy();
    expect(screen.getByText("No e-mail address: 1")).toBeTruthy();
    vi.spyOn(platformApi, "conferenceInvitePreview").mockResolvedValue({
      blocked: null,
      families: 5,
      learners: 6,
      noParent: 1,
    });
    const press = () =>
      userEvent.click(screen.getByRole("button", { name: "E-mail families without a booking" }));
    // a confirmation first: nothing is queued by the first press
    await press();
    const ask = await screen.findByRole("alertdialog");
    expect(within(ask).getByText("Send invitations to 5 families (6 students) now?")).toBeTruthy();
    await userEvent.click(within(ask).getByRole("button", { name: "Don't send" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(write).not.toHaveBeenCalled();
    await press();
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Send now" }),
    );
    expect(write).toHaveBeenCalledWith(session, "/c1/invite", {});
    expect(await screen.findByText("Invitations queued for 5 families (6 students).")).toBeTruthy();
    // invitations still waiting can be taken back
    expect(screen.getByText("2 invitations are waiting to go out.")).toBeTruthy();
    write.mockResolvedValue({ ok: true, cancelled: 2 });
    await userEvent.click(
      screen.getByRole("button", { name: "Take back invitations not sent yet" }),
    );
    expect(write).toHaveBeenCalledWith(session, "/c1/invite/cancel", {});
    expect(
      await screen.findByText("2 invitations taken back; none of them was sent."),
    ).toBeTruthy();
  });
});
