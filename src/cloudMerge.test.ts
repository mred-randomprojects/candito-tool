import { describe, expect, it } from "vitest";
import { mergeForCloudSave } from "./cloudMerge";
import { ensureExerciseData } from "./exerciseCatalog";
import type { AppData, CycleData, FreeTrainingDay, WorkoutLog } from "./types";

function log(notes: string, updatedAt?: string): WorkoutLog {
  return {
    completed: true,
    startedAt: "2026-06-01T10:00:00.000Z",
    completedAt: "2026-06-01T11:00:00.000Z",
    exerciseLogs: [],
    notes,
    ...(updatedAt != null ? { updatedAt } : {}),
  };
}

function cycle(id: string, workoutLogs: Record<string, WorkoutLog> = {}): CycleData {
  return {
    id,
    name: `Cycle ${id}`,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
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

function freeDay(id: string, notes: string, updatedAt: string): FreeTrainingDay {
  return {
    id,
    date: "2026-06-10",
    exerciseLogs: [],
    notes,
    createdAt: "2026-06-10T18:00:00.000Z",
    updatedAt,
  };
}

function appData(data: Partial<AppData>): AppData {
  return ensureExerciseData(data);
}

describe("mergeForCloudSave", () => {
  it("writes this device's data as-is when the cloud has no document yet", () => {
    const local = appData({ currentCycle: cycle("c1", { "w0-d0": log("PR") }) });

    expect(mergeForCloudSave(local, null)).toEqual(local);
  });

  it("keeps what only the cloud has: the save never erases another device's work", () => {
    const local = appData({ currentCycle: cycle("c2") });
    const cloud = appData({
      currentCycle: cycle("c2", { "w0-d1": log("logged on the laptop") }),
      history: [cycle("c1", { "w0-d0": log("old cycle") })],
      freeTrainingDays: [freeDay("d1", "laptop day", "2026-06-10T19:00:00.000Z")],
    });

    const merged = mergeForCloudSave(local, cloud);

    expect(merged.currentCycle?.workoutLogs["w0-d1"]?.notes).toBe("logged on the laptop");
    expect(merged.history.map((c) => c.id)).toEqual(["c1"]);
    expect(merged.freeTrainingDays.map((day) => day.id)).toEqual(["d1"]);
  });

  it("applies a delete from either side, and keeps every tombstone", () => {
    const local = appData({
      history: [cycle("c1"), cycle("c22")],
      freeTrainingDays: [freeDay("d1", "", "2026-06-10T19:00:00.000Z")],
      deletedCycles: [{ cycleId: "c22", deletedAt: "2026-06-20T00:00:00.000Z" }],
    });
    const cloud = appData({
      history: [cycle("c1"), cycle("c22")],
      freeTrainingDays: [freeDay("d1", "", "2026-06-10T19:00:00.000Z")],
      deletedFreeTrainingDays: [{ dayId: "d1", deletedAt: "2026-06-21T00:00:00.000Z" }],
    });

    const merged = mergeForCloudSave(local, cloud);

    expect(merged.history.map((c) => c.id)).toEqual(["c1"]);
    expect(merged.freeTrainingDays).toEqual([]);
    expect(merged.deletedCycles.map((d) => d.cycleId)).toEqual(["c22"]);
    expect(merged.deletedFreeTrainingDays.map((d) => d.dayId)).toEqual(["d1"]);
  });

  it("keeps the newer edit of the same record, from whichever side has it", () => {
    const local = appData({
      currentCycle: cycle("c1", { "w0-d0": log("local, older", "2026-06-01T12:00:00.000Z") }),
      freeTrainingDays: [freeDay("d1", "local, newer", "2026-06-10T20:00:00.000Z")],
    });
    const cloud = appData({
      currentCycle: cycle("c1", { "w0-d0": log("cloud, newer", "2026-06-01T13:00:00.000Z") }),
      freeTrainingDays: [freeDay("d1", "cloud, older", "2026-06-10T19:00:00.000Z")],
    });

    const merged = mergeForCloudSave(local, cloud);

    expect(merged.currentCycle?.workoutLogs["w0-d0"]?.notes).toBe("cloud, newer");
    expect(merged.freeTrainingDays[0]?.notes).toBe("local, newer");
  });

  it("lets this device win a tie", () => {
    const local = appData({ profile: { bodyWeight: 81 } });
    const cloud = appData({ profile: { bodyWeight: 80, sex: "male" } });

    expect(mergeForCloudSave(local, cloud).profile).toEqual({ bodyWeight: 81, sex: "male" });
  });
});
