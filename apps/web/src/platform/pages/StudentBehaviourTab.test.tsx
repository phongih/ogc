// SP-4a: Student Profile › Behaviour — group tiles, types, the notes filtered by group.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudentBehaviour } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { StudentBehaviourTab } from "./StudentBehaviourTab";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const g = (o: Partial<Record<string, number>> = {}) => ({
  attendance: 0,
  learning: 0,
  conduct: 0,
  recognition: 0,
  records: 0,
  ...o,
});
const note = (
  id: string,
  type: string,
  group: StudentBehaviour["notes"][number]["group"],
  over: Partial<StudentBehaviour["notes"][number]> = {},
): StudentBehaviour["notes"][number] => ({
  id,
  source: "managebac",
  type,
  group,
  at: "2026-12-16T07:55:00Z",
  details: null,
  nextStep: null,
  nextStepOn: null,
  followUp: false,
  toParents: true,
  toStudent: false,
  author: null,
  state: null,
  ...over,
});
const data: StudentBehaviour = {
  range: "year",
  since: "2026-08-10",
  groups: g({ learning: 1, recognition: 1, records: 1 }),
  total: 3,
  last30: 1,
  followUps: 1,
  months: [
    { month: "2026-09", groups: g({ learning: 1, recognition: 1 }) },
    { month: "2026-12", groups: g({ records: 1 }) },
  ],
  types: [
    { label: "Communication to parents", group: "records", n: 1 },
    { label: "Participation", group: "learning", n: 1 },
    { label: "Acknowledgement and recognition", group: "recognition", n: 1 },
  ],
  notes: [
    note("mb:1", "Communication to parents", "records", {
      details: "Email notification sent home",
      nextStep: "Parent meeting",
      followUp: true,
    }),
    note("mb:2", "Participation", "learning", { at: "2026-09-29T04:20:00Z" }),
    note("mb:3", "Acknowledgement and recognition", "recognition", {
      at: "2026-09-29T01:35:00Z",
      toStudent: true,
    }),
  ],
  canAdd: true,
};

describe("StudentBehaviourTab", () => {
  it("shows the groups, the types and filters the notes", async () => {
    vi.spyOn(platformApi, "studentBehaviour").mockResolvedValue(data);
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider>
          <MemoryRouter>
            <StudentBehaviourTab learnerId="l1" />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Email notification sent home")).toBeTruthy();
    expect(screen.getByText(/Parent meeting/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "+ Thêm ghi nhận" }).getAttribute("href")).toBe(
      "/conduct",
    );
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Học tập" }));
    expect(screen.queryByText("Email notification sent home")).toBeNull();
    expect(screen.getAllByText("Participation").length).toBeGreaterThan(0);
  });
});
