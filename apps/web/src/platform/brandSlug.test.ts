import { describe, expect, it } from "vitest";
import { slugOf } from "./brand";

describe("PB-3 slugOf", () => {
  it("a Vietnamese school name becomes a public address", () => {
    expect(slugOf("Anh Ngữ London")).toBe("anh-ngu-london");
    expect(slugOf("Trung tâm Đông Á!")).toBe("trung-tam-dong-a");
    expect(slugOf("x".repeat(40)).length).toBe(30);
  });
});
