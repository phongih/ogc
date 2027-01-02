// Owner 02/01/2027: a parent's mobile — typed when adding the parent, or added / changed / removed
// on the parent's card by the org admin.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi, type MembersView } from "../client";
import { MembersPage } from "./MembersPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Admin",
  role: "staff" as const,
  orgAdmin: true,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => vi.restoreAllMocks());

const view: MembersView = {
  centers: [{ id: "c1", name: "Campus" }],
  members: [
    {
      id: "lrn-1",
      name: "Học sinh Demo",
      role: "learner",
      email: null,
      signIn: "none",
      classes: [],
    },
    {
      id: "gdn-1",
      name: "Phụ huynh kiểm duyệt 1",
      role: "guardian",
      email: "zalo-review-1@example.test",
      signIn: "invited",
      classes: [],
      children: [{ learner: "lrn-1", name: "Học sinh Demo", verified: true }],
    },
  ],
  classes: [],
  requests: [],
};

const page = () =>
  render(
    <I18nProvider initial="en">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <MembersPage />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("parents' mobile numbers", () => {
  it("the add form takes a parent's mobile; IIOS gets the rest", async () => {
    vi.spyOn(platformApi, "members").mockResolvedValue(view);
    const add = vi
      .spyOn(platformApi, "directoryChange")
      .mockResolvedValue({ ok: true, requestId: "r1", id: "gdn-2" });
    page();
    await userEvent.click(await screen.findByRole("button", { name: /Add a member/ }));
    const form = screen.getByRole("heading", { name: "Add a member" }).closest("section")!;
    await userEvent.selectOptions(within(form).getByLabelText("Role"), "guardian");
    await userEvent.type(within(form).getByLabelText("Full name"), "Phụ huynh kiểm duyệt 2");
    await userEvent.type(
      within(form).getByLabelText("Sign-in e-mail"),
      "zalo-review-2@example.test",
    );
    await userEvent.type(within(form).getByLabelText("Mobile (optional)"), "0912 345 678");
    await userEvent.click(within(form).getByLabelText("Học sinh Demo"));
    await userEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(add).toHaveBeenCalledWith(session, "add_person", {
      role: "guardian",
      name: "Phụ huynh kiểm duyệt 2",
      email: "zalo-review-2@example.test",
      learners: ["lrn-1"],
      phone: "0912 345 678",
    });
  });

  it("the org admin adds a number on the parent's card", async () => {
    vi.spyOn(platformApi, "members").mockResolvedValue(view);
    const set = vi
      .spyOn(platformApi, "setGuardianPhone")
      .mockResolvedValue({ ok: true, phoneMasked: "•••• 678" });
    page();
    const card = (await screen.findByRole("heading", { name: "Phụ huynh kiểm duyệt 1" })).closest(
      "section",
    )!;
    await userEvent.click(within(card).getByRole("button", { name: "+ Add a mobile number" }));
    await userEvent.type(within(card).getByLabelText("Mobile"), "0912345678");
    await userEvent.click(within(card).getByRole("button", { name: "Save" }));
    expect(set).toHaveBeenCalledWith(session, "gdn-1", "0912345678");
  });
});
