import { describe, expect, it } from "vitest";
import type { DeletedFreeTrainingDay, FreeTrainingDay } from "./types";
import { loggedSetCount } from "./gym/gymSession";
import { pruneTrash, restoredDay, trashedDays } from "./trash";

function day(id: string, sets = 1): FreeTrainingDay {
  return {
    id,
    date: "2026-12-07",
    createdAt: "2026-12-07T17:55:14.294Z",
    updatedAt: "2026-12-07T20:40:07.000Z",
    notes: "",
    exerciseLogs: [
      {
        exerciseId: "custom-sentadilla",
        notes: "",
        setLogs: Array.from({ length: sets }, () => ({ actualReps: 5, actualWeight: 70, difficulty: null, notes: "" })),
      },
    ],
  };
}
const NOW = new Date("2026-12-10T11:00:00.000Z");

describe("trash", () => {
  it("lists deleted days that carry their data, and brings them back under a new id", () => {
    const deleted: DeletedFreeTrainingDay[] = [
      { dayId: "a", deletedAt: "2026-12-10T10:55:06.756Z", day: day("a", 20) },
      { dayId: "empty", deletedAt: "2026-12-09T16:13:15.807Z" },
    ];
    const trash = trashedDays(deleted, [], NOW);
    expect(trash.map((entry) => entry.dayId)).toEqual(["a"]);
    const back = restoredDay(trash[0], deleted, [], "2026-12-10T11:00:00.000Z");
    expect(back.id).toBe("a~r1");
    expect(loggedSetCount(back)).toBe(20);
    // once back (here or synced from another device), it leaves the trash
    expect(trashedDays(deleted, [back], NOW)).toEqual([]);
  });

  it("restores a day deleted twice as the next ~rN and does not list the first copy again", () => {
    const deleted: DeletedFreeTrainingDay[] = [
      { dayId: "a", deletedAt: "2026-12-01T10:00:00.000Z", day: day("a") },
      { dayId: "a~r1", deletedAt: "2026-12-05T10:00:00.000Z", day: day("a~r1") },
    ];
    const trash = trashedDays(deleted, [], NOW);
    expect(trash.map((entry) => entry.dayId)).toEqual(["a~r1"]);
    expect(restoredDay(trash[0], deleted, [], "x").id).toBe("a~r2");
  });

  it("keeps the data 30 days, then only the tombstone", () => {
    const old: DeletedFreeTrainingDay = { dayId: "old", deletedAt: "2026-11-01T00:00:00.000Z", day: day("old") };
    const recent: DeletedFreeTrainingDay = { dayId: "new", deletedAt: "2026-12-01T00:00:00.000Z", day: day("new") };
    expect(trashedDays([old, recent], [], NOW).map((entry) => entry.dayId)).toEqual(["new"]);
    expect(pruneTrash([old, recent], NOW)).toEqual([{ dayId: "old", deletedAt: old.deletedAt }, recent]);
  });
});
