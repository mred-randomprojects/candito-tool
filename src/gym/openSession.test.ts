import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMemoryStorage } from "../testing/memoryStorage";
import { createGymDay, finishSession, startSession } from "./gymSession";
import { launchPath, rememberOpenSession } from "./openSession";

const today = "2026-12-22";
const now = "2026-12-22T18:00:00.000Z";
const day = startSession(createGymDay("A", [], {}, today, now, "t1").day, now);

describe("launchPath", () => {
  beforeEach(() => {
    installMemoryStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("goes back to today's session if it was on screen when the app closed", () => {
    rememberOpenSession("t1");
    expect(launchPath([day], today)).toBe("/gym/t1");
  });

  it("opens the Gym screen after leaving the session, finishing it, or the next day", () => {
    expect(launchPath([day], today)).toBe("/gym");
    rememberOpenSession("t1");
    expect(launchPath([finishSession(day, now)], today)).toBe("/gym");
    expect(launchPath([day], "2026-12-23")).toBe("/gym");
    rememberOpenSession(null);
    expect(launchPath([day], today)).toBe("/gym");
  });
});
