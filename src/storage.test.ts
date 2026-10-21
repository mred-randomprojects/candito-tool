import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CORRUPT_RECOVERY_PREFIX,
  LATER_CORRUPT_COPIES,
  clearSafetyCopy,
  loadAppData,
  loadSafetyCopy,
  saveSafetyCopy,
  loadCycle,
  loadExerciseMaxes,
  loadExercises,
  loadFreeTrainingDays,
  loadHistory,
  loadProfile,
  saveAppData,
} from "./storage";
import { appDataFromRaw } from "./appDataShape";
import { installMemoryStorage, type MemoryStorage } from "./testing/memoryStorage";
import type { CycleData, FreeTrainingDay } from "./types";

function cycle(id: string, overrides: Partial<CycleData> = {}): CycleData {
  return {
    id,
    name: `Cycle ${id}`,
    createdAt: "2026-05-04T12:00:00.000Z",
    updatedAt: "2026-05-04T12:00:00.000Z",
    inputs: {
      startDate: "2026-05-04",
      weightUnit: "kg",
      bench1RM: 100,
      squat1RM: 140,
      deadlift1RM: 180,
      horizontalPull: "Dumbbell Row",
      shoulderExercise: "Military Press",
      verticalPull: "Weighted Pull-up",
    },
    workoutLogs: {
      "w0-d0": {
        completed: true,
        startedAt: "2026-05-04T18:00:00.000Z",
        completedAt: "2026-05-04T19:00:00.000Z",
        exerciseLogs: [],
        notes: "PR",
      },
    },
    ...overrides,
  };
}

function freeDay(id: string): FreeTrainingDay {
  return {
    id,
    date: "2026-10-06",
    exerciseLogs: [],
    text: "sentadilla 70 6 6 6",
    notes: "",
    createdAt: "2026-10-06T20:00:00.000Z",
    updatedAt: "2026-10-06T20:00:00.000Z",
  };
}

const recoveryKey = (key: string) => `${CORRUPT_RECOVERY_PREFIX}${key}`;

/** The later copies of `key`, oldest first. */
function laterCopies(key: string): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const candidate = storage.key(i);
    if (candidate?.startsWith(`${recoveryKey(key)}:`)) keys.push(candidate);
  }
  return keys.sort();
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = installMemoryStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loading a list with a broken item", () => {
  it("keeps the good cycles and stashes the raw history before dropping the bad one", () => {
    const raw = JSON.stringify([cycle("c1"), null]);
    storage.setItem("candito-history", raw);

    const history = loadHistory();

    expect(history.map((c) => c.id)).toEqual(["c1"]);
    expect(history[0]?.workoutLogs["w0-d0"]?.notes).toBe("PR");
    expect(storage.getItem(recoveryKey("candito-history"))).toBe(raw);
  });

  it("keeps the good free-training days and stashes the raw list", () => {
    const raw = JSON.stringify([freeDay("d1"), 42, { id: "d2" }]);
    storage.setItem("candito-free-training-days", raw);

    expect(loadFreeTrainingDays().map((day) => day.id)).toEqual(["d1"]);
    expect(storage.getItem(recoveryKey("candito-free-training-days"))).toBe(raw);
  });

  it("keeps the first corrupt copy of a key, and a later different one too", () => {
    const first = JSON.stringify([cycle("c1"), null]);
    storage.setItem("candito-history", first);
    loadHistory();
    // The app saved the good part back; months later another item breaks.
    const second = JSON.stringify([cycle("c1"), cycle("c2"), "junk"]);
    storage.setItem("candito-history", second);
    loadHistory();
    loadHistory();

    expect(storage.getItem(recoveryKey("candito-history"))).toBe(first);
    const later = laterCopies("candito-history");
    expect(later.map((key) => storage.getItem(key))).toEqual([second]);
  });

  it("keeps the first copy and the newest later ones, within a limit", () => {
    const values = Array.from({ length: LATER_CORRUPT_COPIES + 3 }, (_, n) =>
      JSON.stringify([cycle(`c${n}`), `junk ${n}`]),
    );
    values.forEach((value, n) => {
      vi.setSystemTime(new Date(Date.UTC(2026, 9, 1 + n)));
      storage.setItem("candito-history", value);
      loadHistory();
    });
    vi.useRealTimers();

    expect(storage.getItem(recoveryKey("candito-history"))).toBe(values[0]);
    expect(laterCopies("candito-history").map((key) => storage.getItem(key))).toEqual(
      values.slice(-LATER_CORRUPT_COPIES),
    );
  });

  it("stashes a value that is not JSON and falls back to an empty list", () => {
    storage.setItem("candito-history", "{not json");

    expect(loadHistory()).toEqual([]);
    expect(storage.getItem(recoveryKey("candito-history"))).toBe("{not json");
  });

  it("stashes an unreadable current cycle instead of losing it silently", () => {
    storage.setItem("candito-cycle", JSON.stringify({ id: "c1" }));

    expect(loadCycle()).toBeNull();
    expect(storage.getItem(recoveryKey("candito-cycle"))).toBe(
      JSON.stringify({ id: "c1" }),
    );
  });
});

describe("keys with the wrong shape", () => {
  it("does not throw when the exercise maxes are an object", () => {
    storage.setItem("candito-cycle", JSON.stringify(cycle("c1")));
    storage.setItem("candito-exercise-maxes", "{}");

    const data = loadAppData();

    expect(data.currentCycle?.id).toBe("c1");
    expect(loadExerciseMaxes()).toEqual([]);
    expect(storage.getItem(recoveryKey("candito-exercise-maxes"))).toBe("{}");
  });

  it("does not throw when a tombstone list is an object", () => {
    storage.setItem("candito-history", JSON.stringify([cycle("c1")]));
    storage.setItem("candito-deleted-entities", JSON.stringify({ deletedCycles: {} }));

    const data = loadAppData();

    expect(data.history.map((c) => c.id)).toEqual(["c1"]);
    expect(data.deletedCycles).toEqual([]);
    expect(storage.getItem(recoveryKey("candito-deleted-entities"))).toBe(
      JSON.stringify({ deletedCycles: {} }),
    );
  });

  it("still applies the valid tombstones next to a broken one", () => {
    storage.setItem("candito-history", JSON.stringify([cycle("c1"), cycle("c2")]));
    storage.setItem(
      "candito-deleted-entities",
      JSON.stringify({
        deletedCycles: [null, { cycleId: "c2", deletedAt: "2026-06-01T00:00:00.000Z" }],
      }),
    );

    expect(loadHistory().map((c) => c.id)).toEqual(["c1"]);
  });

  it("falls back to an empty profile and catalog for non-objects", () => {
    storage.setItem("candito-profile", "null");
    storage.setItem("candito-exercises", JSON.stringify([{ id: "x", name: "X" }]));

    expect(loadProfile()).toEqual({});
    expect(loadExercises()).toEqual({});
    expect(() => loadAppData()).not.toThrow();
  });

  it("drops a catalog entry without a name but keeps the rest", () => {
    storage.setItem(
      "candito-exercises",
      JSON.stringify({
        good: { id: "good", name: "Good", category: "accessory", createdAt: "x" },
        bad: { id: "bad" },
      }),
    );

    expect(Object.keys(loadExercises())).toEqual(["good"]);
  });
});

describe("intact data", () => {
  it("round-trips through saveAppData and loadAppData without stashing anything", () => {
    storage.setItem("candito-cycle", JSON.stringify(cycle("current")));
    storage.setItem("candito-history", JSON.stringify([cycle("c1")]));
    storage.setItem("candito-free-training-days", JSON.stringify([freeDay("d1")]));
    storage.setItem("candito-profile", JSON.stringify({ bodyWeight: 80, sex: "male" }));

    const first = loadAppData();
    saveAppData(first);
    const second = loadAppData();

    expect(second).toEqual(first);
    expect(second.currentCycle?.id).toBe("current");
    expect(second.history.map((c) => c.id)).toEqual(["c1"]);
    expect(second.freeTrainingDays.map((day) => day.id)).toEqual(["d1"]);
    expect(second.profile).toEqual({ bodyWeight: 80, sex: "male" });
    for (let i = 0; i < storage.length; i++) {
      expect(storage.key(i)?.startsWith(CORRUPT_RECOVERY_PREFIX)).toBe(false);
    }
  });

  it("backfills the name of an old unnamed cycle as before", () => {
    storage.setItem(
      "candito-history",
      JSON.stringify([cycle("c1"), cycle("c2", { name: "" })]),
    );

    expect(loadHistory().map((c) => c.name)).toEqual(["Cycle c1", "Cycle 2"]);
  });
});

describe("appDataFromRaw (the Firestore document)", () => {
  it("drops broken items instead of throwing", () => {
    const data = appDataFromRaw({
      currentCycle: { id: "no-inputs" },
      history: [cycle("c1"), null, "junk"],
      profile: "nope",
      exercises: [1, 2],
      exerciseMaxes: {},
      freeTrainingDays: [freeDay("d1"), null],
      deletedCycles: {},
      deletedFreeTrainingDays: [null],
      deletedDateOverrides: "x",
    });

    expect(data.currentCycle).toBeNull();
    expect(data.history.map((c) => c.id)).toEqual(["c1"]);
    expect(data.profile).toEqual({});
    expect(data.freeTrainingDays.map((day) => day.id)).toEqual(["d1"]);
    expect(data.deletedCycles).toEqual([]);
    expect(data.deletedFreeTrainingDays).toEqual([]);
    expect(data.deletedDateOverrides).toEqual([]);
  });

  it("reads a well-formed document as before", () => {
    const data = appDataFromRaw({
      currentCycle: cycle("current"),
      history: [cycle("c1")],
      profile: { bodyWeight: 80 },
      deletedCycles: [{ cycleId: "c1", deletedAt: "2026-06-01T00:00:00.000Z" }],
    });

    expect(data.currentCycle?.id).toBe("current");
    expect(data.history).toEqual([]);
    expect(data.profile).toEqual({ bodyWeight: 80 });
    expect(data.deletedCycles).toHaveLength(1);
  });
});

describe("the safety copy", () => {
  it("round-trips the data from before a sync removed something", () => {
    const data = appDataFromRaw({ currentCycle: cycle("c1"), freeTrainingDays: [freeDay("d1")] });

    expect(saveSafetyCopy({ savedAt: "2026-10-16T12:00:00.000Z", data })).toBe(true);
    const copy = loadSafetyCopy();

    expect(copy?.savedAt).toBe("2026-10-16T12:00:00.000Z");
    expect(copy?.data).toEqual(data);
    clearSafetyCopy();
    expect(loadSafetyCopy()).toBeNull();
  });

  it("is not stored when it would leave too little room for the data itself", () => {
    storage.setItem("other-app-photos", "x".repeat(2_400_000));

    expect(
      saveSafetyCopy({ savedAt: "2026-10-16T12:00:00.000Z", data: appDataFromRaw({ currentCycle: cycle("c1") }) }),
    ).toBe(false);
    expect(loadSafetyCopy()).toBeNull();
  });

  it("reports a full storage instead of throwing", () => {
    storage.setItem = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };

    expect(
      saveSafetyCopy({ savedAt: "2026-10-16T12:00:00.000Z", data: appDataFromRaw({}) }),
    ).toBe(false);
  });
});
