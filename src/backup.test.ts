import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BackupFormatError,
  describeRestore,
  nothingToRestore,
  parseBackup,
  restoreFromBackup,
  serializeBackup,
} from "./backup";
import { sameContent } from "./canonicalJson";
import { mergeForCloudSave } from "./cloudMerge";
import { mergeAppData } from "./mergeAppData";
import { ensureExerciseData } from "./exerciseCatalog";
import { canditoRawData } from "./rawData";
import { saveAppData } from "./storage";
import { installMemoryStorage } from "./testing/memoryStorage";
import type { AppData, CycleData, FreeTrainingDay, WorkoutLog } from "./types";

function workout(reps: number[], updatedAt: string, notes = ""): WorkoutLog {
  return {
    completed: true,
    startedAt: "2026-06-01T10:00:00.000Z",
    completedAt: "2026-06-01T11:00:00.000Z",
    exerciseLogs: [
      {
        setLogs: reps.map((actualReps) => ({
          actualReps,
          actualWeight: 100,
          difficulty: null,
          prescribedWeight: 100,
          notes: "",
        })),
      },
    ],
    notes,
    updatedAt,
  };
}

function cycle(id: string, createdAt: string, workoutLogs: Record<string, WorkoutLog>): CycleData {
  return {
    id,
    name: `Cycle ${id}`,
    createdAt,
    updatedAt: createdAt,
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

function freeDay(id: string, text: string): FreeTrainingDay {
  return {
    id,
    date: "2026-06-10",
    exerciseLogs: [],
    text,
    notes: "",
    createdAt: "2026-06-10T18:00:00.000Z",
    updatedAt: "2026-06-10T19:00:00.000Z",
  };
}

/** Six months of training, as the owner's account held it. */
function trainingLog(): AppData {
  return ensureExerciseData({
    currentCycle: cycle("c3", "2026-09-01T00:00:00.000Z", {
      "w0-d0": workout([5, 5, 5], "2026-09-01T11:00:00.000Z", "heavy"),
      "w0-d1": workout([8, 8], "2026-09-03T11:00:00.000Z"),
    }),
    history: [
      cycle("c1", "2026-04-25T00:00:00.000Z", { "w0-d0": workout([5, 4], "2026-04-25T11:00:00.000Z") }),
      cycle("c2", "2026-07-01T00:00:00.000Z", { "w0-d0": workout([6, 6], "2026-07-01T11:00:00.000Z") }),
    ],
    profile: { bodyWeight: 80, sex: "male" },
    exerciseMaxes: [
      {
        id: "m1",
        exerciseId: "squat",
        value: 150,
        unit: "kg",
        date: "2026-08-01",
        source: "manual",
        createdAt: "2026-08-01T10:00:00.000Z",
      },
    ],
    freeTrainingDays: [freeDay("d1", "sentadilla 70 6 6 6"), freeDay("d2", "banca 60 x 8")],
  });
}

/** What a stolen session (or a merge bug) wrote: every cycle and day tombstoned. */
function wipedCloud(): AppData {
  const deletedAt = "2026-10-15T03:00:00.000Z";
  return ensureExerciseData({
    deletedCycles: ["c1", "c2", "c3"].map((cycleId) => ({ cycleId, deletedAt })),
    deletedFreeTrainingDays: ["d1", "d2"].map((dayId) => ({ dayId, deletedAt })),
  });
}

const NOW = "2026-10-16T12:00:00.000Z";

function cycleNames(data: AppData): string[] {
  return [...(data.currentCycle != null ? [data.currentCycle] : []), ...data.history]
    .map((c) => c.name)
    .sort();
}

/** Firestore REST typed values, as the nightly export stores the document. */
function typed(value: unknown): unknown {
  if (value === null) return { nullValue: null };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(typed) } };
  if (typeof value === "object") {
    return {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .filter(([, field]) => field !== undefined)
            .map(([key, field]) => [key, typed(field)]),
        ),
      },
    };
  }
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (Number.isInteger(value)) return { integerValue: String(value) };
  return { doubleValue: value };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseBackup", () => {
  it("reads back exactly what the backup file holds", () => {
    const data = trainingLog();
    const parsed = parseBackup(serializeBackup(data, NOW));

    expect(parsed.source).toBe("backup");
    expect(parsed.exportedAt).toBe(NOW);
    expect(sameContent(parsed.data, data)).toBe(true);
  });

  it("reads the crash screen's Copy raw data", () => {
    installMemoryStorage();
    const data = trainingLog();
    saveAppData(data);

    const parsed = parseBackup(JSON.stringify(canditoRawData()));

    expect(parsed.source).toBe("raw-data");
    expect(sameContent(parsed.data, data)).toBe(true);
  });

  it("reads the nightly Firestore export of the cloud document", () => {
    const data = trainingLog();
    const { currentCycle, history, profile, exercises, exerciseMaxes, freeTrainingDays } = data;
    const fields = typed({ currentCycle, history, profile, exercises, exerciseMaxes, freeTrainingDays }) as {
      mapValue: { fields: Record<string, unknown> };
    };
    const file = {
      project: "candito-tool",
      exportedAt: NOW,
      documents: {
        "users/someone/data/appData": {
          fields: { ...fields.mapValue.fields, updatedAt: { timestampValue: NOW } },
          createTime: "2026-04-25T10:35:51Z",
          updateTime: "2026-10-11T14:20:01Z",
        },
      },
    };

    const parsed = parseBackup(JSON.stringify(file));

    expect(parsed.source).toBe("firestore");
    expect(sameContent(parsed.data, data)).toBe(true);
  });

  it("refuses files that are not a backup", () => {
    expect(() => parseBackup("not json")).toThrow(BackupFormatError);
    expect(() => parseBackup(JSON.stringify({ hello: "world" }))).toThrow(BackupFormatError);
    expect(() => parseBackup("[1, 2]")).toThrow(BackupFormatError);
  });
});

describe("restoreFromBackup", () => {
  it("brings back everything a wipe deleted, and it survives the next sync on every device", () => {
    const backup = trainingLog();
    const cloud = wipedCloud();
    // The wipe reached this device and the other one through the listener.
    const phone = mergeAppData(trainingLog(), cloud, "cloud");
    const laptop = mergeAppData(trainingLog(), cloud, "cloud");
    expect(cycleNames(phone)).toEqual([]);

    const { data: restored, restored: summary } = restoreFromBackup(phone, backup, { now: NOW });

    expect(summary.cycles.sort()).toEqual(["Cycle c1", "Cycle c2", "Cycle c3"]);
    expect(summary.freeTrainingDays).toBe(2);
    expect(restored.currentCycle?.name).toBe("Cycle c3");
    expect(restored.currentCycle?.workoutLogs["w0-d0"]?.notes).toBe("heavy");
    // New ids: no tombstone applies to them, in this build or an older one.
    expect(restored.currentCycle?.id).toBe("c3~r1");

    const cloudAfterSave = mergeForCloudSave(restored, cloud);
    expect(cycleNames(cloudAfterSave)).toEqual(["Cycle c1", "Cycle c2", "Cycle c3"]);
    expect(cloudAfterSave.freeTrainingDays.map((day) => day.text).sort()).toEqual([
      "banca 60 x 8",
      "sentadilla 70 6 6 6",
    ]);
    const laptopAfterSync = mergeAppData(laptop, cloudAfterSave, "cloud");
    expect(cycleNames(laptopAfterSync)).toEqual(["Cycle c1", "Cycle c2", "Cycle c3"]);
    expect(laptopAfterSync.currentCycle?.name).toBe("Cycle c3");
  });

  it("lands on the same cycles when the same backup is restored twice, or on two devices", () => {
    const cloud = wipedCloud();
    const phone = mergeAppData(trainingLog(), cloud, "cloud");
    const laptop = mergeAppData(trainingLog(), cloud, "cloud");

    const once = restoreFromBackup(phone, trainingLog(), { now: NOW });
    const twice = restoreFromBackup(once.data, trainingLog(), { now: NOW });
    expect(nothingToRestore(twice.restored)).toBe(true);
    expect(sameContent(twice.data, once.data)).toBe(true);

    const onLaptop = restoreFromBackup(laptop, trainingLog(), { now: NOW });
    const synced = mergeAppData(once.data, mergeForCloudSave(onLaptop.data, cloud), "cloud");
    expect(cycleNames(synced)).toEqual(["Cycle c1", "Cycle c2", "Cycle c3"]);
    expect(synced.freeTrainingDays).toHaveLength(2);
  });

  it("brings back a restored cycle that was deleted again under the next id", () => {
    const deletedAgain = ensureExerciseData({
      deletedCycles: [
        { cycleId: "c1", deletedAt: "2026-10-01T00:00:00.000Z" },
        { cycleId: "c1~r1", deletedAt: "2026-10-02T00:00:00.000Z" },
      ],
    });
    const backup = ensureExerciseData({
      history: [{ ...trainingLog().history[0], id: "c1~r1" }],
    });

    const { data } = restoreFromBackup(deletedAgain, backup, { now: NOW });

    expect(data.history.map((c) => c.id)).toEqual(["c1~r2"]);
  });

  it("never removes or shrinks anything on this device", () => {
    const backup = trainingLog();
    const here = trainingLog();
    here.currentCycle = {
      ...here.currentCycle!,
      workoutLogs: {
        ...here.currentCycle!.workoutLogs,
        // Logged after the backup was made.
        "w0-d0": workout([5, 5, 5, 5], "2026-10-10T11:00:00.000Z", "more than in the backup"),
        "w1-d0": workout([3], "2026-10-12T11:00:00.000Z"),
      },
    };
    here.history = [...here.history, cycle("c4", "2026-10-01T00:00:00.000Z", {})];

    const { data, restored } = restoreFromBackup(here, backup, { now: NOW });

    expect(nothingToRestore(restored)).toBe(true);
    expect(data.currentCycle?.workoutLogs["w0-d0"]?.notes).toBe("more than in the backup");
    expect(data.currentCycle?.workoutLogs["w1-d0"]).toBeDefined();
    expect(cycleNames(data)).toEqual(["Cycle c1", "Cycle c2", "Cycle c3", "Cycle c4"]);
  });

  it("puts back a workout that holds less here than in the backup, and makes it win the sync", () => {
    const backup = trainingLog();
    // Emptied on another device ("Mark week complete" over a day it never saw).
    const emptied: WorkoutLog = { ...workout([], "2026-10-14T18:00:00.000Z"), exerciseLogs: [] };
    const here = trainingLog();
    here.currentCycle = {
      ...here.currentCycle!,
      workoutLogs: { ...here.currentCycle!.workoutLogs, "w0-d0": emptied },
    };
    const cloud = ensureExerciseData({ ...here });

    const { data, restored } = restoreFromBackup(here, backup, { now: NOW });

    expect(restored.workoutLogs).toBe(1);
    expect(describeRestore(restored)).toBe("1 workout");
    const synced = mergeForCloudSave(data, cloud);
    expect(synced.currentCycle?.workoutLogs["w0-d0"]?.notes).toBe("heavy");
    expect(mergeAppData(cloud, synced, "cloud").currentCycle?.workoutLogs["w0-d0"]?.notes).toBe(
      "heavy",
    );
  });

  it("fills in sets and notes missing here without overwriting anything logged here", () => {
    const here = trainingLog();
    const mine: WorkoutLog = {
      ...workout([5, 5, 5], "2026-10-10T11:00:00.000Z", "logged here, after the backup"),
      exerciseLogs: [
        {
          setLogs: [
            { actualReps: 5, actualWeight: 102.5, difficulty: 4, prescribedWeight: 100, notes: "" },
            { actualReps: null, actualWeight: null, difficulty: null, prescribedWeight: 100, notes: "" },
            { actualReps: 5, actualWeight: 102.5, difficulty: 5, prescribedWeight: 100, notes: "" },
          ],
        },
      ],
    };
    here.currentCycle = {
      ...here.currentCycle!,
      workoutLogs: { ...here.currentCycle!.workoutLogs, "w0-d0": mine },
    };
    const backup = trainingLog();
    backup.currentCycle = {
      ...backup.currentCycle!,
      workoutLogs: {
        ...backup.currentCycle!.workoutLogs,
        "w0-d0": workout([3, 4, 3, 2], "2026-09-01T11:00:00.000Z", "from the backup"),
      },
    };

    const { data, restored } = restoreFromBackup(here, backup, { now: NOW });
    const log = data.currentCycle!.workoutLogs["w0-d0"]!;

    expect(restored.workoutLogs).toBe(1);
    expect(log.exerciseLogs[0].setLogs.map((set) => set.actualReps)).toEqual([5, 4, 5, 2]);
    expect(log.exerciseLogs[0].setLogs[0].actualWeight).toBe(102.5);
    expect(log.notes).toBe("logged here, after the backup");
    expect(log.updatedAt).toBe("2026-10-10T11:00:00.001Z");
    // Restoring again adds nothing more.
    expect(nothingToRestore(restoreFromBackup(data, backup, { now: NOW }).restored)).toBe(true);
  });

  it("does not let a restored workout beat an edit another device made later", () => {
    const emptied: WorkoutLog = { ...workout([], "2026-10-14T18:00:00.000Z"), exerciseLogs: [] };
    const here = trainingLog();
    here.currentCycle = {
      ...here.currentCycle!,
      workoutLogs: { ...here.currentCycle!.workoutLogs, "w0-d0": emptied },
    };
    const { data } = restoreFromBackup(here, trainingLog(), { now: NOW });
    expect(data.currentCycle?.workoutLogs["w0-d0"]?.updatedAt).toBe("2026-10-14T18:00:00.001Z");

    // The laptop logged that day again at 20:00 and its save is in the cloud.
    const laptopLog = workout([6, 6, 6], "2026-10-14T20:00:00.000Z", "logged again on the laptop");
    const cloud = trainingLog();
    cloud.currentCycle = {
      ...cloud.currentCycle!,
      workoutLogs: { ...cloud.currentCycle!.workoutLogs, "w0-d0": laptopLog },
    };
    expect(mergeForCloudSave(data, cloud).currentCycle?.workoutLogs["w0-d0"]?.notes).toBe(
      "logged again on the laptop",
    );
    // A stale copy with the emptied log's own stamp loses to the restore.
    const stale = mergeAppData(here, mergeForCloudSave(data, here), "cloud");
    expect(stale.currentCycle?.workoutLogs["w0-d0"]?.notes).toBe("heavy");
  });

  it("brings a fuller free-training day back next to the one here, once", () => {
    const here = trainingLog();
    here.freeTrainingDays = [freeDay("d1", "sentadilla 70 6 6 6"), freeDay("d2", "banca 60 x 8")];
    const backup = trainingLog();
    backup.freeTrainingDays = [
      { ...freeDay("d1", "sentadilla 70 6 6 6\npeso muerto 100 5 5"), notes: "a long day" },
      freeDay("d2", "banca 60 x 8"),
    ];

    const once = restoreFromBackup(here, backup, { now: NOW });

    expect(once.restored.freeTrainingDays).toBe(1);
    const byId = new Map(once.data.freeTrainingDays.map((day) => [day.id, day]));
    expect(byId.get("d1")?.text).toBe("sentadilla 70 6 6 6");
    expect(byId.get("d1~r1")?.notes).toBe("a long day");
    expect(once.data.freeTrainingDays).toHaveLength(3);
    expect(nothingToRestore(restoreFromBackup(once.data, backup, { now: NOW }).restored)).toBe(true);
  });

  it("puts a day back in place when nothing is logged on it here", () => {
    const here = trainingLog();
    here.freeTrainingDays = [{ ...freeDay("d1", ""), text: undefined }, freeDay("d2", "banca 60 x 8")];

    const { data, restored } = restoreFromBackup(here, trainingLog(), { now: NOW });

    expect(restored.freeTrainingDays).toBe(1);
    expect(data.freeTrainingDays.map((day) => day.id).sort()).toEqual(["d1", "d2"]);
    expect(data.freeTrainingDays.find((day) => day.id === "d1")?.text).toBe("sentadilla 70 6 6 6");
  });

  it("keeps the current cycle here and files a restored current cycle under history", () => {
    const backup = trainingLog();
    const here = ensureExerciseData({
      currentCycle: cycle("c9", "2026-10-15T00:00:00.000Z", {}),
      deletedCycles: [{ cycleId: "c3", deletedAt: "2026-10-14T00:00:00.000Z" }],
    });

    const { data } = restoreFromBackup(here, backup, { now: NOW });

    expect(data.currentCycle?.id).toBe("c9");
    expect(data.history.map((c) => c.name)).toEqual(["Cycle c1", "Cycle c2", "Cycle c3"]);
  });

  it("adds 1RM entries the device lacks, and reports nothing for a backup it already holds", () => {
    const here = trainingLog();
    here.exerciseMaxes = here.exerciseMaxes.filter((entry) => entry.id !== "m1");

    const restored = restoreFromBackup(here, trainingLog(), { now: NOW });
    expect(restored.restored.exerciseMaxes).toBe(1);

    const again = restoreFromBackup(restored.data, trainingLog(), { now: NOW });
    expect(nothingToRestore(again.restored)).toBe(true);
    expect(sameContent(again.data, restored.data)).toBe(true);
  });
});
