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
  slotsInDoneOrder,
  pastChoicesForSlot,
  setSlotNote,
  setSetNote,
  setNotesForSlot,
  setSessionNote,
  computeTarget,
  setMeetsTarget,
  lastNotesForExercise,
  gymDaysInARowBefore,
  recentSetsForExercise,
  setTiredLegs,
  startMinimumSession,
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
    expect(gym.slots.A1.target.weight).toBe(72.5);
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
    expect(openGymDay(days, "2026-12-10")?.id).toBe(empty.id);
    // a past session reopened to correct it is not offered as «Seguir»
    const reopenedA = reopenSession(a, NOW);
    expect(gymLogOf(reopenedA)!.finishedAt).toBeNull();
    expect(openGymDay([reopenedA, b], "2026-12-10")).toBeNull();
    expect(openGymDay([reopenedA, b], "2026-12-07")?.id).toBe(a.id);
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

describe("feedback of the first B", () => {
  it("lowers the weight with Epley when the miss was big, keeps it when it was close", () => {
    const militar = (reps: number[]) =>
      doSession("B", [], "2026-12-09", (slotId, target) => (slotId === "B2" ? reps : target));
    // 42,5×4 → Epley ≈ 48 → 6 reps with 40
    const far = gymLogOf(newSession("B", [militar([4, 4, 4])], "2026-12-11").day)!.slots.B2.target;
    expect(far.weight).toBe(40);
    expect(far.reason).toContain("lejos");
    // Max's real session: 40×4 → 37,5
    let real = startSession(newSession("B", [], "2026-12-09").day, NOW);
    for (let i = 0; i < 3; i++) real = logSet(real, "B2", { weight: 40, reps: 4 });
    expect(gymLogOf(newSession("B", [finishSession(real, NOW)], "2026-12-11").day)!.slots.B2.target.weight).toBe(37.5);
    const close = newSession("B", [militar([5, 5, 5])], "2026-12-11").day;
    expect(gymLogOf(close)!.slots.B2.target.weight).toBe(42.5);
    void computeTarget;
  });

  it("orders the summary by when each exercise was first closed", () => {
    let { day } = newSession("B", [], "2026-12-09");
    day = startSession(day, NOW);
    day = logSet(day, "B1", { weight: 140, reps: 8 });
    day = completeSlot(day, "B1", NOW);
    day = logSet(day, "B2", { weight: 40, reps: 4 });
    day = completeSlot(day, "B2", NOW);
    day = doLater(day, "B3", NOW);
    for (const id of ["B4", "B5", "B6"]) day = completeSlot(day, id, NOW);
    day = doNow(day, "B3", NOW);
    day = skipSlot(day, "B3", NOW);
    day = doNow(day, "B2", NOW);
    day = completeSlot(day, "B2", NOW);
    expect(slotsInDoneOrder(day)).toEqual(["B1", "B2", "B4", "B5", "B6", "B3"]);
  });

  it("keeps notes on the session, the exercise and each set", () => {
    let { day } = newSession("B", [], "2026-12-09");
    day = startSession(day, NOW);
    day = logSet(day, "B1", { weight: 140, reps: 8 });
    day = logSet(day, "B1", { weight: 140, reps: 8 });
    day = setSlotNote(day, "B1", " El banco se movía ");
    day = setSetNote(day, "B1", 1, "la última, lenta");
    day = setSessionNote(day, "Dos barras en el rack");
    expect(gymLogOf(day)!.slots.B1.note).toBe("El banco se movía");
    expect(setNotesForSlot(day, "B1")).toEqual(["", "la última, lenta"]);
    expect(gymLogOf(day)!.note).toBe("Dos barras en el rack");
    expect(gymLogOf(setSlotNote(day, "B1", "  "))!.slots.B1.note).toBeUndefined();
  });

  it("offers what was done before in the slot, newest first, without repeats", () => {
    const first = doSession("B", [], "2026-12-09");
    let { day } = newSession("B", [first], "2026-12-11");
    day = startSession(day, NOW);
    day = chooseMovement(day, "B1", "custom", [first], {}, NOW, { customName: "Empuje de cadera desde el piso" }).day;
    day = logSet(day, "B1", { weight: 140, reps: 8 });
    const past = pastChoicesForSlot([first, day], "B", "B1");
    expect(past).toEqual([
      { choice: "custom", customName: "Empuje de cadera desde el piso", date: "2026-12-11" },
      { choice: "primary", customName: undefined, date: "2026-12-09" },
    ]);
  });
});

describe("heavier than the target", () => {
  const target = { weight: 8, reps: [16, 16, 15], reason: "" };
  it("meets it with enough estimated strength (9 kg × 15 against 8 kg × 16)", () => {
    expect(setMeetsTarget(target, { weight: 9, reps: 15 }, 0)).toBe(true);
    expect(setMeetsTarget(target, { weight: 9, reps: 15 }, 2)).toBe(true);
  });
  it("is still short with far fewer reps", () => {
    expect(setMeetsTarget(target, { weight: 9, reps: 10 }, 0)).toBe(false);
  });
  it("same weight needs the reps, lighter never meets", () => {
    expect(setMeetsTarget(target, { weight: 8, reps: 15 }, 0)).toBe(false);
    expect(setMeetsTarget(target, { weight: 7, reps: 20 }, 0)).toBe(false);
  });
  it("body weight compares reps only", () => {
    const bodyweight = { weight: 0, reps: [5], reason: "" };
    expect(setMeetsTarget(bodyweight, { weight: 2.5, reps: 3 }, 0)).toBe(false);
    expect(setMeetsTarget(bodyweight, { weight: 2.5, reps: 5 }, 0)).toBe(true);
  });
});

describe("last notes for an exercise", () => {
  it("brings the exercise and set notes of the last session that did it", () => {
    let { day } = newSession("A", [], "2026-12-16");
    day = startSession(day, NOW);
    day = logSet(day, "A3", { weight: 35, reps: 10 });
    day = logSet(day, "A3", { weight: 35, reps: 10 });
    day = setSetNote(day, "A3", 1, "pin 4 arriba y abajo");
    day = setSlotNote(day, "A3", "palanca un pin más cerca");
    day = finishSession(day, NOW);
    const exerciseId = gymLogOf(day)!.slots.A3.exerciseId;
    const next = newSession("A", [day], "2026-12-18").day;
    expect(lastNotesForExercise(exerciseId, [day, next], next.id)).toEqual({
      date: "2026-12-16",
      notes: ["palanca un pin más cerca", "Serie 2: pin 4 arriba y abajo"],
    });
    expect(lastNotesForExercise(gymLogOf(day)!.slots.A1.exerciseId, [day, next], next.id)).toBeNull();
  });
});

describe("lateral raises: 12 up to 15, then +1 kg", () => {
  it("goes up a kilo once 3×15 is done and back to 3×12", () => {
    // 9 kg × 15 ×3 (16 Dec 2026): no start weight, so the helper logs 10 kg; the rule is the same.
    const first = doSession("A", [], "2026-12-16", (slotId, target) => (slotId === "A6" ? [15, 15, 15] : target));
    const weight = gymLogOf(first)!.slots.A6.weight ?? 10;
    const next = gymLogOf(newSession("A", [first], "2026-12-18").day)!.slots.A6.target;
    expect(next.weight).toBe(weight + 1);
    expect(next.reps).toEqual([12, 12, 12]);
    const short = doSession("A", [], "2026-12-16", (slotId, target) => (slotId === "A6" ? [13, 13, 12] : target));
    expect(gymLogOf(newSession("A", [short], "2026-12-18").day)!.slots.A6.target.reps).toEqual([14, 14, 13]);
  });
});

describe("days in a row and tired legs", () => {
  const target = (day: FreeTrainingDay, slotId: string) => gymLogOf(day)!.slots[slotId].target;

  it("holds exercises 1 and 2 the day after another session, and only those", () => {
    const a = doSession("A", [], "2026-12-16");
    const b = doSession("B", [a], "2026-12-17");
    const { day } = newSession("A", [a, b], "2026-12-18");
    expect(gymDaysInARowBefore([a, b], "2026-12-18")).toBe(2);
    expect(target(day, "A1").weight).toBe(70);
    expect(target(day, "A1").reason).toContain("ayer");
    expect(target(day, "A2").weight).toBe(60);
    expect(target(day, "A3").reps).toEqual([11, 11, 11]);
    expect(target(newSession("A", [a, b], "2026-12-19").day, "A1").weight).toBe(72.5);
  });

  it("after a jump that failed, goes to the step that was skipped (72,5 → 77,5 → 75)", () => {
    const squat = (days: FreeTrainingDay[], date: string, weight: number, reps: number[]) => {
      let day = startSession(newSession("A", days, date).day, NOW);
      for (const count of reps) day = logSet(day, "A1", { weight, reps: count });
      return finishSession(day, NOW);
    };
    const met = squat([], "2026-12-18", 72.5, [6, 6, 6]);
    const failed = squat([met], "2026-12-22", 77.5, [4, 5, 4]);
    expect(target(newSession("A", [met, failed], "2026-12-28").day, "A1")).toMatchObject({ weight: 75, reps: [6, 6, 6] });
    // Missing at the right step keeps it.
    const close = squat([met], "2026-12-22", 75, [6, 6, 5]);
    expect(target(newSession("A", [met, close], "2026-12-28").day, "A1").weight).toBe(75);
  });

  it("tired legs: a leg set less and no more weight, the rest as usual, and it can be turned off", () => {
    const a = doSession("A", [], "2026-12-07");
    const { day } = newSession("A", [a], "2026-12-09");
    const tired = setTiredLegs(day, true, [a]);
    expect(target(tired, "A1")).toMatchObject({ weight: 70, reps: [6, 6], light: true });
    expect(target(tired, "A3")).toMatchObject({ weight: 30, reps: [10, 10] });
    expect(target(tired, "A2")).toEqual(target(day, "A2"));
    expect(gymLogOf(setTiredLegs(tired, false, [a]))!.slots).toEqual(gymLogOf(day)!.slots);
  });

  it("a light day leaves the next target as it was", () => {
    const a = doSession("A", [], "2026-12-07");
    let light = startSession(setTiredLegs(newSession("A", [a], "2026-12-09").day, true, [a]), NOW);
    for (let i = 0; i < 2; i++) light = logSet(light, "A1", { weight: 70, reps: 6 });
    const next = newSession("A", [a, finishSession(light, NOW)], "2026-12-14").day;
    expect(target(next, "A1").weight).toBe(72.5);
    expect(target(next, "A3").reps).toEqual([11, 11, 11]);
  });

  it("the minimum session keeps exercises 1 and 2 and skips the rest", () => {
    const gym = gymLogOf(startMinimumSession(newSession("B", [], "2026-12-23").day, NOW))!;
    expect(gym.queue).toEqual(["B1", "B2"]);
    expect(gym.slots.B4.status).toBe("skipped");
    expect(gym.startedAt).toBe(NOW);
  });

  it("shows the last two times of an exercise, from A and B", () => {
    const a = doSession("A", [], "2026-12-18");
    const b = doSession("B", [a], "2026-12-21");
    const { day } = newSession("A", [a, b], "2026-12-22");
    const recent = recentSetsForExercise(gymLogOf(day)!.slots.A5.exerciseId, [a, b], day.id, 2);
    expect(recent.map((session) => `${session.date} ${session.letter}`)).toEqual(["2026-12-21 B", "2026-12-18 A"]);
  });

  it("more reps than the time before keeps the weight instead of −10 %", () => {
    const press = (days: FreeTrainingDay[], date: string, reps: number[]) => {
      let day = startSession(newSession("B", days, date).day, NOW);
      for (const count of reps) day = logSet(day, "B2", { weight: 40, reps: count });
      return finishSession(day, NOW);
    };
    const first = press([], "2026-12-09", [4, 4, 4]);
    const better = press([first], "2026-12-17", [6, 6, 5]);
    expect(target(newSession("B", [first, better], "2026-12-23").day, "B2").weight).toBe(40);
  });

  it("the pull-up ladder goes on from the reps really done", () => {
    const extra = doSession("B", [], "2026-12-21", (slotId, reps) => (slotId === "B5" ? [5, 3, 5, 3, 5] : reps));
    expect(target(newSession("B", [extra], "2026-12-23").day, "B5").reps).toEqual([5, 4, 5, 3, 5]);
  });
});
