// K12-4b: conduct — a teacher records a concern (school only by default), rates a GDPT homeroom;
// a guardian sees the ratings and the shared records.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ConductPage } from "./ConductPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Ben",
  role: "teacher" as "teacher" | "guardian",
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
vi.mock("../children", () => ({ useChildren: () => ({ kids: [], active: "", loaded: true }) }));
afterEach(() => vi.restoreAllMocks());

const mount = () =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <ConductPage />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("Conduct", () => {
  it("a teacher records a concern for a learner and rates a GDPT homeroom", async () => {
    session.role = "teacher";
    vi.spyOn(platformApi, "conduct").mockResolvedValue({
      records: [],
      homerooms: [{ id: "h1", name: "6A1", gdpt: true }],
      children: [],
    });
    vi.spyOn(platformApi, "contactLearners").mockResolvedValue([{ id: "l1", name: "Linh" }]);
    vi.spyOn(platformApi, "conductLearner").mockResolvedValue({
      learner: { id: "l1", name: "Linh", homeroom: "6A1" },
      family: false,
      canWrite: true,
      records: [],
      ratings: [],
    });
    vi.spyOn(platformApi, "conductRatings").mockResolvedValue({
      homeroom: { id: "h1", name: "6A1" },
      gdpt: true,
      terms: [{ id: "t1", label: "Học kỳ 1" }],
      term: null,
      learners: [{ id: "l1", name: "Linh", rating: null, comment: null }],
    });
    const write = vi.spyOn(platformApi, "conductWrite").mockResolvedValue({ ok: true, saved: 1 });
    mount();
    await userEvent.type(await screen.findByPlaceholderText(/(Type a name|Gõ tên)/), "Li");
    await userEvent.click(await screen.findByRole("button", { name: "Linh" }));
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: /^(Kind|Loại)$/ }),
      "concern",
    );
    // a concern is not shared by default
    expect(
      (
        screen.getByRole("checkbox", {
          name: /(Share with the family|Chia sẻ với gia đình)/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /^(Category|Nhóm)$/ }),
      "Punctuality",
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: /^(What happened|Sự việc)$/ }),
      "Late three times",
    );
    await userEvent.click(screen.getByRole("button", { name: /(Save the record|Lưu ghi nhận)/ }));
    expect(write).toHaveBeenCalledWith(session, "/learners/l1/records", {
      kind: "concern",
      category: "Punctuality",
      onDate: expect.any(String),
      body: "Late three times",
      shared: false,
    });
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /^(Homeroom|Lớp chủ nhiệm)$/ }),
      "h1",
    );
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: /Linh/ }), "tot");
    await userEvent.click(screen.getByRole("button", { name: /(Save the ratings|Lưu xếp loại)/ }));
    expect(write).toHaveBeenLastCalledWith(session, "/ratings", {
      homeroomId: "h1",
      term: null,
      rows: [{ learnerId: "l1", rating: "tot" }],
    });
  });

  it("a guardian sees the child's ratings and the shared records", async () => {
    session.role = "guardian";
    vi.spyOn(platformApi, "conduct").mockResolvedValue({
      records: [],
      homerooms: [],
      children: [{ id: "l1", name: "Linh" }],
    });
    vi.spyOn(platformApi, "conductLearner").mockResolvedValue({
      learner: { id: "l1", name: "Linh", homeroom: "6A1" },
      family: true,
      canWrite: false,
      records: [
        {
          id: "r1",
          learnerId: "l1",
          learnerName: "Linh",
          kind: "profile",
          category: "Caring",
          onDate: "2026-12-21",
          body: "Looked after the class plant",
          followUp: null,
          state: null,
          shared: true,
          authorName: "Ben",
          mine: false,
          createdAt: "2026-12-21T02:00:00Z",
        },
      ],
      ratings: [
        { term: "t1", termLabel: "Học kỳ 1 · 2026-2027", rating: "tot", comment: "Polite" },
      ],
    });
    mount();
    expect(await screen.findByText("Looked after the class plant")).toBeTruthy();
    expect(screen.getByText(/^(Good \(Tốt\)|Tốt)$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /(Save the record|Lưu ghi nhận)/ })).toBeNull();
  });
});
