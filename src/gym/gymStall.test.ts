import { describe, expect, it } from "vitest";
import type { FreeTrainingDay, GymLetter } from "../types";
import {
  completeSlot,
  createGymDay,
  finishSession,
  gymLogOf,
  logSet,
  setTiredLegs,
  startMinimumSession,
  startSession,
} from "./gymSession";
import { stalledLifts } from "./gymStall";

/** Weight and reps of each set; null weight: what the app asks. */
interface Done {
  weight?: number;
  reps?: number[];
}

interface Options {
  tiredLegs?: boolean;
  minimum?: boolean;
}

/** Adds a session with exercises 1 and 2; whatever is not given comes out as asked. */
function train(
  days: FreeTrainingDay[],
  letter: GymLetter,
  date: string,
  done: Record<string, Done> = {},
  options: Options = {},
): void {
  const at = `${date}T17:30:00.000Z`;
  let { day } = createGymDay(letter, days, {}, date, at, `${letter}-${date}`);
  if (options.tiredLegs) day = setTiredLegs(day, true, days);
  day = options.minimum ? startMinimumSession(day, at) : startSession(day, at);
  for (const slotId of [`${letter}1`, `${letter}2`]) {
    const { target } = gymLogOf(day)!.slots[slotId];
    for (const reps of done[slotId]?.reps ?? target.reps) {
      day = logSet(day, slotId, { weight: done[slotId]?.weight ?? target.weight ?? 0, reps });
    }
    day = completeSlot(day, slotId, `${date}T18:00:00.000Z`);
  }
  days.push(finishSession(day, `${date}T18:30:00.000Z`));
}

/** Every other day from 1 Feb 2027, never two days in a row. */
function dates(count: number): string[] {
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(2027, 1, 1 + i * 2)).toISOString().slice(0, 10));
}

/** Squat and bench of a lifter who gets every rep up to `top` kg and `missed` above it. */
function capped(days: FreeTrainingDay[], letter: GymLetter, date: string, top: Record<string, number>, missed: number[]) {
  const { day } = createGymDay(letter, days, {}, date, date, "preview");
  const done: Record<string, Done> = {};
  for (const [slotId, weight] of Object.entries(top)) {
    if ((gymLogOf(day)!.slots[slotId].target.weight ?? 0) > weight) done[slotId] = { reps: missed };
  }
  train(days, letter, date, done);
}

const texts = (days: FreeTrainingDay[]) => stalledLifts(days).map((stall) => stall.text);

describe("stalledLifts", () => {
  it("says nothing while the weight goes up", () => {
    const days: FreeTrainingDay[] = [];
    for (const date of dates(12)) train(days, "A", date);
    expect(texts(days)).toEqual([]);
  });

  it("warns on the second short session of the climb after a drop, not before", () => {
    const days: FreeTrainingDay[] = [];
    const seen: string[][] = [];
    for (const date of dates(12)) {
      capped(days, "A", date, { A1: 75 }, [5, 5, 4]);
      seen.push(texts(days));
    }
    // 70, 72,5, 75, then 77,5 twice, −10 % to 70, 72,5, 75, and 77,5 twice again.
    const first = seen.findIndex((entry) => entry.length > 0);
    expect(first).toBe(9);
    expect(seen[first]).toEqual(["Sentadilla: frenada en 75 kg, dos ciclos sin pasar"]);
  });

  it("clears when the mark is beaten, even by one rep", () => {
    const days: FreeTrainingDay[] = [];
    const all = dates(12);
    for (const date of all.slice(0, 10)) capped(days, "A", date, { A1: 75 }, [5, 5, 4]);
    expect(texts(days)).toHaveLength(1);
    train(days, "A", all[10], { A1: { weight: 75, reps: [7, 6, 6] } });
    expect(texts(days)).toEqual([]);
  });

  it("does not take one bad day, or a bad day in each climb, as a stall", () => {
    const days: FreeTrainingDay[] = [];
    const all = dates(6);
    train(days, "A", all[0]);
    train(days, "A", all[1]);
    train(days, "A", all[2], { A1: { reps: [3, 3, 2] } });
    expect(texts(days)).toEqual([]);
    train(days, "A", all[3]);
    train(days, "A", all[4], { A1: { reps: [3, 3, 2] } });
    expect(texts(days)).toEqual([]);
  });

  it("warns after four sessions lighter than asked, though every rep came out", () => {
    const days: FreeTrainingDay[] = [];
    const all = dates(5);
    for (const date of all.slice(0, 4)) train(days, "B", date, { B2: { weight: 42.5 } });
    expect(texts(days)).toEqual([]);
    train(days, "B", all[4], { B2: { weight: 42.5 } });
    expect(texts(days)).toEqual(["Press militar: frenado en 42.5 kg, cuatro veces sin pasar"]);
  });

  it("counts more total reps at the same weight as progress", () => {
    const days: FreeTrainingDay[] = [];
    const all = dates(6);
    const reps = [[5, 5, 5], [6, 5, 5], [6, 6, 5], [6, 6, 6], [7, 6, 6], [8, 6, 6]];
    all.forEach((date, i) => train(days, "A", date, { A2: { weight: 60, reps: reps[i] } }));
    expect(texts(days)).toEqual([]);
  });

  it("ignores short sessions the day after another, with tired legs, minimum or with fewer sets", () => {
    const short = { A1: { weight: 65, reps: [6, 6, 6] } };
    const attempts: [string, (days: FreeTrainingDay[], date: string, before: string) => void][] = [
      ["day in a row", (days, date, before) => {
        train(days, "B", before);
        train(days, "A", date, short);
      }],
      ["tired legs", (days, date) => train(days, "A", date, short, { tiredLegs: true })],
      ["minimum", (days, date) => train(days, "A", date, short, { minimum: true })],
      ["deload", (days, date) => train(days, "A", date, { A1: { weight: 65, reps: [6, 6] } })],
    ];
    for (const [name, attempt] of attempts) {
      const days: FreeTrainingDay[] = [];
      train(days, "A", "2027-02-01");
      for (let i = 1; i <= 6; i++) {
        const day = (offset: number) => new Date(Date.UTC(2027, 1, 1 + i * 3 + offset)).toISOString().slice(0, 10);
        attempt(days, day(0), day(-1));
      }
      expect(texts(days).filter((text) => text.startsWith("Sentadilla")), name).toEqual([]);
    }
  });

  it("starts over after a long break, and leaves out the first week back", () => {
    const days: FreeTrainingDay[] = [];
    for (const date of dates(10)) capped(days, "A", date, { A1: 75 }, [5, 5, 4]);
    expect(texts(days)).toHaveLength(1);
    // Last session 19 Feb: back on 5 Mar, lighter.
    for (const date of ["2027-03-05", "2027-03-08", "2027-03-10", "2027-03-13", "2027-03-15"]) {
      train(days, "A", date, { A1: { weight: 60 } });
      expect(texts(days)).toEqual([]);
    }
  });

  it("reports each lift on its own", () => {
    const days: FreeTrainingDay[] = [];
    for (const date of dates(12)) capped(days, "A", date, { A1: 75, A2: 65 }, [5, 5, 4]);
    expect(stalledLifts(days).map((stall) => [stall.name, stall.weight])).toEqual([
      ["Sentadilla", 75],
      ["Press banca", 65],
    ]);
  });

  it("says nothing with Max's sessions of 7 to 22 Dec 2026", () => {
    const days: FreeTrainingDay[] = [];
    const real: [string, GymLetter, Record<string, Done>][] = [
      ["2026-12-07", "A", { A1: { weight: 70, reps: [5, 5] }, A2: { reps: [] } }],
      ["2026-12-09", "B", { B1: { reps: [] }, B2: { weight: 40, reps: [4, 4, 4] } }],
      ["2026-12-16", "A", { A1: { weight: 70, reps: [6, 6, 6] }, A2: { reps: [] } }],
      ["2026-12-17", "B", { B1: { weight: 95, reps: [8, 8, 8] }, B2: { weight: 40, reps: [6, 6, 5] } }],
      ["2026-12-18", "A", { A1: { weight: 72.5, reps: [6, 6, 6] }, A2: { weight: 60, reps: [6, 8, 6] } }],
      ["2026-12-21", "B", { B1: { weight: 90, reps: [8, 8, 8] }, B2: { reps: [] } }],
      ["2026-12-22", "A", { A1: { weight: 77.5, reps: [4, 5, 4] }, A2: { weight: 60, reps: [8, 8, 8] } }],
    ];
    for (const [date, letter, done] of real) {
      train(days, letter, date, done);
      expect(texts(days), date).toEqual([]);
    }
  });
});
