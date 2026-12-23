import { describe, expect, it } from "vitest";
import { runSoFar } from "../src/shared/core/boiler";
import { currentRunStart, type LogbookEntry } from "../src/shared/core/history";

const MIN = 60_000;

describe("runSoFar: this run's time on, and in all", () => {
  it("minutes when the whole run is under an hour", () => {
    expect(runSoFar(18 * MIN + 40_000, 37 * 60)).toEqual({ text: "On 18 of 56 min", spoken: "on for 18 minutes of 56 minutes" });
  });

  it("minutes past an hour too, so it fits on one line; spoken in hours", () => {
    expect(runSoFar(65 * MIN, 55 * 60).text).toBe("On 65 of 120 min");
    expect(runSoFar(30 * MIN, 45 * 60).text).toBe("On 30 of 75 min");
    expect(runSoFar(61 * MIN, 59 * 60).spoken).toBe("on for 1 hour 1 minute of 2 hours");
  });

  it("the first minute, with and without an end time", () => {
    expect(runSoFar(20_000, 45 * 60)).toEqual({ text: "On 0 of 45 min", spoken: "just started, 45 minutes in all" });
    expect(runSoFar(20_000, null)).toEqual({ text: "Just started", spoken: "just started" });
  });

  it("no end time: only how long it's been on", () => {
    expect(runSoFar(72 * MIN, null)).toEqual({ text: "On for 1 h 12 min", spoken: "on for 1 hour 12 minutes" });
  });

  it("never says less in all than it has already been on", () => {
    expect(runSoFar(10 * MIN, 0).text).toBe("On 10 of 10 min");
    expect(runSoFar(-5_000, 60).text).toBe("On 0 of 1 min");
  });
});

describe("currentRunStart: when the run going now began", () => {
  const t = 1_800_000_000; // seconds
  const e = (state: string, at: number): LogbookEntry => ({ state, when: t + at });

  it("a drop-out or a restart in the middle is not a new start", () => {
    const entries = [e("on", 0), e("unavailable", 600), e("on", 640), e("unavailable", 1200), e("on", 1260)];
    expect(currentRunStart(entries, (t + 1800) * 1000)).toBe(t * 1000);
  });

  it("the latest run when there were earlier ones", () => {
    expect(currentRunStart([e("on", 0), e("off", 300), e("on", 900)], (t + 1000) * 1000)).toBe((t + 900) * 1000);
  });

  it("null when the logbook shows it off, or shows nothing", () => {
    expect(currentRunStart([e("on", 0), e("off", 300)], (t + 1000) * 1000)).toBeNull();
    expect(currentRunStart([], (t + 1000) * 1000)).toBeNull();
  });
});
