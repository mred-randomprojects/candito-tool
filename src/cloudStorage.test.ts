import { beforeEach, describe, expect, it, vi } from "vitest";
import { serverTimestamp } from "firebase/firestore";
import { ensureExerciseData } from "./exerciseCatalog";
import {
  CloudDocumentTooLargeError,
  cloudDocWarning,
  firestoreDocumentBytes,
  isDocumentTooLargeError,
} from "./cloudDocSize";
import type { AppData, CycleData } from "./types";

/** The document as the fake transaction holds it, and the writes it got. */
const fake = vi.hoisted(() => ({
  raw: null as Record<string, unknown> | null,
  writes: [] as Record<string, unknown>[],
}));

vi.mock("./firebase", () => ({ db: {} }));
vi.mock("firebase/firestore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...actual,
    doc: () => ({ path: "users/u/data/appData" }),
    runTransaction: async (
      _db: unknown,
      update: (transaction: {
        get: () => Promise<{ exists: () => boolean; data: () => Record<string, unknown> | null }>;
        set: (_ref: unknown, payload: Record<string, unknown>) => void;
      }) => Promise<unknown>,
    ) =>
      update({
        get: async () => ({ exists: () => fake.raw != null, data: () => fake.raw }),
        set: (_ref, payload) => {
          fake.writes.push(payload);
        },
      }),
  };
});

const { saveCloudData } = await import("./cloudStorage");

function cycle(notes: string): CycleData {
  return {
    id: "c1",
    name: "Cycle 1",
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
    workoutLogs: {
      "w0-d0": {
        completed: true,
        startedAt: null,
        completedAt: "2026-06-01T11:00:00.000Z",
        exerciseLogs: [],
        notes,
        updatedAt: "2026-06-01T11:00:00.000Z",
      },
    },
  };
}

function stored(data: AppData): Record<string, unknown> {
  return JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
}

beforeEach(() => {
  fake.raw = null;
  fake.writes = [];
});

describe("firestoreDocumentBytes", () => {
  it("matches Firestore's documented example (147 bytes)", () => {
    expect(
      firestoreDocumentBytes(
        { type: "Personal", done: false, priority: 1, description: "Learn Cloud Firestore" },
        ["users", "jeff", "tasks", "my_task_id"],
      ),
    ).toBe(147);
  });

  it("counts a serverTimestamp() as a timestamp and UTF-8 text by bytes", () => {
    expect(firestoreDocumentBytes({ updatedAt: serverTimestamp() }, ["a"])).toBe(2 + 16 + 10 + 8 + 32);
    expect(firestoreDocumentBytes({ n: "é" }, ["a"])).toBe(2 + 16 + 2 + 3 + 32);
  });
});

describe("saveCloudData", () => {
  it("writes the first document and reports its size", async () => {
    const result = await saveCloudData("u", ensureExerciseData({ currentCycle: cycle("first") }));

    expect(fake.writes).toHaveLength(1);
    expect(result.bytes).toBeGreaterThan(0);
  });

  it("writes nothing when the cloud already holds the same data", async () => {
    const data = ensureExerciseData({ currentCycle: cycle("same") });
    fake.raw = stored(data);

    const result = await saveCloudData("u", data);

    expect(fake.writes).toHaveLength(0);
    expect(result.data.currentCycle?.workoutLogs["w0-d0"]?.notes).toBe("same");
  });

  it("refuses a document over 1 MiB instead of sending it to be rejected", async () => {
    const huge = ensureExerciseData({ currentCycle: cycle("x".repeat(1_100_000)) });

    await expect(saveCloudData("u", huge)).rejects.toBeInstanceOf(CloudDocumentTooLargeError);
    expect(fake.writes).toHaveLength(0);
  });
});

describe("document size messages", () => {
  it("recognizes Firestore's own size rejection", () => {
    expect(
      isDocumentTooLargeError({
        code: "invalid-argument",
        message: "Document cannot be written because its size (1,100,000 bytes) exceeds the maximum allowed size of 1,048,576 bytes.",
      }),
    ).toBe(true);
    expect(isDocumentTooLargeError({ code: "unavailable", message: "offline" })).toBe(false);
  });

  it("warns from 75% of the limit", () => {
    expect(cloudDocWarning(167_285)).toBeNull();
    expect(cloudDocWarning(800_000)).toContain("76% full");
  });
});
