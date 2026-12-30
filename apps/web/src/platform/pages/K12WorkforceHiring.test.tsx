// WF-2c: hiring — a position from the chosen plan, candidates by stage, a stage change with a note.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { K12HiringView, K12Position, K12PositionView } from "@ogc/contracts";
import { I18nProvider } from "../../i18n";
import { platformApi } from "../client";
import { WorkforceHiring } from "./K12WorkforceHiring";

vi.mock("../App", () => ({ useSignedIn: () => ({ grant: "g" }) }));
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const pos: K12Position = {
  id: "p1",
  title: "Giáo viên Hoá DP",
  area: "DP · Sciences",
  fte: 1,
  urgency: "high",
  hireBy: "2027-05-31",
  reason: null,
  status: "open",
  scenarioId: "sc1",
  hireId: "h1",
  createdBy: "Quản trị",
  createdAt: "2026-12-31T01:00:00Z",
  closedAt: null,
  stages: { new: 1, screening: 0, interview: 0, offer: 0, hired: 0, rejected: 0, withdrawn: 0 },
  nextInterview: null,
};
const hiring: K12HiringView = {
  positions: [pos],
  plan: { id: "sc1", name: "Kế hoạch 2027-2028" },
  suggestions: [
    {
      kind: "gap",
      area: "DP · Mathematics",
      programme: "DP",
      group: "Mathematics",
      label: "",
      fte: 0.6,
      scenarioId: "sc1",
      hireId: null,
    },
  ],
  areas: ["DP · Mathematics", "DP · Sciences"],
  totals: { open: 1, candidates: 1, interviews: 0, offers: 0, hired: 0 },
};
const detail: K12PositionView = {
  position: pos,
  eraseOn: null,
  candidates: [
    {
      id: "c1",
      name: "Ứng viên A",
      email: "a@example.com",
      phone: null,
      source: "referral",
      cvUrl: "https://example.com/cv",
      stage: "new",
      interviewAt: null,
      addedAt: "2026-12-31T01:00:00Z",
      events: [
        {
          id: "e1",
          kind: "added",
          stage: "new",
          text: null,
          atTime: null,
          by: "Quản trị",
          at: "2026-12-31T01:00:00Z",
        },
      ],
    },
  ],
};

describe("WorkforceHiring", () => {
  it("opens a position from a gap and moves a candidate to screening", async () => {
    vi.spyOn(platformApi, "k12Hiring").mockResolvedValue(hiring);
    vi.spyOn(platformApi, "k12Position").mockResolvedValue(detail);
    const create = vi
      .spyOn(platformApi, "k12PositionCreate")
      .mockResolvedValue({ ok: true, id: "p2" });
    const move = vi.spyOn(platformApi, "k12CandidateEvent").mockResolvedValue({ ok: true });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider>
          <WorkforceHiring />
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("thiếu 0.6 FTE chưa có vị trí")).toBeTruthy();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: /Mở vị trí/ }));
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        area: "DP · Mathematics",
        fte: 0.6,
        scenarioId: "sc1",
        hireId: null,
      }),
    );
    await u.click(screen.getByRole("button", { name: /Giáo viên Hoá DP/ }));
    await u.click(await screen.findByRole("button", { name: /Ứng viên A/ }));
    await u.selectOptions(screen.getByRole("combobox", { name: "Bước" }), "screening");
    await u.type(screen.getByRole("textbox", { name: "Ghi chú" }), "Hồ sơ tốt");
    await u.click(screen.getAllByRole("button", { name: "Lưu" }).at(-1)!);
    expect(move).toHaveBeenCalledWith(expect.anything(), "c1", {
      stage: "screening",
      text: "Hồ sơ tốt",
    });
  });
});
