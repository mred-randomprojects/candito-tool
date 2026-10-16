import { describe, expect, it } from "vitest";
import { describeDataLoss, detectDataLoss } from "./dataLoss";
import { mergeAppData } from "./mergeAppData";
import { ensureExerciseData } from "./exerciseCatalog";
import type { AppData, CycleData, WorkoutLog } from "./types";

function workout(reps: number[], completed = true): WorkoutLog {
  return {
    completed,
    startedAt: "2026-06-01T10:00:00.000Z",
    completedAt: completed ? "2026-06-01T11:00:00.000Z" : null,
    exerciseLogs: [
      {
        setLogs: reps.map((actualReps) => ({
          actualReps,
          actualWeight: 100,
          difficulty: null,
          notes: "",
        })),
      },
    ],
    notes: "",
    updatedAt: "2026-06-01T11:00:00.000Z",
  };
}

function cycle(id: string, workoutLogs: Record<string, WorkoutLog>): CycleData {
  return {
    id,
    name: `Cycle ${id}`,
    createdAt: "2026-06-01T00:00:00.000Z",
    inputs: {
      startDate: "2026-06-01",
      weightUnit: "kg",
      bench1RM: 100,
      squat1RM: 140,
      deadlift1RM: 180,
      horizontalPull: "Barbell Row",
      shoulderExercise: "Military Press",
      verticalPull: "Weighted Pull-up",
    },
    workoutLogs,
  };
}

function data(partial: Partial<AppData>): AppData {
  return ensureExerciseData(partial);
}

describe("detectDataLoss", () => {
  const before = data({
    currentCycle: cycle("c2", { "w0-d0": workout([5, 5]), "w0-d1": workout([8]) }),
    history: [cycle("c1", { "w0-d0": workout([5]) })],
    freeTrainingDays: [
      {
        id: "d1",
        date: "2026-06-10",
        exerciseLogs: [],
        text: "banca 60 x 8",
        notes: "",
        createdAt: "2026-06-10T18:00:00.000Z",
        updatedAt: "2026-06-10T18:00:00.000Z",
      },
    ],
  });

  it("sees a remote wipe: tombstones for every cycle and day", () => {
    const wipe = data({
      deletedCycles: [
        { cycleId: "c1", deletedAt: "2026-10-15T00:00:00.000Z" },
        { cycleId: "c2", deletedAt: "2026-10-15T00:00:00.000Z" },
      ],
      deletedFreeTrainingDays: [{ dayId: "d1", deletedAt: "2026-10-15T00:00:00.000Z" }],
    });

    const loss = detectDataLoss(before, mergeAppData(before, wipe, "cloud"));

    expect(loss).toEqual({ cycles: ["Cycle c2", "Cycle c1"], freeTrainingDays: 1, workoutLogs: 0 });
    expect(describeDataLoss(loss!)).toBe("2 cycles (Cycle c2, Cycle c1) and 1 free-training day");
  });

  it("sees a newer, emptier copy of a workout replacing the logged one", () => {
    const after = data({
      ...before,
      currentCycle: cycle("c2", { "w0-d0": workout([]), "w0-d1": workout([8]) }),
    });

    expect(detectDataLoss(before, after)).toEqual({ cycles: [], freeTrainingDays: 0, workoutLogs: 1 });
  });

  it("counts a cycle brought back by a restore (under <id>~r1) as still here", () => {
    const restored = data({
      ...before,
      currentCycle: { ...before.currentCycle!, id: "c2~r1" },
      deletedCycles: [{ cycleId: "c2", deletedAt: "2026-10-15T00:00:00.000Z" }],
    });

    expect(detectDataLoss(before, restored)).toBeNull();
  });

  it("ignores additions and a workout marked done or not done", () => {
    const after = data({
      ...before,
      currentCycle: cycle("c2", {
        "w0-d0": workout([5, 5], false),
        "w0-d1": workout([8, 8]),
        "w1-d0": workout([3]),
      }),
    });

    expect(detectDataLoss(before, after)).toBeNull();
  });
});
