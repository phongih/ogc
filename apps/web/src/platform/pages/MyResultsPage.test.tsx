// K12-3b: a learner's published results, by criterion name, grade and points, with the comment.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { MyResultsPage } from "./MyResultsPage";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Linh",
  role: "learner" as const,
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
vi.mock("../children", () => ({ useChildren: () => ({ kids: [], active: "", loaded: true }) }));
afterEach(() => vi.restoreAllMocks());

describe("My results", () => {
  it("shows the published results with their levels, grade and comment", async () => {
    vi.spyOn(platformApi, "myResults").mockResolvedValue({
      learners: [
        {
          id: "l1",
          name: "Linh",
          results: [
            {
              taskId: "t1",
              title: "Inquiry journal",
              kind: "summative",
              className: "PYP 5A",
              subject: "Unit of Inquiry",
              dueAt: null,
              publishedAt: "2027-01-10T00:00:00Z",
              status: "graded",
              levels: [{ code: "S1", name: "Research", label: "Demonstrating" }],
              points: 35,
              maxPoints: 40,
              mark: "7",
              comment: "Careful sources",
            },
          ],
        },
      ],
    });
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <MyResultsPage />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(await screen.findByText("Inquiry journal")).toBeTruthy();
    expect(screen.getByText("Demonstrating")).toBeTruthy();
    expect(screen.getByText("Careful sources")).toBeTruthy();
    expect(screen.getByText(/35\/40/)).toBeTruthy();
  });
});
