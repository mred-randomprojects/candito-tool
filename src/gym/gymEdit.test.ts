import { describe, expect, it } from "vitest";
import type { ExerciseDefinition, FreeTrainingDay } from "../types";
import { mergeAppData } from "../mergeAppData";
import { ensureExerciseData } from "../exerciseCatalog";
import { applySessionEdit, GymEditError, type SessionEdit } from "./gymEdit";
import { createGymDay, finishSession, gymLogOf, logSet, setsForSlot, slotOutcome, startSession, completeSlot, isMinimumSession } from "./gymSession";

const NOW = "2026-12-10T20:00:00.000Z";
let created = 0;
const clock = (now = NOW, today = "2026-12-10") => ({ now, today, id: `new-${(created += 1)}` });
const sets = (weight: number, ...reps: number[]) => reps.map((count) => ({ weight, reps: count }));

function save(
  days: FreeTrainingDay[],
  exercises: Record<string, ExerciseDefinition>,
  edit: Partial<SessionEdit>,
  at = clock(),
) {
  const result = applySessionEdit(days, exercises, { date: "2026-12-10", exercises: [], ...edit }, at);
  return {
    ...result,
    days: [result.day, ...days.filter((day) => day.id !== result.day.id)],
    catalog: { ...exercises, ...Object.fromEntries(result.newExercises.map((exercise) => [exercise.id, exercise])) },
  };
}

const fullA = {
  letter: "A" as const,
  finish: true,
  exercises: [
    { exercise: "sentadilla", sets: sets(70, 6, 6, 6) },
    { exercise: "banca", sets: sets(60, 8, 8, 7) },
    { exercise: "dominadas", sets: [{ reps: 3 }, { reps: 3 }, { reps: 3 }, { reps: 3 }, { reps: 3 }] },
  ],
};

describe("applySessionEdit, a new training", () => {
  it("leaves the same day as tapping it in the app", () => {
    const edited = save([], {}, { letter: "A", finish: true, exercises: [fullA.exercises[0]] }, { ...clock(), id: "new" });
    let tapped = createGymDay("A", [], {}, "2026-12-10", NOW, "new").day;
    tapped = startSession(tapped, NOW);
    for (const reps of [6, 6, 6]) tapped = logSet(tapped, "A1", { weight: 70, reps });
    tapped = finishSession(completeSlot(tapped, "A1", NOW), NOW);
    expect(edited.day).toEqual({ ...tapped, updatedAt: NOW });
  });

  it("takes the letter that was due and only the days before it", () => {
    const first = save([], {}, { ...fullA, date: "2026-12-07" });
    const second = save(first.days, first.catalog, { exercises: [{ exercise: "hip thrust", sets: sets(95, 8, 8, 8) }] });
    expect(gymLogOf(second.day)?.letter).toBe("B");
    const late = save(second.days, second.catalog, { date: "2026-12-09", letter: "A", exercises: [fullA.exercises[0]] });
    expect(gymLogOf(late.day)?.slots.A1.target.weight).toBe(72.5);
    expect(gymLogOf(late.day)?.finishedAt).not.toBeNull();
  });

  it("goes into the empty start of the day instead of a second one", () => {
    const start = createGymDay("A", [], {}, "2026-12-10", "2026-12-10T10:00:00.000Z", "open");
    const catalog = Object.fromEntries(start.newExercises.map((exercise) => [exercise.id, exercise]));
    const result = save([start.day], catalog, { exercises: [{ exercise: "A1", sets: sets(70, 6) }] });
    expect(result.day.id).toBe("open");
    expect(gymLogOf(result.day)?.finishedAt).toBeNull();
    expect(gymLogOf(result.day)?.slots.A1.status).toBe("pending");
    const more = save(result.days, result.catalog, { exercises: [{ exercise: "A1", addSets: sets(70, 6, 5) }] });
    expect(setsForSlot(more.day, "A1").map((set) => set.reps)).toEqual([6, 6, 5]);
    expect(gymLogOf(more.day)?.slots.A1.status).toBe("done");
  });

  it("starts the minimum session as the app does", () => {
    const { day } = save([], {}, { ...fullA, minimum: true, exercises: fullA.exercises.slice(0, 2) });
    const gym = gymLogOf(day);
    expect(gym != null && isMinimumSession(gym)).toBe(true);
    expect(gym?.queue).toEqual([]);
  });

  it("logs another exercise in the slot, known or not", () => {
    const { day } = save([], {}, {
      letter: "A",
      exercises: [
        { exercise: "press inclinado con barra", sets: sets(50, 8, 8) },
        { exercise: "Curl con banda", slot: "A3", sets: sets(10, 12) },
      ],
    });
    const slots = gymLogOf(day)?.slots;
    expect(slots?.A2).toMatchObject({ choice: "custom", customName: "Press inclinado con barra" });
    expect(slots?.A3).toMatchObject({ choice: "custom", customName: "Curl con banda" });
    expect(setsForSlot(day, "A3")).toEqual([{ weight: 10, reps: 12 }]);
  });
});

describe("applySessionEdit, a correction", () => {
  const logged = save([], {}, { ...fullA, exercises: [{ ...fullA.exercises[0], sets: [{ weight: 70, reps: 6, note: "fría" }, ...sets(70, 6, 5)] }, ...fullA.exercises.slice(1)] });
  const later = clock("2026-12-11T09:00:00.000Z", "2026-12-11");

  it("changes one exercise and keeps notes, order, marks and everything else", () => {
    const { day, before } = save(logged.days, logged.catalog, { exercises: [{ exercise: "sentadilla", sets: sets(70, 6, 6, 6) }] }, later);
    expect(slotOutcome(logged.day, "A1")).toBe("under");
    expect(slotOutcome(day, "A1")).toBe("met");
    expect(day.exerciseLogs[0].setLogs[0].notes).toBe("fría");
    expect(day.exerciseLogs.slice(1)).toEqual(logged.day.exerciseLogs.slice(1));
    expect(gymLogOf(day)?.events).toEqual(gymLogOf(logged.day)?.events);
    expect(gymLogOf(day)?.finishedAt).toBe(NOW);
    expect(before).toEqual(logged.day);
  });

  it("corrects a single set and leaves the rest of it alone", () => {
    const { day } = save(logged.days, logged.catalog, { exercises: [{ exercise: "sentadilla", fixSets: [{ set: 1, reps: 7 }] }] }, later);
    expect(setsForSlot(day, "A1").map((set) => set.reps)).toEqual([7, 6, 5]);
    expect(day.exerciseLogs[0].setLogs[0]).toMatchObject({ notes: "fría", actualWeight: 70 });
    expect(() => save(logged.days, logged.catalog, { exercises: [{ exercise: "A1", fixSets: [{ set: 4, reps: 7 }] }] }, later)).toThrow(GymEditError);
  });

  it("skips what was not named", () => {
    const { day } = save(logged.days, logged.catalog, { skipRest: true }, later);
    expect(gymLogOf(day)?.queue).toEqual([]);
    expect(gymLogOf(day)?.slots.A2.status).toBe("done");
    expect(gymLogOf(day)?.slots.A6.status).toBe("skipped");
  });

  it("moves the sets when they were of another exercise, or keeps both", () => {
    const moved = save(logged.days, logged.catalog, { exercises: [{ exercise: "press de pecho en máquina" }] }, later);
    expect(setsForSlot(moved.day, "A2").map((set) => set.reps)).toEqual([8, 8, 7]);
    const both = save(logged.days, logged.catalog, { exercises: [{ exercise: "press de pecho en máquina", addSets: sets(40, 8), moveSets: false }] }, later);
    expect(setsForSlot(both.day, "A2")).toEqual(sets(40, 8));
    expect(both.day.exerciseLogs).toHaveLength(logged.day.exerciseLogs.length + 1);
  });

  it("empties and skips an exercise, and brings a skipped one back", () => {
    const skipped = save(logged.days, logged.catalog, { exercises: [{ exercise: "banca", sets: [], skipped: true }] }, later);
    expect(gymLogOf(skipped.day)?.slots.A2.status).toBe("skipped");
    const back = save(skipped.days, skipped.catalog, { exercises: [{ exercise: "banca", sets: sets(60, 8) }] }, later);
    expect(gymLogOf(back.day)?.slots.A2.status).toBe("done");
    expect(gymLogOf(back.day)?.finishedAt).toBe(NOW);
  });

  it("refuses what it cannot place", () => {
    const bad: Partial<SessionEdit>[] = [
      { exercises: [{ exercise: "peso muerto", sets: sets(100, 5) }] },
      { exercises: [{ exercise: "sentadilla", sets: [{ reps: 6 }] }] },
      { exercises: [{ exercise: "sentadilla", sets: sets(70, 0) }] },
      { exercises: [{ exercise: "sentadilla", sets: sets(7000, 6) }] },
      { exercises: [{ exercise: "sentadilla", skipped: true }] },
      { exercises: [{ exercise: "A1", sets: sets(70, 6) }, { exercise: "sentadilla", sets: sets(75, 6) }] },
      { tiredLegs: true },
      { date: "2026-12-12" },
    ];
    for (const edit of bad) expect(() => save(logged.days, logged.catalog, edit, later)).toThrow(GymEditError);
  });
});

describe("an edit from outside against the phone", () => {
  const base = save([], {}, fullA).day;
  const phone = (day: FreeTrainingDay, at: string): FreeTrainingDay => ({ ...logSet(day, "A6", { weight: 9, reps: 12 }), updatedAt: at });
  const edit = (day: FreeTrainingDay, now: string, reps: number) =>
    applySessionEdit([day], {}, { date: day.date, exercises: [{ exercise: "A1", sets: sets(70, reps) }] }, clock(now)).day;
  const app = (day: FreeTrainingDay) => ensureExerciseData({ freeTrainingDays: [day] });
  const merged = (a: FreeTrainingDay, b: FreeTrainingDay) =>
    [mergeAppData(app(a), app(b), "local"), mergeAppData(app(a), app(b), "cloud"), mergeAppData(app(b), app(a), "local"), mergeAppData(app(b), app(a), "cloud")]
      .map((data) => data.freeTrainingDays[0]);

  it("wins over the version it was made on, even with the clocks off", () => {
    const outside = edit({ ...base, updatedAt: "2026-12-10T23:00:00.000Z" }, "2026-12-10T21:00:00.000Z", 9);
    for (const day of merged(outside, { ...base, updatedAt: "2026-12-10T23:00:00.000Z" })) expect(day).toEqual(outside);
  });

  it("never beats a set logged on the phone that it did not know", () => {
    const outside = edit(base, "2026-12-10T21:10:00.000Z", 9);
    const offline = phone(base, "2026-12-10T21:05:00.000Z");
    for (const day of merged(outside, offline)) expect(day).toEqual(offline);
    // Nor after a second edit on top of the first.
    const second = edit(outside, "2026-12-10T21:20:00.000Z", 10);
    for (const day of merged(second, offline)) expect(day).toEqual(offline);
    for (const day of merged(second, outside)) expect(day).toEqual(second);
  });

  it("stops counting once the app edits the day again", () => {
    const outside = edit(base, "2026-12-10T21:10:00.000Z", 9);
    const after = phone(outside, "2026-12-10T21:30:00.000Z");
    const stale = phone(base, "2026-12-10T21:05:00.000Z");
    for (const day of merged(after, stale)) expect(day).toEqual(after);
    for (const day of merged(after, outside)) expect(day).toEqual(after);
  });
});
