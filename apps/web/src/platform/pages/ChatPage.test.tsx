// CH-1: staff chat — the list, a conversation, sending, an announcement from a template, "I have
// read this".
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatList, ChatThreadView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ChatPage } from "./ChatPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p-olivia",
  displayName: "Olivia",
  role: "staff" as const,
  orgAdmin: true,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => vi.restoreAllMocks());

const channel = {
  id: "c1",
  kind: "channel" as const,
  title: "Toàn trường",
  about: null,
  audience: { all: true, programmes: [], roles: [] },
  postPolicy: "posters" as const,
  readers: 12,
  canPost: true,
  canManage: true,
  unread: 0,
  lastAt: "2027-01-05T02:00:00.000Z",
  last: { author: "Olivia", preview: "Lịch họp", announcement: true },
  archived: false,
};
const direct = {
  ...channel,
  id: "d1",
  kind: "direct" as const,
  title: "Ben",
  audience: null,
  postPolicy: "all" as const,
  readers: 2,
  canManage: false,
  unread: 2,
  last: { author: "Ben", preview: "Chào chị", announcement: false },
};
const list: ChatList = {
  me: { pid: "p-olivia", name: "Olivia" },
  threads: [direct, channel],
  unread: 2,
  canMakeChannel: true,
  programmes: [],
  roles: [],
  pulse: 7,
  files: true,
  digest: true,
};
const view = (id: string): ChatThreadView =>
  id === "d1"
    ? {
        thread: { ...direct, members: [], lastReadSeq: 0 },
        hasMore: false,
        messages: [
          {
            id: "m1",
            seq: 1,
            authorPid: "p-ben",
            authorName: "Ben",
            mine: false,
            kind: "text",
            body: "Chào chị, xem https://example.test/plan",
            blocks: null,
            confirm: false,
            confirmed: false,
            confirmedCount: null,
            at: "2027-01-05T01:00:00.000Z",
            editedAt: null,
            deleted: false,
            files: [],
            record: null,
          },
        ],
      }
    : {
        thread: {
          ...channel,
          members: [{ pid: "p-olivia", name: "Olivia", role: "poster" }],
          lastReadSeq: 3,
        },
        hasMore: false,
        messages: [
          {
            id: "a1",
            seq: 3,
            authorPid: "p-sam",
            authorName: "Sam",
            mine: false,
            kind: "announcement",
            body: "Lịch họp",
            blocks: [
              { type: "heading", text: "Lịch họp tổ" },
              { type: "callout", tone: "date", title: "Thứ Năm", text: "15:30" },
            ],
            confirm: true,
            confirmed: false,
            confirmedCount: 4,
            at: "2027-01-05T02:00:00.000Z",
            editedAt: null,
            deleted: false,
            files: [],
            record: null,
          },
        ],
      };

const page = (path = "/chat") =>
  render(
    <I18nProvider initial="en">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/chat" element={<ChatPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("staff chat", () => {
  it("opens a conversation, marks it read and sends a message", async () => {
    vi.spyOn(platformApi, "chat").mockResolvedValue(list);
    vi.spyOn(platformApi, "chatPulse").mockImplementation(() => new Promise(() => {}));
    vi.spyOn(platformApi, "chatThread").mockImplementation(async (_s, id) => view(id));
    const read = vi.spyOn(platformApi, "chatRead").mockResolvedValue({ ok: true });
    const write = vi
      .spyOn(platformApi, "chatWrite")
      .mockResolvedValue({ ok: true, id: "m2", seq: 2 });
    page();
    await userEvent.click(await screen.findByRole("button", { name: /Ben/ }));
    expect(await screen.findByRole("link", { name: "https://example.test/plan" })).toBeTruthy();
    expect(read).toHaveBeenCalledWith(session, "d1", 1);
    await userEvent.type(screen.getByLabelText("Message"), "Vâng, em xem rồi{Enter}");
    expect(write).toHaveBeenCalledWith(session, "/threads/d1/messages", {
      body: "Vâng, em xem rồi",
    });
  });

  it("an announcement from a template asks to confirm; readers confirm", async () => {
    vi.spyOn(platformApi, "chat").mockResolvedValue(list);
    vi.spyOn(platformApi, "chatPulse").mockImplementation(() => new Promise(() => {}));
    vi.spyOn(platformApi, "chatThread").mockImplementation(async (_s, id) => view(id));
    vi.spyOn(platformApi, "chatRead").mockResolvedValue({ ok: true });
    const write = vi.spyOn(platformApi, "chatWrite").mockResolvedValue({ ok: true });
    page("/chat?t=c1");
    expect(await screen.findByRole("heading", { name: "Lịch họp tổ" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "4 of 11 confirmed" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "I have read this" }));
    expect(write).toHaveBeenCalledWith(session, "/messages/a1/confirm", {});
    await userEvent.click(screen.getByRole("button", { name: /New announcement/ }));
    const dlg = screen.getByRole("dialog");
    await userEvent.click(within(dlg).getByRole("button", { name: "Meeting or event" }));
    // a template turns read confirmation on, and template text in [brackets] blocks posting
    const box = within(dlg).getByLabelText("Require read confirmation") as HTMLInputElement;
    expect(box.checked).toBe(true);
    const postBtn = within(dlg).getByRole("button", { name: "Post" }) as HTMLButtonElement;
    expect(postBtn.disabled).toBe(true);
    expect(within(dlg).getByText(/square brackets/)).toBeTruthy();
    const fill = async (el: HTMLElement, v: string) => {
      await userEvent.clear(el);
      await userEvent.type(el, v);
    };
    await fill(within(dlg).getByLabelText("Heading"), "Họp tổ");
    await fill(within(dlg).getByLabelText("Box title"), "Thứ Năm 07/01");
    await fill(within(dlg).getByLabelText("Box text"), "15:30 · Phòng 201");
    await fill(within(dlg).getAllByLabelText("Text")[0]!, "Nội dung: kế hoạch tuần");
    expect(postBtn.disabled).toBe(false);
    // turning confirmation off removes the "please confirm" line; on again keeps the blocks
    expect(within(dlg).getAllByLabelText("Text")).toHaveLength(2);
    await userEvent.click(box);
    expect(within(dlg).getAllByLabelText("Text")).toHaveLength(1);
    await userEvent.click(box);
    await userEvent.click(postBtn);
    const [, path, body] = write.mock.calls.at(-1)!;
    expect(path).toBe("/threads/c1/messages");
    expect(body).toMatchObject({
      announcement: { confirm: true, blocks: expect.arrayContaining([{ type: "divider" }]) },
    });
    expect(JSON.stringify(body)).not.toContain('"key"');
  });

  it("CH-1b: attaches a file and sends it in chunks; the e-mail summary switch", async () => {
    vi.spyOn(platformApi, "chat").mockResolvedValue(list);
    vi.spyOn(platformApi, "chatPulse").mockImplementation(() => new Promise(() => {}));
    vi.spyOn(platformApi, "chatThread").mockImplementation(async (_s, id) => {
      const v = view(id);
      v.messages[0]!.files = [
        {
          id: "f9",
          kind: "file",
          name: "Rubric.pdf",
          mime: "application/pdf",
          size: 2048,
          state: "ready",
          received: 2048,
        },
      ];
      return v;
    });
    vi.spyOn(platformApi, "chatRead").mockResolvedValue({ ok: true });
    vi.spyOn(platformApi, "chatFileLink").mockResolvedValue("/v1/public/portfolio/chat/x");
    const write = vi.spyOn(platformApi, "chatWrite").mockImplementation(async (_s, path) =>
      path.endsWith("/messages")
        ? {
            ok: true,
            id: "m2",
            seq: 2,
            uploads: [{ id: "u1", name: "plan.pdf", size: 5 }],
            chunk: 4,
          }
        : { ok: true },
    );
    const chunk = vi
      .spyOn(platformApi, "chatChunk")
      .mockResolvedValue({ ok: true, received: 5, done: true });
    page("/chat?t=d1");
    // a received file opens by its link
    const chip = await screen.findByRole("link", { name: /Rubric\.pdf/ });
    expect(chip.getAttribute("href")).toBe("/v1/public/portfolio/chat/x");
    // attach, then send a file without words
    const file = new File(["hello"], "plan.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByTestId("chat-files"), file);
    expect(
      within(screen.getByRole("list", { name: "Files to send" })).getByText("plan.pdf"),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chunk).toHaveBeenCalled());
    expect(write).toHaveBeenCalledWith(session, "/threads/d1/messages", {
      files: [{ name: "plan.pdf", mime: "application/pdf", size: 5 }],
    });
    expect(chunk.mock.calls[0]!.slice(1, 3)).toEqual(["u1", 0]);
    // the daily e-mail summary: off
    await userEvent.click(screen.getByLabelText(/E-mail me a summary/));
    expect(write).toHaveBeenCalledWith(session, "/digest", { on: false });
  });

  it("CH-2: slash commands open the forms; a poll and an action card act", async () => {
    vi.spyOn(platformApi, "chat").mockResolvedValue(list);
    vi.spyOn(platformApi, "chatPulse").mockImplementation(() => new Promise(() => {}));
    vi.spyOn(platformApi, "chatRead").mockResolvedValue({ ok: true });
    vi.spyOn(platformApi, "chatThread").mockImplementation(async (_s, id) => {
      const v = view(id);
      v.thread.members = [
        { pid: "p-olivia", name: "Olivia", role: "member" },
        { pid: "p-ben", name: "Ben", role: "member" },
      ];
      const base = v.messages[0]!;
      v.messages = [
        {
          ...base,
          id: "r1",
          kind: "poll",
          body: "📊 Bình chọn: Ngày dã ngoại",
          record: {
            kind: "poll",
            id: "p1",
            question: "Ngày dã ngoại",
            options: [
              { text: "Thứ Sáu", votes: null, voters: null },
              { text: "Thứ Bảy", votes: null, voters: null },
            ],
            multi: false,
            anonymous: true,
            hideResults: true,
            closesAt: null,
            closed: false,
            mine: [],
            voted: 3,
            showResults: false,
            canClose: false,
          },
        },
        {
          ...base,
          id: "r2",
          seq: 2,
          kind: "action",
          body: "✅ Việc: Nộp rubric",
          record: {
            kind: "action",
            id: "a1",
            title: "Nộp rubric",
            detail: null,
            assignee: { pid: "p-olivia", name: "Olivia" },
            creator: { pid: "p-ben", name: "Ben" },
            dueOn: "2027-01-04",
            priority: "high",
            status: "not_started",
            blockedReason: null,
            overdue: true,
            canEdit: true,
            decision: null,
            meeting: null,
          },
        },
      ];
      return v;
    });
    const write = vi.spyOn(platformApi, "chatWrite").mockResolvedValue({ ok: true });
    page("/chat?t=d1");
    expect((await screen.findAllByText("Ngày dã ngoại")).length).toBeGreaterThan(0);
    expect(screen.getByText("3 voted")).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Thứ Bảy" }));
    await userEvent.click(screen.getByRole("button", { name: "Vote" }));
    expect(write).toHaveBeenCalledWith(session, "/polls/p1", { action: "vote", choices: [1] });
    expect(screen.getByText(/late, due 04\/01/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Mark done" }));
    expect(write).toHaveBeenCalledWith(session, "/actions/a1", { status: "done" });
    // "/action Nộp kế hoạch" + Enter: the action form, with its title
    const box = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "/act");
    expect(screen.getByRole("menuitem", { name: /Action/ })).toBeTruthy();
    await userEvent.type(box, "ion Nộp kế hoạch{Enter}");
    const dlg = screen.getByRole("dialog");
    expect(
      (within(dlg).getByRole("textbox", { name: "What needs doing" }) as HTMLInputElement).value,
    ).toBe("Nộp kế hoạch");
    await userEvent.selectOptions(
      within(dlg).getByRole("combobox", { name: "Who does it" }),
      "p-ben",
    );
    await userEvent.click(within(dlg).getByRole("button", { name: "Post" }));
    expect(write).toHaveBeenCalledWith(session, "/threads/d1/actions", {
      title: "Nộp kế hoạch",
      assignee: "p-ben",
      priority: "medium",
    });
  });
});
