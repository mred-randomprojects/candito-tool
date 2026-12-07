import { describe, expect, it } from "vitest";
import type { ExerciseDefinition, FreeTrainingDay } from "../types";
import {
  approachSets,
  chooseMovement,
  completeSlot,
  createGymDay,
  doLater,
  doNow,
  gymLogOf,
  logSet,
  nextLetter,
  openGymDay,
  sessionsThisWeek,
  skipSlot,
  startSession,
  finishSession,
  reopenSession,
  setsForSlot,
  updateSet,
  backToList,
  slotOutcome,
} from "./gymSession";
import type { GymLetter } from "../types";

const NOW = "2026-12-07T17:30:00.000Z";

function newSession(
  letter: GymLetter,
  days: FreeTrainingDay[],
  date: string,
  exercises: Record<string, ExerciseDefinition> = {},
  id = `${letter}-${date}`,
) {
  return createGymDay(letter, days, exercises, date, `${date}T17:30:00.000Z`, id);
}

/** A finished session where every slot logged `reps` (or the target) at the target weight. */
function doSession(
  letter: GymLetter,
  days: FreeTrainingDay[],
  date: string,
  repsFor: (slotId: string, target: number[]) => number[] = (_, target) => target,
): FreeTrainingDay {
  let { day } = newSession(letter, days, date);
  day = startSession(day, NOW);
  const gym = gymLogOf(day)!;
  for (const slotId of [...gym.queue]) {
    const slot = gymLogOf(day)!.slots[slotId];
    for (const reps of repsFor(slotId, slot.target.reps)) {
      day = logSet(day, slotId, { weight: slot.weight ?? 10, reps });
    }
    day = completeSlot(day, slotId, NOW);
  }
  return finishSession(day, NOW);
}

describe("createGymDay", () => {
  it("starts from the plan's start weights and creates missing exercises", () => {
    const { day, newExercises } = newSession("A", [], "2026-12-07");
    const gym = gymLogOf(day)!;
    expect(gym.queue).toEqual(["A1", "A2", "A3", "A4", "A5", "A6"]);
    expect(gym.slots.A1.target).toMatchObject({ weight: 70, reps: [6, 6, 6] });
    expect(gym.slots.A2.target.weight).toBe(60);
    expect(gym.slots.A6.target.weight).toBeNull();
    expect(newExercises.map((e) => e.name)).toContain("Sentadilla");
    expect(day.text).toBeUndefined();
  });

  it("reuses an existing catalog exercise with the same name", () => {
    const existing: ExerciseDefinition = {
      id: "custom-sentadilla",
      name: "sentadilla",
      category: "lower",
      createdAt: NOW,
    };
    const { day, newExercises } = newSession("A", [], "2026-12-07", { [existing.id]: existing });
    expect(gymLogOf(day)!.slots.A1.exerciseId).toBe("custom-sentadilla");
    expect(newExercises.some((e) => e.name === "Sentadilla")).toBe(false);
  });
});

describe("progression", () => {
  it("adds the increment to exercises 1 and 2 after a full target", () => {
    const first = doSession("A", [], "2026-12-07");
    const { day } = newSession("A", [first], "2026-12-09");
    const gym = gymLogOf(day)!;
    expect(gym.slots.A1.target.weight).toBe(75);
    expect(gym.slots.A2.target.weight).toBe(62.5);
  });

  it("repeats the weight after one miss and drops 10 % after two misses at it", () => {
    const miss = (slotId: string, target: number[]) => (slotId === "A1" ? [6, 6, 4] : target);
    const first = doSession("A", [], "2026-12-07", miss);
    expect(gymLogOf(newSession("A", [first], "2026-12-09").day)!.slots.A1.target.weight).toBe(70);
    const second = doSession("A", [first], "2026-12-09", miss);
    expect(gymLogOf(newSession("A", [first, second], "2026-12-11").day)!.slots.A1.target.weight).toBe(62.5);
  });

  it("adds one rep per set to accessories, then weight at target + 2", () => {
    const first = doSession("A", [], "2026-12-07");
    const second = newSession("A", [first], "2026-12-09").day;
    expect(gymLogOf(second)!.slots.A3.target).toMatchObject({ weight: 30, reps: [11, 11, 11] });
    const atTop = doSession("A", [], "2026-12-07", (slotId, target) => (slotId === "A3" ? [12, 12, 12] : target));
    expect(gymLogOf(newSession("A", [atTop], "2026-12-09").day)!.slots.A3.target).toMatchObject({
      weight: 35,
      reps: [10, 10, 10],
    });
  });

  it("climbs the pull-up ladder only from B sessions", () => {
    const b1 = doSession("B", [], "2026-12-08");
    const a1 = doSession("A", [b1], "2026-12-09");
    const b2 = newSession("B", [b1, a1], "2026-12-10").day;
    expect(gymLogOf(b2)!.slots.B5.target.reps).toEqual([4, 3, 3, 3, 3]);
    expect(gymLogOf(newSession("A", [b1, a1], "2026-12-10").day)!.slots.A5.target).toMatchObject({
      weight: 0,
      reps: [3, 3, 3, 3, 3],
    });
  });

  it("tracks the alternative's weights separately from the original", () => {
    let { day } = newSession("A", [], "2026-12-07");
    const switched = chooseMovement(day, "A2", "alternative", [], {}, NOW);
    day = switched.day;
    const slot = gymLogOf(day)!.slots.A2;
    expect(slot.choice).toBe("alternative");
    expect(slot.target.weight).toBeNull();
    expect(switched.newExercises.map((e) => e.name)).toEqual(["Press de pecho en máquina"]);
    expect(gymLogOf(day)!.events[gymLogOf(day)!.events.length - 1]).toMatchObject({ kind: "alternative", slotId: "A2" });
  });
});

describe("order and record", () => {
  it("moves a busy station to the end and picks any one to do now", () => {
    let { day } = newSession("B", [], "2026-12-08");
    day = doLater(day, "B1", NOW);
    expect(gymLogOf(day)!.queue).toEqual(["B2", "B3", "B4", "B5", "B6", "B1"]);
    day = doNow(day, "B5", NOW);
    expect(gymLogOf(day)!.queue[0]).toBe("B5");
    day = skipSlot(day, "B5", NOW);
    expect(gymLogOf(day)!.slots.B5.status).toBe("skipped");
    expect(gymLogOf(day)!.events.map((e) => e.kind)).toEqual(["later", "now", "skip"]);
  });

  it("logs exercises in the order they were done", () => {
    let { day } = newSession("A", [], "2026-12-07");
    day = logSet(day, "A3", { weight: 30, reps: 10 });
    day = logSet(day, "A1", { weight: 70, reps: 6 });
    const ids = day.exerciseLogs.map((log) => log.exerciseId);
    expect(ids).toEqual([gymLogOf(day)!.slots.A3.exerciseId, gymLogOf(day)!.slots.A1.exerciseId]);
  });

  it("reopening a finished session brings skipped slots back", () => {
    let { day } = newSession("A", [], "2026-12-07");
    for (const id of ["A1", "A2", "A3", "A4", "A5"]) day = completeSlot(day, id, NOW);
    day = skipSlot(day, "A6", NOW);
    day = finishSession(day, NOW);
    expect(gymLogOf(reopenSession(day, NOW))!.queue).toEqual(["A6"]);
  });
});

describe("week and sequence", () => {
  it("alternates letters and counts Monday-to-Sunday sessions with sets", () => {
    const a = doSession("A", [], "2026-12-07");
    const b = doSession("B", [a], "2026-12-09");
    const empty = newSession("A", [a, b], "2026-12-10").day;
    const days = [a, b, empty];
    expect(nextLetter([a])).toBe("B");
    expect(nextLetter(days)).toBe("A");
    expect(sessionsThisWeek(days, "2026-12-13")).toBe(2);
    expect(sessionsThisWeek(days, "2026-12-14")).toBe(0);
    expect(openGymDay(days)?.id).toBe(empty.id);
  });
});

describe("approachSets", () => {
  it("bar, half and three quarters rounded to 2.5, without repeats", () => {
    expect(approachSets(70)).toEqual([
      { weight: 20, reps: 8 },
      { weight: 35, reps: 5 },
      { weight: 52.5, reps: 3 },
    ]);
    expect(approachSets(42.5)).toEqual([
      { weight: 20, reps: 8 },
      { weight: 32.5, reps: 3 },
    ]);
    expect(approachSets(null)).toEqual([]);
  });
});

describe("corrections", () => {
  it("edits a logged set and brings a skipped slot back to the list", () => {
    let { day } = newSession("A", [], "2026-12-07");
    day = logSet(day, "A1", { weight: 70, reps: 6 });
    day = updateSet(day, "A1", 0, { weight: 72.5, reps: 5 });
    expect(setsForSlot(day, "A1")).toEqual([{ weight: 72.5, reps: 5 }]);
    day = skipSlot(day, "A2", NOW);
    day = backToList(day, "A2", NOW);
    const gym = gymLogOf(day)!;
    expect(gym.slots.A2.status).toBe("pending");
    expect(gym.queue[gym.queue.length - 1]).toBe("A2");
  });
});

describe("another exercise and outcomes", () => {
  it("switches to any exercise by name, moving the sets logged under the wrong one", () => {
    let { day } = newSession("A", [], "2026-12-07");
    day = startSession(day, NOW);
    day = logSet(day, "A2", { weight: 50, reps: 6 });
    day = logSet(day, "A2", { weight: 50, reps: 8 });
    const moved = chooseMovement(day, "A2", "custom", [], {}, NOW, {
      customName: "Press inclinado con barra",
      moveSets: true,
    });
    const slot = gymLogOf(moved.day)!.slots.A2;
    expect(slot.choice).toBe("custom");
    expect(slot.customName).toBe("Press inclinado con barra");
    expect(slot.weight).toBe(50);
    expect(slot.target.weight).toBeNull();
    expect(moved.newExercises.map((e) => e.name)).toEqual(["Press inclinado con barra"]);
    expect(setsForSlot(moved.day, "A2")).toEqual([
      { weight: 50, reps: 6 },
      { weight: 50, reps: 8 },
    ]);
    expect(moved.day.exerciseLogs.some((log) => log.exerciseId === gymLogOf(day)!.slots.A2.exerciseId)).toBe(false);

    const kept = chooseMovement(day, "A2", "custom", [], {}, NOW, { customName: "Press inclinado con barra" });
    expect(setsForSlot(kept.day, "A2")).toEqual([]);
    expect(kept.day.exerciseLogs).toHaveLength(1);
  });

  it("an empty custom name changes nothing", () => {
    const { day } = newSession("A", [], "2026-12-07");
    expect(chooseMovement(day, "A2", "custom", [], {}, NOW, { customName: "  " }).day).toBe(day);
  });

  it("tells met from under the target", () => {
    let { day } = newSession("A", [], "2026-12-07");
    day = startSession(day, NOW);
    expect(slotOutcome(day, "A1")).toBe("none");
    for (const reps of [6, 6, 6]) day = logSet(day, "A1", { weight: 70, reps });
    expect(slotOutcome(day, "A1")).toBe("met");
    day = updateSet(day, "A1", 2, { weight: 70, reps: 5 });
    expect(slotOutcome(day, "A1")).toBe("under");
    for (const reps of [8, 8, 8]) day = logSet(day, "A2", { weight: 50, reps });
    expect(slotOutcome(day, "A2")).toBe("under");
  });
});
