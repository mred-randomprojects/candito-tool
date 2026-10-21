import { describe, expect, it } from "vitest";
import { canonicalJson, sameContent } from "./canonicalJson";
import { planCloudSave, planCloudSnapshot } from "./cloudSyncPlan";
import { mergeAppData } from "./mergeAppData";
import { mergeForCloudSave } from "./cloudMerge";
import { appDataFromRaw } from "./appDataShape";
import { ensureExerciseData } from "./exerciseCatalog";
import { ReorderingDoc, asJson, seeded, shuffleKeys } from "./testing/fakeCloudDoc";
import type { AppData, CycleData, WorkoutLog } from "./types";

function setLog(reps: number | null, weight: number | null) {
  return { actualReps: reps, difficulty: null, actualWeight: weight, prescribedWeight: weight, notes: "" };
}

function log(updatedAt: string, notes = ""): WorkoutLog {
  return {
    completed: true,
    startedAt: "2026-06-01T10:00:00.000Z",
    completedAt: "2026-06-01T11:00:00.000Z",
    exerciseLogs: [
      { setLogs: [setLog(5, 100), setLog(5, 100), setLog(4, 100)] },
      { setLogs: [setLog(8, 60), setLog(8, 60)], warmUpSetLogs: [setLog(10, 20)] },
    ],
    notes,
    calculatedFrom: { weightUnit: "kg", bench1RM: 100, squat1RM: 140, deadlift1RM: 180 },
    updatedAt,
  };
}

function cycle(id: string, workoutLogs: Record<string, WorkoutLog>): CycleData {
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
    dateOverrides: {
      "w0-d1": { date: "2026-06-03", reason: "travel", updatedAt: "2026-06-02T00:00:00.000Z" },
    },
  };
}

function sample(): AppData {
  return ensureExerciseData({
    currentCycle: cycle("c2", {
      "w0-d0": log("2026-06-01T11:00:00.000Z", "felt good"),
      "w0-d1": log("2026-06-03T11:00:00.000Z"),
      "w0-d2": log("2026-06-05T11:00:00.000Z", "tired"),
    }),
    history: [cycle("c1", { "w0-d0": log("2026-05-01T11:00:00.000Z") })],
    profile: { bodyWeight: 80, sex: "male" },
    freeTrainingDays: [
      {
        id: "d1",
        date: "2026-06-10",
        exerciseLogs: [],
        text: "sentadilla 70 6 6 6",
        notes: "",
        createdAt: "2026-06-10T18:00:00.000Z",
        updatedAt: "2026-06-10T19:00:00.000Z",
      },
    ],
    deletedCycles: [{ cycleId: "c0", deletedAt: "2026-04-01T00:00:00.000Z" }],
  });
}

function reorderedCopy(data: AppData, seed: number): AppData {
  const raw = shuffleKeys(asJson(data), seeded(seed));
  return appDataFromRaw(raw as Record<string, unknown>);
}

describe("canonicalJson", () => {
  it("ignores key order and drops undefined fields like JSON.stringify", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe(
      canonicalJson({ a: { d: [1, { x: 1, y: 2 }] }, b: 1 }),
    );
    expect(canonicalJson([undefined, 1])).toBe(JSON.stringify([undefined, 1]));
    expect(sameContent({ a: 1 }, { a: 2 })).toBe(false);
  });
});

describe("planCloudSave", () => {
  it("writes nothing when the cloud already holds the same data in another key order", () => {
    const local = sample();
    const plan = planCloudSave(local, reorderedCopy(local, 7));

    expect(plan.write).toBe(false);
    expect(sameContent(plan.merged, local)).toBe(true);
  });

  it("writes when this device has a log the cloud lacks", () => {
    const cloud = sample();
    const local = sample();
    local.currentCycle = {
      ...local.currentCycle!,
      workoutLogs: { ...local.currentCycle!.workoutLogs, "w1-d0": log("2026-06-08T11:00:00.000Z") },
    };

    const plan = planCloudSave(local, reorderedCopy(cloud, 3));

    expect(plan.write).toBe(true);
    expect(plan.merged.currentCycle?.workoutLogs["w1-d0"]).toBeDefined();
  });

  it("writes the first document", () => {
    expect(planCloudSave(sample(), null).write).toBe(true);
  });
});

describe("planCloudSnapshot", () => {
  it("does nothing with an echo of this device's own data", () => {
    const local = sample();
    const plan = planCloudSnapshot(local, reorderedCopy(local, 11));

    expect(plan.applyLocally).toBe(false);
    expect(plan.upload).toBe(false);
  });

  it("applies a newer log from another device without sending it back", () => {
    const local = sample();
    const cloud = sample();
    cloud.currentCycle = {
      ...cloud.currentCycle!,
      workoutLogs: {
        ...cloud.currentCycle!.workoutLogs,
        "w0-d0": log("2026-06-09T11:00:00.000Z", "edited on the laptop"),
      },
    };

    const plan = planCloudSnapshot(local, reorderedCopy(cloud, 5));

    expect(plan.applyLocally).toBe(true);
    expect(plan.upload).toBe(false);
    expect(plan.merged.currentCycle?.workoutLogs["w0-d0"]?.notes).toBe("edited on the laptop");
  });

  it("asks for an upload when this device holds something the cloud lacks", () => {
    const cloud = sample();
    const local = sample();
    local.freeTrainingDays = [
      ...local.freeTrainingDays,
      {
        id: "d2",
        date: "2026-06-12",
        exerciseLogs: [],
        notes: "offline",
        createdAt: "2026-06-12T18:00:00.000Z",
        updatedAt: "2026-06-12T18:00:00.000Z",
      },
    ];

    expect(planCloudSnapshot(local, reorderedCopy(cloud, 9)).upload).toBe(true);
  });
});

/*
 * The production failure (Oct 2026): every open device kept writing to
 * Firestore about 1.5 times a second. Each save is a new document version
 * (serverTimestamp), each version fires every device's listener, and the
 * listener answered with another save because its JSON.stringify comparison
 * saw Firestore's reordered map keys as a change.
 */

interface SyncRules {
  /** Whether the cloud's copy changes this device's data. */
  changesLocal: (local: AppData, merged: AppData) => boolean;
  snapshot: (local: AppData, cloud: AppData) => { merged: AppData; applyLocally: boolean; upload: boolean };
  save: (local: AppData, cloud: AppData | null) => { merged: AppData; write: boolean };
}

/** The rules this build runs (useCloudSync + saveCloudData). */
const currentRules: SyncRules = {
  changesLocal: (local, merged) => !sameContent(local, merged),
  snapshot: planCloudSnapshot,
  save: planCloudSave,
};

/** The rules before the fix, kept to prove the fake reproduces the loop. */
const orderSensitiveRules: SyncRules = {
  changesLocal: (local, merged) => JSON.stringify(local) !== JSON.stringify(merged),
  snapshot: (local, cloud) => {
    const merged = mergeAppData(local, cloud, "cloud");
    const changed = JSON.stringify(local) !== JSON.stringify(merged);
    return { merged, applyLocally: changed, upload: changed };
  },
  save: (local, cloud) => ({ merged: mergeForCloudSave(local, cloud), write: true }),
};

/** Devices that each run the sync rules against one shared document. */
function simulate(rules: SyncRules, devices: AppData[], maxSteps = 400) {
  const doc = new ReorderingDoc();
  const state = devices.map((data) => ({ local: data }));
  const queue: Array<{ device: number; kind: "save" | "snapshot" }> = [];
  const notifyAll = () => state.forEach((_, device) => queue.push({ device, kind: "snapshot" }));

  state.forEach((_, device) => queue.push({ device, kind: "save" }));
  let steps = 0;
  while (queue.length > 0 && steps < maxSteps) {
    steps += 1;
    const event = queue.shift()!;
    const device = state[event.device];
    if (event.kind === "save") {
      const plan = rules.save(device.local, doc.read());
      if (plan.write) {
        doc.write(plan.merged);
        notifyAll();
      }
      if (rules.changesLocal(device.local, plan.merged)) {
        device.local = ensureExerciseData(plan.merged);
        // The app saves again whenever its data changes.
        queue.push({ device: event.device, kind: "save" });
      }
    } else {
      const cloud = doc.read();
      if (cloud == null) continue;
      const plan = rules.snapshot(device.local, cloud);
      if (plan.applyLocally) device.local = ensureExerciseData(plan.merged);
      if (plan.upload) queue.push({ device: event.device, kind: "save" });
    }
  }
  return { settled: queue.length === 0, writes: doc.writes, devices: state.map((d) => d.local) };
}

describe("cloud sync against a document that reorders its map keys", () => {
  it("reproduces the write loop with order-sensitive comparisons", () => {
    const run = simulate(orderSensitiveRules, [sample()], 200);

    expect(run.settled).toBe(false);
    expect(run.writes).toBeGreaterThan(20);
  });

  it("settles after one write per change, and both devices end with both edits", () => {
    const phone = sample();
    phone.currentCycle = {
      ...phone.currentCycle!,
      workoutLogs: { ...phone.currentCycle!.workoutLogs, "w1-d0": log("2026-06-08T11:00:00.000Z", "phone") },
    };
    const laptop = sample();
    laptop.profile = { bodyWeight: 81, sex: "male" };

    const run = simulate(currentRules, [phone, laptop]);

    expect(run.settled).toBe(true);
    expect(run.writes).toBeLessThanOrEqual(2);
    expect(sameContent(run.devices[0], run.devices[1])).toBe(true);
    expect(run.devices[1].currentCycle?.workoutLogs["w1-d0"]?.notes).toBe("phone");
  });

  it("settles when two devices each deleted something offline", () => {
    // Each device ends up with both tombstones, but in the order it learned
    // them. The merge used to keep that order, so each device's save put its
    // own order back and the other's snapshot answered with a save: a write
    // loop that never stopped.
    const phone = sample();
    phone.deletedCycles = [
      ...phone.deletedCycles,
      { cycleId: "deleted-on-phone", deletedAt: "2026-06-20T10:00:00.000Z" },
    ];
    phone.deletedDateOverrides = [
      { cycleId: "c2", overrideKey: "w1-d0", deletedAt: "2026-06-20T10:00:00.000Z" },
    ];
    const laptop = sample();
    laptop.deletedCycles = [
      { cycleId: "deleted-on-laptop", deletedAt: "2026-06-20T09:00:00.000Z" },
      ...laptop.deletedCycles,
    ];
    laptop.deletedDateOverrides = [
      { cycleId: "c2", overrideKey: "w2-d0", deletedAt: "2026-06-20T09:00:00.000Z" },
    ];

    const run = simulate(currentRules, [phone, laptop]);

    expect(run.settled).toBe(true);
    expect(run.writes).toBeLessThanOrEqual(2);
    expect(sameContent(run.devices[0], run.devices[1])).toBe(true);
    expect(run.devices[0].deletedCycles.map((entry) => entry.cycleId).sort()).toEqual([
      "c0",
      "deleted-on-laptop",
      "deleted-on-phone",
    ]);
  });

  it("writes nothing when the cloud holds the same 1RM entries and tombstones in another order", () => {
    const local = sample();
    local.exerciseMaxes = [
      { id: "m-squat", exerciseId: "squat", value: 140, unit: "kg", date: "2026-06-01", source: "manual", createdAt: "2026-06-01T09:00:00.000Z" },
      { id: "m-bench", exerciseId: "bench-press", value: 100, unit: "kg", date: "2026-06-01", source: "manual", createdAt: "2026-06-01T09:00:00.000Z" },
    ];
    local.deletedFreeTrainingDays = [
      { dayId: "z", deletedAt: "2026-06-01T00:00:00.000Z" },
      { dayId: "a", deletedAt: "2026-06-02T00:00:00.000Z" },
    ];
    const cloud: AppData = {
      ...local,
      exerciseMaxes: [...local.exerciseMaxes].reverse(),
      deletedFreeTrainingDays: [...local.deletedFreeTrainingDays].reverse(),
    };

    expect(planCloudSave(local, cloud).write).toBe(false);
    expect(planCloudSave(cloud, local).write).toBe(false);
    expect(planCloudSnapshot(local, cloud).upload).toBe(false);
  });

  it("orders lists the same way on every device even when a date is missing or invalid", () => {
    const local = sample();
    local.exerciseMaxes = ["m-c", "m-a", "m-b"].map((id, index) => ({
      id,
      exerciseId: "squat",
      value: 140 + index,
      unit: "kg" as const,
      date: index === 0 ? "not a date" : "",
      source: "manual" as const,
      createdAt: "",
    }));
    local.history = [
      { ...local.history[0], id: "h-b", createdAt: "garbage" },
      { ...local.history[0], id: "h-a", createdAt: "garbage" },
    ];
    const cloud: AppData = {
      ...local,
      exerciseMaxes: [...local.exerciseMaxes].reverse(),
      history: [...local.history].reverse(),
    };

    expect(planCloudSave(local, cloud).write).toBe(false);
    expect(planCloudSave(cloud, local).write).toBe(false);
    expect(planCloudSnapshot(local, cloud).upload).toBe(false);
  });

  it("writes only the first document when every device holds the same data", () => {
    const run = simulate(currentRules, [sample(), reorderedCopy(sample(), 1)]);

    expect(run.settled).toBe(true);
    expect(run.writes).toBe(1);
  });
});
