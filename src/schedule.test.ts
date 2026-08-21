import { describe, expect, it } from "vitest";
import {
  addDaysToDate,
  buildSchedule,
  countLaterUnfinishedDays,
  daysBetween,
  findTodayTarget,
  planReschedule,
} from "./schedule";
import { generateProgram } from "./programEngine";
import type { CycleData, DateOverride, ProgramInputs, WorkoutLog } from "./types";

/** Linear control: Mon/Tue/Thu/Fri, so day offsets are 0/1/3/4 each week. */
function linearInputs(): ProgramInputs {
  return {
    programType: "linear",
    linearVariant: "control",
    linearWeekCount: 3,
    // 2026-05-04 is a Monday.
    startDate: "2026-05-04",
    weightUnit: "kg",
    bench1RM: 100,
    squat1RM: 140,
    deadlift1RM: 180,
    horizontalPull: "Dumbbell Row",
    shoulderExercise: "Military Press",
    verticalPull: "Weighted Pull-up",
  };
}

function cycle(overrides: Partial<CycleData> = {}): CycleData {
  return {
    id: "cycle-1",
    name: "Cycle 1",
    createdAt: "2026-05-04T00:00:00.000Z",
    inputs: linearInputs(),
    workoutLogs: {},
    ...overrides,
  };
}

/** Mirrors how App.tsx writes a reschedule plan onto the cycle. */
function applyPlan(
  data: CycleData,
  plan: Record<string, DateOverride | null>,
): CycleData {
  const dateOverrides = { ...(data.dateOverrides ?? {}) };
  for (const [key, override] of Object.entries(plan)) {
    if (override != null) {
      dateOverrides[key] = override;
    } else {
      delete dateOverrides[key];
    }
  }
  return { ...data, dateOverrides };
}

function completedLog(): WorkoutLog {
  return {
    completed: true,
    startedAt: "2026-05-04T10:00:00.000Z",
    completedAt: "2026-05-04T11:00:00.000Z",
    exerciseLogs: [],
    notes: "",
  };
}

describe("date maths", () => {
  it("adds days across a month boundary", () => {
    expect(addDaysToDate("2026-05-30", 3)).toBe("2026-06-02");
    expect(addDaysToDate("2026-05-02", -3)).toBe("2026-04-29");
  });

  it("counts whole days across a DST change", () => {
    // Europe/Madrid springs forward on 2026-03-29.
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
    expect(daysBetween("2026-03-30", "2026-03-28")).toBe(-2);
  });
});

describe("buildSchedule", () => {
  it("lays the cycle out in program order with base dates", () => {
    const data = cycle();
    const entries = buildSchedule(generateProgram(data.inputs), data);

    expect(entries.slice(0, 5).map((entry) => entry.date)).toEqual([
      "2026-05-04", // Mon
      "2026-05-05", // Tue
      "2026-05-07", // Thu
      "2026-05-08", // Fri
      "2026-05-11", // Mon, week 2
    ]);
    expect(entries[0].key).toBe("w0-d0");
  });

  it("uses the override date when a day was rescheduled", () => {
    const data = cycle({
      dateOverrides: { "w0-d0": { date: "2026-05-06", reason: "Sick" } },
    });
    const entries = buildSchedule(generateProgram(data.inputs), data);

    expect(entries[0].date).toBe("2026-05-06");
    expect(entries[0].baseDate).toBe("2026-05-04");
  });
});

describe("findTodayTarget", () => {
  const data = cycle();
  const entries = buildSchedule(generateProgram(data.inputs), data);

  it("picks the day scheduled for today", () => {
    expect(findTodayTarget(entries, "2026-05-07")).toMatchObject({
      key: "w0-d2",
      kind: "today",
    });
  });

  it("falls back to the first unfinished day on a rest day", () => {
    expect(findTodayTarget(entries, "2026-05-06")).toMatchObject({
      key: "w0-d0",
      kind: "next",
    });
  });

  it("skips a day already completed today", () => {
    const done = cycle({ workoutLogs: { "w0-d0": completedLog() } });
    const doneEntries = buildSchedule(generateProgram(done.inputs), done);

    expect(findTodayTarget(doneEntries, "2026-05-04")).toMatchObject({
      key: "w0-d1",
      kind: "next",
    });
  });

  it("returns the last day once everything is done", () => {
    const logs: Record<string, WorkoutLog> = {};
    entries.forEach((entry) => {
      logs[entry.key] = completedLog();
    });
    const done = cycle({ workoutLogs: logs });
    const doneEntries = buildSchedule(generateProgram(done.inputs), done);

    expect(findTodayTarget(doneEntries, "2026-06-01")?.kind).toBe("last");
  });

  it("returns null for an empty schedule", () => {
    expect(findTodayTarget([], "2026-05-04")).toBeNull();
  });
});

describe("planReschedule", () => {
  it("shifts every later unfinished day by the same number of days", () => {
    const data = cycle();
    const program = generateProgram(data.inputs);

    // Monday moves to Wednesday: Tuesday's session should land on Thursday.
    const plan = planReschedule(
      program,
      data,
      0,
      0,
      "2026-05-06",
      "Work trip",
      true,
    );

    expect(plan["w0-d0"]).toEqual({ date: "2026-05-06", reason: "Work trip" });
    expect(plan["w0-d1"]?.date).toBe("2026-05-07");
    expect(plan["w0-d2"]?.date).toBe("2026-05-09");
    expect(plan["w0-d3"]?.date).toBe("2026-05-10");
    expect(plan["w1-d0"]?.date).toBe("2026-05-13");
    expect(plan["w0-d1"]?.reason).toBe("Shifted +2d with Week 1 Heavy Lower");
  });

  it("leaves later days alone without cascade", () => {
    const data = cycle();
    const plan = planReschedule(
      generateProgram(data.inputs),
      data,
      0,
      0,
      "2026-05-06",
      "Work trip",
      false,
    );

    expect(Object.keys(plan)).toEqual(["w0-d0"]);
  });

  it("does not move days that are already completed", () => {
    const data = cycle({ workoutLogs: { "w0-d2": completedLog() } });
    const plan = planReschedule(
      generateProgram(data.inputs),
      data,
      0,
      0,
      "2026-05-06",
      "Work trip",
      true,
    );

    expect(plan["w0-d2"]).toBeUndefined();
    expect(plan["w0-d3"]?.date).toBe("2026-05-10");
  });

  it("keeps a day's own reschedule note when shifting it", () => {
    const data = cycle({
      dateOverrides: { "w0-d3": { date: "2026-05-09", reason: "Gym closed" } },
    });
    const plan = planReschedule(
      generateProgram(data.inputs),
      data,
      0,
      0,
      "2026-05-05",
      "Slept in",
      true,
    );

    expect(plan["w0-d3"]).toEqual({ date: "2026-05-10", reason: "Gym closed" });
  });

  it("clears every override when a cascade is undone", () => {
    const data = cycle();
    const program = generateProgram(data.inputs);
    const shifted = applyPlan(
      data,
      planReschedule(program, data, 0, 0, "2026-05-06", "Work trip", true),
    );

    // Undo: move Monday's session back where it started.
    const undo = planReschedule(
      program,
      shifted,
      0,
      0,
      "2026-05-04",
      "Back on track",
      true,
    );

    expect(Object.values(undo).every((override) => override === null)).toBe(true);
    expect(
      Object.keys(applyPlan(shifted, undo).dateOverrides ?? {}),
    ).toEqual([]);
  });

  it("only writes the moved day when the date does not change", () => {
    const data = cycle();
    const plan = planReschedule(
      generateProgram(data.inputs),
      data,
      0,
      1,
      "2026-05-05",
      "No change",
      true,
    );

    expect(plan).toEqual({ "w0-d1": null });
  });
});

describe("countLaterUnfinishedDays", () => {
  it("counts only the unfinished days after the given one", () => {
    const data = cycle({ workoutLogs: { "w0-d1": completedLog() } });
    const program = generateProgram(data.inputs);
    const total = buildSchedule(program, data).length;

    expect(countLaterUnfinishedDays(program, data, 0, 0)).toBe(total - 2);
  });
});
