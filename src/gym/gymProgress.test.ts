import { describe, expect, it } from "vitest";
import type { FreeTrainingDay, GymLetter } from "../types";
import { completeSlot, createGymDay, finishSession, gymLogOf, logSet, startSession } from "./gymSession";
import { estimatedStrength, exerciseProgress } from "./gymProgress";

const NOW = "2026-12-07T17:30:00.000Z";

function session(letter: GymLetter, days: FreeTrainingDay[], date: string, extraRep = 0): FreeTrainingDay {
  let { day } = createGymDay(letter, days, {}, date, `${date}T17:30:00.000Z`, `${letter}-${date}`);
  day = startSession(day, NOW);
  for (const slotId of ["A1", "A5", "B1"]) {
    const slot = gymLogOf(day)!.slots[slotId];
    if (slot == null) continue;
    for (const reps of slot.target.reps) day = logSet(day, slotId, { weight: slot.weight ?? 0, reps: reps + extraRep });
    day = completeSlot(day, slotId, NOW);
  }
  return finishSession(day, NOW);
}

describe("exerciseProgress", () => {
  it("groups sessions by week, oldest first, in plan order", () => {
    const days: FreeTrainingDay[] = [];
    days.push(session("A", days, "2026-12-07"));
    days.push(session("B", days, "2026-12-09"));
    days.push(session("A", days, "2026-12-11"));
    days.push(session("B", days, "2026-12-14"));
    days.push(session("A", days, "2026-12-16"));

    const progress = exerciseProgress(days);
    expect(progress.map((p) => p.name)).toEqual(["Sentadilla", "Dominadas", "Hip thrust, espalda en el banco"]);

    const squat = progress[0];
    expect(squat.bodyweight).toBe(false);
    expect(squat.weeks.map((w) => w.monday)).toEqual(["2026-12-07", "2026-12-14"]);
    expect(squat.weeks[0].sessions.map((s) => s.sets[0].weight)).toEqual([70, 72.5]);
    expect(squat.weeks[0].value).toBeCloseTo(estimatedStrength({ weight: 72.5, reps: 6 }));
    expect(squat.weeks[1].sessions[0].sets[0].weight).toBe(75);
  });

  it("counts total reps for body-weight exercises and ignores days without sets", () => {
    const days: FreeTrainingDay[] = [];
    days.push(session("A", days, "2026-12-07"));
    const { day: empty } = createGymDay("A", days, {}, "2026-12-08", NOW, "empty");
    days.push(empty);
    const pullUps = exerciseProgress(days).find((p) => p.name === "Dominadas")!;
    expect(pullUps.bodyweight).toBe(true);
    expect(pullUps.weeks).toHaveLength(1);
    expect(pullUps.weeks[0].value).toBe(15);
  });
});
