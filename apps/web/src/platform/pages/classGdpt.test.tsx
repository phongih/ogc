// HB-1: a GDPT class's gradebook — the tab replaces term grades and ATL; ĐTBmhk as typed; finalise.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassGradebook, GdptClassMarks } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { ClassGradebookTab } from "./classGradebook";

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

const marks: GdptClassMarks = {
  gdpt: true,
  classId: "k1",
  subject: "Toán",
  assess: "score",
  txCount: 2,
  semesters: [
    { id: "s1", label: "Học kỳ 1", from: "2026-09-05", to: "2027-01-15" },
    { id: "s2", label: "Học kỳ 2", from: "2027-01-18", to: "2027-05-31" },
  ],
  semester: { id: "s1", label: "Học kỳ 1", from: "2026-09-05", to: "2027-01-15" },
  rows: [
    {
      learnerId: "l1",
      name: "Học sinh A",
      tx: ["8"],
      gk: "7.5",
      ck: null,
      comment: null,
      state: "draft",
      avg: null,
      pass: null,
      year: null,
    },
    {
      learnerId: "l2",
      name: "Học sinh B",
      tx: ["9", "9"],
      gk: "9",
      ck: "9",
      comment: null,
      state: "final",
      avg: 9,
      pass: null,
      year: { assess: "score", avg: 8.8 },
    },
  ],
  canMode: false,
};

describe("ClassGradebookTab on a GDPT class", () => {
  it("shows the GDPT gradebook, computes ĐTBmhk as typed and finalises the open rows", async () => {
    vi.spyOn(platformApi, "gdptMarks").mockResolvedValue(marks);
    vi.spyOn(platformApi, "classGradebook").mockResolvedValue({
      classId: "k1",
      preset: "gdpt_lower",
      terms: [],
      tasks: [],
      learners: [],
      cells: [],
      criteria: [],
      lastGradedAt: null,
    } satisfies ClassGradebook);
    const set = vi.spyOn(platformApi, "setGdptMarks").mockResolvedValue({ ok: true });
    render(
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <ClassGradebookTab classId="k1" />
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>,
    );
    await userEvent.click(await screen.findByRole("tab", { name: "Sổ điểm GDPT" }));
    expect(screen.queryByRole("tab", { name: "Điểm kỳ" })).toBeNull();
    expect(await screen.findByText("8.8")).toBeTruthy();
    expect(screen.getByLabelText("Học sinh B TX1")).toHaveProperty("disabled", true);
    await userEvent.type(screen.getByLabelText("Học sinh A TX2"), "7");
    await userEvent.type(screen.getByLabelText("Học sinh A Cuối kỳ"), "9");
    // (8 + 7 + 2·7.5 + 3·9) / 7 = 8.14 → 8.1
    expect(screen.getByText("8.1")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Học sinh A Giữa kỳ"), "x");
    expect(screen.getByText("Điểm từ 0 đến 10, tối đa một chữ số thập phân.")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Học sinh A Giữa kỳ"), "{backspace}");
    await userEvent.click(screen.getByRole("button", { name: "Chốt 1 dòng" }));
    expect(set).toHaveBeenCalledWith(session, "k1", "marks", {
      term: "s1",
      rows: [{ learnerId: "l1", tx: ["8", "7"], gk: "7.5", ck: "9", comment: null }],
      finalise: true,
    });
  });
});
