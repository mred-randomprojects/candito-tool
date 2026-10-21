import { describe, expect, it } from "vitest";
import { safetyCopyAfterMerge } from "./safetyCopy";
import { detectDataLoss } from "./dataLoss";
import { restoreFromBackup } from "./backup";
import { mergeAppData } from "./mergeAppData";
import { ensureExerciseData } from "./exerciseCatalog";
import type { AppData, CycleData, WorkoutLog } from "./types";

function workout(notes: string, updatedAt: string): WorkoutLog {
  return {
    completed: true,
    startedAt: updatedAt,
    completedAt: updatedAt,
    exerciseLogs: [
      { setLogs: [{ actualReps: 5, actualWeight: 100, difficulty: 3, prescribedWeight: 100, notes: "" }] },
    ],
    notes,
    updatedAt,
  };
}

function cycle(id: string, createdAt: string, workoutLogs: Record<string, WorkoutLog> = {}): CycleData {
  return {
    id,
    name: `Cycle ${id}`,
    createdAt,
    inputs: {
      startDate: createdAt.slice(0, 10),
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

function cycleIds(data: AppData): string[] {
  return [...(data.currentCycle != null ? [data.currentCycle] : []), ...data.history]
    .map((c) => c.id)
    .sort();
}

/** What another device's delete of `cycleId` does to this one. */
function deletedElsewhere(data: AppData, cycleId: string, deletedAt: string): AppData {
  return mergeAppData(
    data,
    ensureExerciseData({ ...data, deletedCycles: [{ cycleId, deletedAt }] }),
    "cloud",
  );
}

describe("safetyCopyAfterMerge", () => {
  it("keeps nothing when the merge takes nothing away", () => {
    const data = ensureExerciseData({ currentCycle: cycle("c1", "2026-06-01T00:00:00.000Z") });
    expect(safetyCopyAfterMerge(null, data, data, "2026-10-20T10:00:00.000Z")).toBeNull();
  });

  it("covers a second loss while the first copy is still kept", () => {
    const start = ensureExerciseData({
      currentCycle: cycle("c3", "2026-09-01T00:00:00.000Z", {
        "w0-d0": workout("current", "2026-09-01T11:00:00.000Z"),
      }),
      history: [cycle("c1", "2026-04-01T00:00:00.000Z"), cycle("c2", "2026-06-01T00:00:00.000Z")],
    });

    // 10:00: another device deletes c1. The copy holds c1.
    const afterFirst = deletedElsewhere(start, "c1", "2026-10-20T10:00:00.000Z");
    const first = safetyCopyAfterMerge(null, start, afterFirst, "2026-10-20T10:00:00.000Z");
    expect(first).not.toBeNull();

    // 12:00: a workout is logged here; 13:00: c3 is deleted elsewhere too.
    const logged: AppData = {
      ...afterFirst,
      currentCycle: {
        ...afterFirst.currentCycle!,
        workoutLogs: {
          ...afterFirst.currentCycle!.workoutLogs,
          "w0-d1": workout("logged after the first copy", "2026-10-20T12:00:00.000Z"),
        },
      },
    };
    const afterSecond = deletedElsewhere(logged, "c3", "2026-10-20T13:00:00.000Z");
    const second = safetyCopyAfterMerge(first, logged, afterSecond, "2026-10-20T13:00:00.000Z");

    expect(second).not.toBeNull();
    expect(second!.savedAt).toBe("2026-10-20T13:00:00.000Z");
    // Restoring the copy brings back both cycles and the workout logged in between.
    expect(detectDataLoss(start, second!.data)).toBeNull();
    expect(detectDataLoss(logged, second!.data)).toBeNull();
    const restored = restoreFromBackup(afterSecond, second!.data, { now: "2026-10-20T14:00:00.000Z" }).data;
    expect(cycleIds(restored)).toEqual(["c1~r1", "c2", "c3~r1"]);
    const c3 = [...restored.history, ...(restored.currentCycle ? [restored.currentCycle] : [])].find(
      (c) => c.id === "c3~r1",
    );
    expect(c3?.workoutLogs["w0-d1"]?.notes).toBe("logged after the first copy");
  });
});
