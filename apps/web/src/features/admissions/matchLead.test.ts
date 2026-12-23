import { describe, expect, it } from "vitest";
import type { Lead } from "@ogc/contracts";
import { matchLead } from "./AdmissionsView";

const lead = (over: Partial<Lead>): Lead =>
  ({
    id: "L1",
    learnerName: "Anthony",
    courseCode: "A1-DAILY",
    source: "website",
    assignedTo: null,
    contact: { name: null, phone: "84912345678", consentAt: "", purgeAt: "" },
    score: { total: 30, band: "cold", parts: [] },
    ...over,
  }) as Lead;
const all = { q: "", band: "all", course: "", who: "", source: "" };

describe("AD-1 pipeline filters", () => {
  it("search by name, course or phone digits; filters by band, course, counselor", () => {
    expect(matchLead(lead({}), { ...all, q: "anth" })).toBe(true);
    expect(matchLead(lead({}), { ...all, q: "daily" })).toBe(true);
    expect(matchLead(lead({}), { ...all, q: "0912 345" })).toBe(true);
    expect(matchLead(lead({}), { ...all, q: "zzz" })).toBe(false);
    expect(matchLead(lead({}), { ...all, band: "hot" })).toBe(false);
    expect(matchLead(lead({}), { ...all, who: "none" })).toBe(true);
    expect(
      matchLead(lead({ assignedTo: { principalId: "p", name: "Thao" } }), { ...all, who: "none" }),
    ).toBe(false);
    expect(
      matchLead(lead({ assignedTo: { principalId: "p", name: "Thao" } }), { ...all, who: "p" }),
    ).toBe(true);
    expect(matchLead(lead({}), { ...all, course: "B1" })).toBe(false);
  });
});

import { whyText } from "./AdmissionsView";
describe("AD-1 score reasons in Vietnamese", () => {
  const t = (k: string, v?: Record<string, string | number>) =>
    ({ "Came from {x}": "Đến từ {x}", website: "website", "No {x} class yet": "Chưa có lớp {x}" })[
      k
    ]?.replace("{x}", String(v?.x ?? "")) ?? k.replace("{x}", String(v?.x ?? ""));
  it("translates known reasons; English stays as the server wrote it", () => {
    expect(whyText("Came from the website", t, "vi")).toBe("Đến từ website");
    expect(whyText("No A1 class yet", t, "vi")).toBe("Chưa có lớp A1");
    expect(whyText("Came from the website", t, "en")).toBe("Came from the website");
  });
});
