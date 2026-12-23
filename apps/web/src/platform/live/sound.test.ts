import { describe, expect, it } from "vitest";
import { timerSound } from "./sound";

describe("TM-4 timer sound", () => {
  it("ticks for the last 5 seconds and chimes once at zero", () => {
    expect(timerSound(7, 6)).toBeNull();
    expect(timerSound(6, 5)).toBe("tick");
    expect(timerSound(1, 0)).toBe("chime");
    expect(timerSound(0, 0)).toBeNull();
    expect(timerSound(null, 3)).toBeNull();
    expect(timerSound(3, 3)).toBeNull();
  });
});
