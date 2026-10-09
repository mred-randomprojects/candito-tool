import { describe, expect, it } from "vitest";
import { generateProgram } from "./programEngine";
import type { LinearVariant, Program, ProgramInputs, WeightUnit } from "./types";

/*
 * Characterization snapshots: every prescription the app generates, one line
 * per exercise (names, order, sets, weights; coaching notes are left out).
 * Logged sets are stored by position (week, day, exercise, set), so any
 * change here relabels what was already logged in running and archived
 * cycles. If a snapshot changes, make sure that is intended.
 */

const INPUTS: Record<WeightUnit, ProgramInputs> = {
  kg: {
    startDate: "2026-06-01",
    weightUnit: "kg",
    bench1RM: 102.5,
    squat1RM: 142.5,
    deadlift1RM: 182.5,
    horizontalPull: "Dumbbell Row",
    shoulderExercise: "Military Press",
    verticalPull: "Weighted Pull-up",
    horizontalPull1RM: 45,
    shoulderExercise1RM: 62.5,
    verticalPull1RM: 30,
  },
  lb: {
    startDate: "2026-06-01",
    weightUnit: "lb",
    bench1RM: 225,
    squat1RM: 315,
    deadlift1RM: 405,
    horizontalPull: "Barbell Row",
    shoulderExercise: "Seated Dumbbell OHP",
    verticalPull: "Weighted Chin-up",
    horizontalPull1RM: 185,
    shoulderExercise1RM: 60,
    verticalPull1RM: 45,
  },
};

const LINEAR_VARIANTS: LinearVariant[] = ["control", "power", "hypertrophy", "three-day"];
const UNITS: WeightUnit[] = ["kg", "lb"];

function describeProgram(program: Program): string {
  const unit = program.inputs.weightUnit;
  const lines: string[] = [];
  for (const week of program.weeks) {
    lines.push(`Week ${week.weekNumber}: ${week.title} — ${week.subtitle}`);
    week.workoutDays.forEach((day, dayIndex) => {
      lines.push(`  Day ${dayIndex + 1} (+${day.dayOffset}d) ${day.label ?? day.type}`);
      for (const exercise of day.exercises) {
        const tags = [
          exercise.mainLift != null ? `main:${exercise.mainLift}` : null,
          exercise.controlOf != null ? `control:${exercise.controlOf}` : null,
          exercise.hasWarmUp ? "warm-up" : null,
        ].filter((tag) => tag != null);
        const sets = exercise.sets
          .map((set) =>
            set.weight == null ? set.targetReps : `${set.weight}${unit}×${set.targetReps}`,
          )
          .join(", ");
        lines.push(
          `    ${exercise.name}${tags.length > 0 ? ` [${tags.join(", ")}]` : ""}: ${sets || "(no sets)"}`,
        );
      }
    });
  }
  return lines.join("\n");
}

describe("generateProgram characterization", () => {
  for (const unit of UNITS) {
    it(`six-week program in ${unit}`, () => {
      expect(describeProgram(generateProgram(INPUTS[unit]))).toMatchSnapshot();
    });

    for (const variant of LINEAR_VARIANTS) {
      it(`linear ${variant} in ${unit}`, () => {
        const program = generateProgram({
          ...INPUTS[unit],
          programType: "linear",
          linearVariant: variant,
        });
        expect(describeProgram(program)).toMatchSnapshot();
      });
    }
  }

  it("linear with chosen raises and a reset drop", () => {
    const program = generateProgram({
      ...INPUTS.kg,
      programType: "linear",
      linearVariant: "control",
      linearWeekCount: 4,
      linearIncrements: { squat: { 2: 5, 3: -7.5 }, bench: { 4: 0 } },
    });
    expect(describeProgram(program)).toMatchSnapshot();
  });
});
