// K12-4a: the contact book — a guardian reads the school's note (marked seen), replies, asks a
// teacher to meet; a homeroom teacher writes the day's notes for the homeroom on one screen.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContactBookView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ContactBookLearnerPage, ContactBookPage } from "./ContactBookPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Mai",
  role: "guardian" as "guardian" | "teacher",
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
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/contact-book" element={<ContactBookPage />} />
            <Route path="/contact-book/:learnerId" element={<ContactBookLearnerPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

const book: ContactBookView = {
  learner: { id: "l1", name: "Linh", homeroom: "6A" },
  threads: [
    {
      entry: {
        id: "e1",
        kind: "note",
        parentId: null,
        authorName: "Ben",
        authorRole: "teacher",
        mine: false,
        body: "Please bring the lab book",
        onDate: null,
        at: "2026-12-23T02:00:00Z",
        seen: false,
        unread: true,
      },
      replies: [],
    },
  ],
  meetings: [],
  family: true,
  meTeacherId: null,
  teachers: [{ id: "t1", name: "Ben", what: "Science" }],
};

describe("Contact book", () => {
  it("a guardian: the note is marked seen, a reply, a meeting asked of the teacher", async () => {
    session.role = "guardian";
    vi.spyOn(platformApi, "contactBook").mockResolvedValue(book);
    vi.spyOn(platformApi, "contactInbox").mockResolvedValue({ learners: [], homerooms: [] });
    const write = vi.spyOn(platformApi, "contactWrite").mockResolvedValue({ ok: true });
    at("/contact-book/l1");
    expect(await screen.findByText("Please bring the lab book")).toBeTruthy();
    expect(write).toHaveBeenCalledWith(session, "/l1/seen", {});
    await userEvent.type(screen.getByRole("textbox", { name: /^(Reply|Trả lời)$/ }), "Will do");
    await userEvent.click(screen.getByRole("button", { name: /^(Reply|Trả lời)$/ }));
    expect(write).toHaveBeenCalledWith(session, "/l1/entries", { body: "Will do", parentId: "e1" });
    await userEvent.click(
      screen.getByRole("button", { name: /(Ask a teacher to meet|Xin gặp giáo viên)/ }),
    );
    await userEvent.type(screen.getByRole("textbox", { name: /^(Topic|Nội dung)$/ }), "Progress");
    const time = screen.getByLabelText(/(Time 1|Giờ 1)/) as HTMLInputElement;
    await userEvent.type(time, "2027-01-05T15:30");
    await userEvent.click(screen.getByRole("button", { name: /(Send the request|Gửi đề nghị)/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/l1/meetings", {
      teacherId: "t1",
      topic: "Progress",
      options: ["2027-01-05T08:30:00.000Z"],
    });
  });

  it("a homeroom teacher writes the day's notes for the homeroom", async () => {
    session.role = "teacher";
    vi.spyOn(platformApi, "contactInbox").mockResolvedValue({
      learners: [],
      homerooms: [{ id: "h1", name: "6A" }],
    });
    vi.spyOn(platformApi, "contactDaily").mockResolvedValue({
      homeroom: { id: "h1", name: "6A" },
      date: "2026-12-23",
      learners: [
        { id: "l1", name: "Linh", note: null, seen: false },
        { id: "l2", name: "Minh", note: "Tired", seen: true },
      ],
    });
    const write = vi.spyOn(platformApi, "contactWrite").mockResolvedValue({ ok: true, saved: 1 });
    at("/contact-book");
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: /(Homeroom|Lớp chủ nhiệm)/ }),
      "h1",
    );
    await userEvent.type(await screen.findByRole("textbox", { name: /Linh/ }), "Good day");
    expect(screen.getByText(/^(Seen|Đã xem)$/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: /(Save the daily notes|Lưu ghi chú hằng ngày)/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "/daily", {
      homeroomId: "h1",
      date: expect.any(String),
      notes: [{ learnerId: "l1", body: "Good day" }],
    });
  });
});
