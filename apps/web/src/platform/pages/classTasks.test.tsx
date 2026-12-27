// CP-3 (owner 27/12): a class's tasks linked to a unit of its plan and to criteria; OGC suggests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassTasksView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ClassTasksTab } from "./classTabs";

const session = vi.hoisted(() => ({
  grant: "g",
  expiresAt: "2099-01-01T00:00:00Z",
  orgId: "o",
  orgName: "Trường Thử",
  principalId: "p",
  displayName: "Ben",
  role: "teacher" as const,
  orgAdmin: false,
}));
vi.mock("../App", () => ({
  useSession: () => ({ session, setSession: () => {} }),
  useSignedIn: () => session,
}));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const view: ClassTasksView = {
  tasks: [
    {
      id: "t1",
      title: "Essay (Criterion A)",
      kind: "summative",
      category: null,
      dueAt: "2099-09-10T05:00:00Z",
      notes: null,
      source: "managebac",
      unitId: null,
      criteria: [],
      suggestion: { unitId: "u1", criteria: ["c1"] },
    },
    {
      id: "t2",
      title: "Quiz",
      kind: "formative",
      category: null,
      dueAt: "2099-09-12T05:00:00Z",
      notes: null,
      source: "ogc",
      unitId: "u1",
      criteria: ["c1"],
      suggestion: null,
    },
  ],
  units: [{ id: "u1", title: "Essays", from: "2099-09-01", to: "2099-09-28" }],
  criteria: [{ id: "c1", code: "A", name: "Analysing" }],
  canEdit: true,
};

const renderTab = () =>
  render(
    <I18nProvider>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <ClassTasksTab classId="k1" />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );

describe("class tasks (CP-3)", () => {
  it("shows each task's unit and criteria, OGC's suggestion, and accepts it", async () => {
    vi.spyOn(platformApi, "classTasks").mockResolvedValue(view);
    const write = vi
      .spyOn(platformApi, "classTaskWrite")
      .mockResolvedValue({ ok: true, linked: 1 });
    renderTab();
    expect(await screen.findByText(/(Suggested|Gợi ý): Essays · A/)).toBeTruthy();
    expect(screen.getByText(/(Criteria|Tiêu chí) A/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: /(Accept 1 suggestions|Nhận 1 gợi ý)/ }),
    );
    expect(write).toHaveBeenCalledWith(session, "k1", "/accept", {});
  });

  it("adds a task of the class with its unit and criteria", async () => {
    vi.spyOn(platformApi, "classTasks").mockResolvedValue(view);
    const write = vi.spyOn(platformApi, "classTaskWrite").mockResolvedValue({ ok: true, id: "t3" });
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: /^\+ Task$/ }));
    await userEvent.type(
      screen.getByRole("textbox", { name: /(Task title|Tên task)/ }),
      "Lab report",
    );
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /^Unit$/ }), "u1");
    await userEvent.click(screen.getByRole("button", { name: /A · Analysing/ }));
    await userEvent.click(screen.getByRole("button", { name: /(Add the task|Thêm task)/ }));
    expect(write).toHaveBeenCalledWith(session, "k1", "", {
      title: "Lab report",
      kind: "formative",
      dueAt: null,
      unitId: "u1",
      criteria: ["c1"],
    });
  });
});
