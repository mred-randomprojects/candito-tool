import { describe, expect, it } from "vitest";
import { markWeekCompleteLogs } from "./weekCompletion";
import { generateProgram } from "./programEngine";
import { snapshotFromInputs } from "./trainingMaxSnapshot";
import { mergeAppData } from "./mergeAppData";
import { mergeForCloudSave } from "./cloudMerge";
import { ensureExerciseData } from "./exerciseCatalog";
import type { CycleData, ProgramInputs, WorkoutLog } from "./types";

const inputs: ProgramInputs = {
  startDate: "2026-06-01",
  weightUnit: "kg",
  bench1RM: 100,
  squat1RM: 140,
  deadlift1RM: 180,
  horizontalPull: "Barbell Row",
  shoulderExercise: "Military Press",
  verticalPull: "Weighted Pull-up",
};
const program = generateProgram(inputs);
const week = program.weeks[1];

function cycle(workoutLogs: Record<string, WorkoutLog>): CycleData {
  return {
    id: "c1",
    name: "Cycle 1",
    inputs,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    workoutLogs,
  };
}

/** The phone's day, logged offline at 11:00 and not synced yet. */
const loggedOffline: WorkoutLog = {
  completed: true,
  startedAt: "2026-06-08T10:00:00.000Z",
  completedAt: "2026-06-08T11:00:00.000Z",
  exerciseLogs: week.workoutDays[0].exercises.map((exercise) => ({
    setLogs: exercise.sets.map((set) => ({
      actualReps: 6,
      actualWeight: set.weight,
      difficulty: 3,
      prescribedWeight: set.weight,
      notes: "",
    })),
  })),
  notes: "squats felt fast",
  updatedAt: "2026-06-08T11:00:00.000Z",
};

describe("markWeekCompleteLogs", () => {
  it("does not let a laptop's mark overwrite a day the phone logged offline", () => {
    // 18:00: the laptop, which never saw the phone's log, marks the week done.
    const laptop = ensureExerciseData({
      currentCycle: cycle(
        markWeekCompleteLogs({}, week, 1, snapshotFromInputs(inputs), "2026-06-08T18:00:00.000Z"),
      ),
    });
    const phone = ensureExerciseData({ currentCycle: cycle({ "w1-d0": loggedOffline }) });

    // Next day the phone comes online: the laptop's save is already in the cloud.
    const cloud = mergeForCloudSave(laptop, null);
    for (const merged of [mergeAppData(phone, cloud, "cloud"), mergeForCloudSave(phone, cloud)]) {
      const day = merged.currentCycle?.workoutLogs["w1-d0"];
      expect(day?.notes).toBe("squats felt fast");
      expect(day?.exerciseLogs[0]?.setLogs[0]?.actualReps).toBe(6);
      // The rest of the week is still marked done.
      expect(merged.currentCycle?.workoutLogs["w1-d1"]?.completed).toBe(true);
    }
  });

  it("marks the days with no log done, and they stay done everywhere", () => {
    const marked = markWeekCompleteLogs({}, week, 1, snapshotFromInputs(inputs), "2026-06-08T18:00:00.000Z");
    const elsewhere = ensureExerciseData({ currentCycle: cycle({}) });
    const merged = mergeAppData(elsewhere, ensureExerciseData({ currentCycle: cycle(marked) }), "cloud");

    week.workoutDays.forEach((_, dayIndex) => {
      expect(merged.currentCycle?.workoutLogs[`w1-d${dayIndex}`]?.completed).toBe(true);
    });
  });

  it("completes and stamps a log already started on this device", () => {
    const started: WorkoutLog = { ...loggedOffline, completed: false, completedAt: null };
    const marked = markWeekCompleteLogs(
      { "w1-d0": started },
      week,
      1,
      snapshotFromInputs(inputs),
      "2026-06-08T18:00:00.000Z",
    );

    expect(marked["w1-d0"]).toMatchObject({
      completed: true,
      completedAt: "2026-06-08T18:00:00.000Z",
      updatedAt: "2026-06-08T18:00:00.000Z",
      notes: "squats felt fast",
    });
  });
});
