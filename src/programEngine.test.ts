import { describe, expect, it } from "vitest";
import { generateProgram } from "./programEngine";
import { getWarmUpSetsForExercise } from "./warmUp";
import type { ProgramInputs } from "./types";

const baseInputs: ProgramInputs = {
  startDate: "2026-05-04",
  weightUnit: "kg",
  bench1RM: 100,
  squat1RM: 140,
  deadlift1RM: 180,
  horizontalPull: "Dumbbell Row",
  shoulderExercise: "Military Press",
  verticalPull: "Weighted Pull-up",
};

describe("generateProgram", () => {
  it("uses custom main lift names while preserving canonical lift behavior", () => {
    const program = generateProgram({
      ...baseInputs,
      mainLiftNames: { deadlift: "Hip Thrust" },
    });

    const week1Lower = program.weeks[0].workoutDays[0].exercises;
    expect(week1Lower[1]).toMatchObject({
      name: "Hip Thrust",
      mainLift: "deadlift",
      isMainLift: true,
    });
    expect(getWarmUpSetsForExercise(week1Lower[1], "kg").length).toBeGreaterThan(0);

    const week2Lower = program.weeks[1].workoutDays[0].exercises;
    expect(week2Lower[2].name).toBe("Hip Thrust Variation");
  });

  it("rounds kg prescriptions down instead of above the target percentage", () => {
    const program = generateProgram({
      ...baseInputs,
      squat1RM: 106.3,
    });

    const week1SecondLowerSquat = program.weeks[0].workoutDays[3].exercises[0];
    expect(week1SecondLowerSquat.sets).toEqual([
      { weight: 70, targetReps: "8" },
      { weight: 70, targetReps: "8" },
      { weight: 70, targetReps: "8" },
      { weight: 70, targetReps: "8" },
    ]);
  });

  it("prescribes 70% of a 350 lb squat as 245, not one plate step less", () => {
    // 350 × 0.7 is 244.99999999999997 in floating point.
    const program = generateProgram({
      ...baseInputs,
      weightUnit: "lb",
      squat1RM: 350,
    });

    const week1SecondLowerSquat = program.weeks[0].workoutDays[3].exercises[0];
    expect(week1SecondLowerSquat.sets.map((set) => set.weight)).toEqual([245, 245, 245, 245]);
  });
});
