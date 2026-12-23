import { describe, expect, it } from "vitest";
import type { FreeTrainingDay, GymLetter } from "../types";
import {
  chooseMovement,
  completeSlot,
  createGymDay,
  finishSession,
  gymLogOf,
  logSet,
  nextLetter,
  setLightWeek,
  setTiredLegs,
  startSession,
} from "./gymSession";
import { stalledLifts } from "./gymStall";
import { lightWeekChoice, lightWeekText, planWeeks } from "./lightWeek";

/** `offset` days after Monday 7 Dec 2026. */
function date(week: number, offset = 0): string {
  return new Date(Date.UTC(2026, 11, 7 + (week - 1) * 7 + offset)).toISOString().slice(0, 10);
}

function start(days: FreeTrainingDay[], on: string, letter: GymLetter = nextLetter(days)): FreeTrainingDay {
  return createGymDay(letter, days, {}, on, `${on}T17:30:00.000Z`, on, lightWeekChoice(days, on)).day;
}

/** Does every set as asked (`short`: one rep less) and finishes. */
function finish(days: FreeTrainingDay[], draft: FreeTrainingDay, short = false): void {
  const at = `${draft.date}T18:00:00.000Z`;
  let day = startSession(draft, `${draft.date}T17:31:00.000Z`);
  for (const [slotId, slot] of Object.entries(gymLogOf(day)!.slots)) {
    for (const reps of slot.target.reps) {
      day = logSet(day, slotId, { weight: slot.target.weight ?? 10, reps: short ? reps - 1 : reps });
    }
    day = completeSlot(day, slotId, at);
  }
  days.push(finishSession(day, at));
}

/** Weeks with this many sessions each (Monday, Wednesday, Friday, Saturday). */
function weeks(...counts: number[]): FreeTrainingDay[] {
  const days: FreeTrainingDay[] = [];
  counts.forEach((count, index) => {
    for (const offset of [0, 2, 4, 5].slice(0, count)) finish(days, start(days, date(index + 1, offset)));
  });
  return days;
}

const targets = (day: FreeTrainingDay) =>
  Object.fromEntries(
    Object.entries(gymLogOf(day)!.slots).map(([id, slot]) => [id, [slot.target.weight, slot.target.reps]]),
  );

describe("the count", () => {
  it("is Max's: 2, 3 and 2 so far, first light week on 11 Jan if every week is met", () => {
    const days: FreeTrainingDay[] = [];
    const real: [string, GymLetter][] = [
      ["2026-12-07", "A"], ["2026-12-09", "B"], ["2026-12-16", "A"], ["2026-12-17", "B"],
      ["2026-12-18", "A"], ["2026-12-21", "B"], ["2026-12-22", "A"],
    ];
    for (const [on, letter] of real) finish(days, start(days, on, letter));
    expect(planWeeks(days, "2026-12-23").map((week) => [week.number, week.monday, week.sessions, week.streak])).toEqual([
      [1, "2026-12-07", 2, 0],
      [2, "2026-12-14", 3, 1],
      [3, "2026-12-21", 2, 1],
    ]);
    expect(lightWeekText(days, "2026-12-23")).toBe("1 de 4 semanas para la liviana");
    finish(days, start(days, "2026-12-23"));
    expect(lightWeekText(days, "2026-12-23")).toBe("2 de 4 semanas para la liviana");
    for (const on of ["2026-12-28", "2026-12-29", "2026-12-30", "2027-01-04", "2027-01-06", "2027-01-08"]) {
      expect(lightWeekChoice(days, on)).toBeUndefined();
      finish(days, start(days, on));
    }
    expect(lightWeekText(days, "2027-01-08")).toBe("La semana que viene es liviana");
    expect(planWeeks(days, "2027-01-11").pop()).toMatchObject({ monday: "2027-01-11", number: 6, light: true });
    expect(lightWeekText(days, "2027-01-11")).toBe("Semana liviana: 2 series en vez de 3, sin subir");
  });

  it("goes back to zero on a week below the minimum, also with no sessions, once it is over", () => {
    expect(lightWeekText(weeks(3, 3, 3, 2), date(4, 6))).toBe("3 de 4 semanas para la liviana");
    expect(lightWeekText(weeks(3, 3, 3, 2), date(5))).toBe("0 de 4 semanas para la liviana");
    expect(lightWeekText(weeks(3, 3, 3), date(5))).toBe("0 de 4 semanas para la liviana");
    expect(lightWeekText(weeks(4, 3, 4, 3), date(5))).toContain("Semana liviana");
  });

  it("starts again after a light week, and a light week turned down is the first of the next four", () => {
    const taken = weeks(3, 3, 3, 3, 3);
    expect(planWeeks(taken, date(6)).map((week) => week.light)).toEqual([false, false, false, false, true, false]);
    expect(lightWeekText(taken, date(6))).toBe("0 de 4 semanas para la liviana");

    const declined = weeks(3, 3, 3, 3);
    finish(declined, setLightWeek(start(declined, date(5)), false, declined));
    for (const offset of [2, 4]) {
      const next = start(declined, date(5, offset));
      expect(gymLogOf(next)!.lightWeek).toBe(false);
      finish(declined, next);
    }
    expect(planWeeks(declined, date(5, 4)).pop()).toMatchObject({ light: false, streak: 1 });
    expect(lightWeekChoice(declined, date(6))).toBeUndefined();
  });

  it("is empty before the plan", () => {
    expect(planWeeks([], "2026-12-01")).toEqual([]);
    expect(lightWeekText([], "2026-12-01")).toBeNull();
  });
});

describe("a light session", () => {
  it("does 2 sets of the 3-set exercises, at last time's weight and reps, and changes nothing after", () => {
    const days = weeks(3, 3, 3, 3);
    const normal = [date(5), date(5, 2)].map((on, i) =>
      targets(createGymDay(i === 0 ? "A" : "B", days, {}, on, `${on}T17:30:00.000Z`, "x").day),
    );
    const last = targets([...days].reverse().find((day) => gymLogOf(day)!.letter === "A")!);
    const light = targets(start(days, date(5), "A"));
    expect(light.A1).toEqual([last.A1[0], [6, 6]]);
    expect(light.A2).toEqual([last.A2[0], [8, 8]]);
    for (const id of ["A3", "A4", "A6"]) expect(light[id]).toEqual([last[id][0], (last[id][1] as number[]).slice(0, 2)]);
    expect(light.A5[1]).toHaveLength(5);
    const lightB = targets(start(days, date(5), "B"));
    const lastB = targets([...days].reverse().find((day) => gymLogOf(day)!.letter === "B")!);
    expect(lightB.B3).toEqual(lastB.B3);
    expect(lightB.B5).toEqual(lastB.B5);

    // Three light sessions, two of the same letter, all short: the next targets are those of before.
    for (const offset of [0, 2, 4]) finish(days, start(days, date(5, offset)), true);
    const after = ["A", "B"].map((letter) => targets(start(days, date(6), letter as GymLetter)));
    expect(after).toEqual(normal);
  });

  it("can be turned down for the normal targets, and taken back", () => {
    const days = weeks(3, 3, 3, 3);
    const day = start(days, date(5));
    const letter = gymLogOf(day)!.letter;
    const normal = createGymDay(letter, days, {}, date(5), day.createdAt, "x").day;
    const declined = setLightWeek(day, false, days);
    expect(targets(declined)).toEqual(targets(normal));
    expect(targets(setLightWeek(declined, true, days))).toEqual(targets(day));
  });

  it("does not take a second set off with tired legs, and stays light when the exercise changes", () => {
    const days = weeks(3, 3, 3, 3);
    const day = setTiredLegs(start(days, date(5), "B"), true, days);
    expect(gymLogOf(day)!.slots.B1.target.reps).toEqual([8, 8]);
    expect(gymLogOf(day)!.slots.B2.target.reps).toEqual([6, 6]);
    const { day: changed } = chooseMovement(day, "B6", "alternative", days, {}, day.createdAt);
    expect(gymLogOf(changed)!.slots.B6.target).toMatchObject({ reps: [10, 10], light: true });
  });

  it("never sets a mark or counts as a stall", () => {
    const days = weeks(3, 3, 3, 3);
    for (const offset of [0, 2, 4]) finish(days, start(days, date(5, offset)), true);
    expect(stalledLifts(days)).toEqual([]);
  });
});
