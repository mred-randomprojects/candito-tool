import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  formatCalendarDate,
  formatTrainingDate,
  localDateString,
} from "./trainingDate";
import { buildManualMaxEntriesForInputs } from "./exerciseCatalog";
import type { ProgramInputs } from "./types";

// Calendar dates go wrong only west of UTC, late in the day: run these in
// Buenos Aires (UTC-3, no DST) whatever the machine or CI is set to.
const originalTz = process.env.TZ;

beforeAll(() => {
  process.env.TZ = "America/Argentina/Buenos_Aires";
});

afterAll(() => {
  process.env.TZ = originalTz;
});

afterEach(() => {
  vi.useRealTimers();
});

/** 22:30 on Aug 3 in Buenos Aires, which is already Aug 4 in UTC. */
const LATE_EVENING = new Date("2026-08-04T01:30:00.000Z");

describe("calendar dates in Argentina", () => {
  it("runs in UTC-3", () => {
    expect(new Date(2026, 7, 3).getTimezoneOffset()).toBe(180);
    expect(LATE_EVENING.toISOString()).toBe("2026-08-04T01:30:00.000Z");
  });

  it("formats a stored YYYY-MM-DD as that same day", () => {
    expect(formatCalendarDate("2026-08-03")).toBe("Aug 3, 2026");
    expect(formatTrainingDate("2026-08-03")).toBe("03/Aug/2026");
  });

  it("keeps an unparseable date as written", () => {
    expect(formatCalendarDate("someday")).toBe("someday");
  });

  it("takes today's date from the local calendar at 22:30", () => {
    vi.useFakeTimers();
    vi.setSystemTime(LATE_EVENING);

    expect(localDateString()).toBe("2026-08-03");
  });

  it("dates a 1RM set from the program settings on the local day", () => {
    const inputs: ProgramInputs = {
      startDate: "2026-07-27",
      weightUnit: "kg",
      bench1RM: 100,
      squat1RM: 140,
      deadlift1RM: 180,
      horizontalPull: "Dumbbell Row",
      shoulderExercise: "Military Press",
      verticalPull: "Weighted Pull-up",
    };

    const entries = buildManualMaxEntriesForInputs(
      "cycle-1",
      inputs,
      LATE_EVENING.toISOString(),
    );

    expect(entries.map((entry) => entry.date)).toEqual([
      "2026-08-03",
      "2026-08-03",
      "2026-08-03",
    ]);
  });
});
