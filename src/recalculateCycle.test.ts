import { describe, expect, it } from "vitest";
import { generateProgram } from "./programEngine";
import { withLinearIncrement } from "./linearProgram";
import { recalculateIncompleteWorkoutLogs } from "./recalculateCycle";
import {
  resyncWorkoutLogPrescription,
  snapshotFromInputs,
  verifyWorkoutLogPrescription,
} from "./trainingMaxSnapshot";
import { mergeAppData } from "./mergeAppData";
import { mergeForCloudSave } from "./cloudMerge";
import { ensureExerciseData } from "./exerciseCatalog";
import type { AppData, CycleData, ProgramInputs, WorkoutLog } from "./types";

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

function logForFirstExercise(
  prescribedWeight: number | null,
  completed: boolean,
): WorkoutLog {
  return {
    completed,
    startedAt: completed ? "2026-05-04T10:00:00.000Z" : "2026-05-08T10:00:00.000Z",
    completedAt: completed ? "2026-05-04T11:00:00.000Z" : null,
    exerciseLogs: [
      {
        setLogs: [
          {
            actualReps: completed ? 6 : 3,
            difficulty: completed ? 3 : 2,
            actualWeight: prescribedWeight,
            prescribedWeight,
            notes: completed ? "done" : "partial",
          },
        ],
      },
    ],
    notes: completed ? "finished" : "still going",
  };
}

describe("recalculateIncompleteWorkoutLogs", () => {
  it("updates unfinished prescriptions while keeping completed days locked", () => {
    const oldProgram = generateProgram(baseInputs);
    const oldCompletedWeight =
      oldProgram.weeks[0].workoutDays[0].exercises[0].sets[0].weight;
    const oldUnfinishedWeight =
      oldProgram.weeks[0].workoutDays[3].exercises[0].sets[0].weight;
    const cycle: CycleData = {
      id: "cycle-1",
      name: "Cycle 1",
      inputs: baseInputs,
      createdAt: "2026-05-04T00:00:00.000Z",
      workoutLogs: {
        "w0-d0": logForFirstExercise(oldCompletedWeight, true),
        "w0-d3": logForFirstExercise(oldUnfinishedWeight, false),
      },
    };

    const nextInputs: ProgramInputs = {
      ...baseInputs,
      squat1RM: 100,
    };

    const updated = recalculateIncompleteWorkoutLogs(cycle, nextInputs);

    expect(updated["w0-d0"].calculatedFrom?.squat1RM).toBe(140);
    expect(
      updated["w0-d0"].exerciseLogs[0].setLogs[0].prescribedWeight,
    ).toBe(oldCompletedWeight);

    expect(updated["w0-d3"].calculatedFrom?.squat1RM).toBe(100);
    expect(
      updated["w0-d3"].exerciseLogs[0].setLogs[0].prescribedWeight,
    ).toBe(70);
    expect(
      verifyWorkoutLogPrescription(
        updated["w0-d3"],
        updated["w0-d3"].calculatedFrom!,
      ),
    ).toBe("signed");
    expect(updated["w0-d3"].exerciseLogs[0].setLogs[0].actualReps).toBe(3);
    expect(updated["w0-d3"].notes).toBe("still going");
  });

  it("represcribes incomplete linear weeks when a weekly raise changes", () => {
    const linearInputs: ProgramInputs = {
      ...baseInputs,
      programType: "linear",
      linearVariant: "control",
      squat1RM: 100,
    };
    const oldProgram = generateProgram(linearInputs);
    const completedWeek2Weight =
      oldProgram.weeks[1].workoutDays[0].exercises[0].sets[0].weight;
    const oldWeek3Weight =
      oldProgram.weeks[2].workoutDays[0].exercises[0].sets[0].weight;
    const cycle: CycleData = {
      id: "cycle-1",
      name: "Cycle 1",
      inputs: linearInputs,
      createdAt: "2026-05-04T00:00:00.000Z",
      workoutLogs: {
        "w1-d0": logForFirstExercise(completedWeek2Weight, true),
        "w2-d0": logForFirstExercise(oldWeek3Weight, false),
      },
    };

    const nextInputs = withLinearIncrement(linearInputs, "squat", 2, 5);
    const updated = recalculateIncompleteWorkoutLogs(cycle, nextInputs);

    // The completed week keeps its snapshotted prescription…
    expect(
      updated["w1-d0"].exerciseLogs[0].setLogs[0].prescribedWeight,
    ).toBe(completedWeek2Weight);
    // …while later weeks pick up the bigger raise (77.5 + 5 + 2.5 = 85):
    // a started day through its stored log, the others live from the program.
    expect(
      updated["w2-d0"].exerciseLogs[0].setLogs[0].prescribedWeight,
    ).toBe(85);
    expect(
      verifyWorkoutLogPrescription(
        updated["w2-d0"],
        updated["w2-d0"].calculatedFrom!,
      ),
    ).toBe("signed");
    expect(updated["w3-d0"]).toBeUndefined();
    expect(
      generateProgram(nextInputs).weeks[3].workoutDays[0].exercises[0].sets[0].weight,
    ).toBe(87.5);
  });

  it("stores nothing for days nobody has opened, and signs the days it re-prescribes", () => {
    const cycle: CycleData = {
      id: "cycle-1",
      name: "Cycle 1",
      inputs: baseInputs,
      createdAt: "2026-05-04T00:00:00.000Z",
      workoutLogs: {
        "w0-d1": {
          ...logForFirstExercise(null, false),
          updatedAt: "2026-05-05T10:00:00.000Z",
        },
      },
    };
    const nextInputs: ProgramInputs = {
      ...baseInputs,
      bench1RM: 110,
    };
    const nextProgram = generateProgram(nextInputs);
    const updated = recalculateIncompleteWorkoutLogs(cycle, nextInputs);

    // Unopened days show the live program for the new 1RMs; no log is made.
    expect(Object.keys(updated)).toEqual(["w0-d1"]);

    const resyncedLog = updated["w0-d1"];
    expect(resyncedLog.completed).toBe(false);
    expect(resyncedLog.calculatedFrom?.bench1RM).toBe(110);
    expect(resyncedLog.exerciseLogs[0].setLogs[0].prescribedWeight).toBe(
      nextProgram.weeks[0].workoutDays[1].exercises[0].sets[0].weight,
    );
    // A new prescription is not an edit: the log keeps its own timestamp.
    expect(resyncedLog.updatedAt).toBe("2026-05-05T10:00:00.000Z");
    expect(
      verifyWorkoutLogPrescription(
        resyncedLog,
        resyncedLog.calculatedFrom!,
      ),
    ).toBe("signed");

    const tamperedLog: WorkoutLog = {
      ...resyncedLog,
      exerciseLogs: resyncedLog.exerciseLogs.map((exerciseLog, exerciseIndex) =>
        exerciseIndex === 0
          ? {
              ...exerciseLog,
              setLogs: exerciseLog.setLogs.map((setLog, setIndex) =>
                setIndex === 0
                  ? {
                      ...setLog,
                      prescribedWeight: (setLog.prescribedWeight ?? 0) + 5,
                    }
                  : setLog,
              ),
            }
          : exerciseLog,
      ),
    };

    expect(
      verifyWorkoutLogPrescription(
        tamperedLog,
        tamperedLog.calculatedFrom!,
      ),
    ).toBe("mismatch");
  });
});

describe("recalculating on one device while another logged offline", () => {
  // The phone completes w0-d0 in a gym with no signal at 11:00. At 18:00 the
  // laptop, which never saw that log, bumps the squat 1RM and recalculates.
  // When the phone reconnects, neither merge direction may lose the workout.
  const phoneCompletedAt = "2026-05-04T11:00:00.000Z";
  const laptopEditedAt = "2026-05-04T18:00:00.000Z";
  const program = generateProgram(baseInputs);

  function phoneWorkout(): WorkoutLog {
    const day = program.weeks[0].workoutDays[0];
    return {
      completed: true,
      startedAt: "2026-05-04T10:00:00.000Z",
      completedAt: phoneCompletedAt,
      exerciseLogs: day.exercises.map((exercise) => ({
        setLogs: exercise.sets.map((set) => ({
          actualReps: 6,
          difficulty: 3,
          actualWeight: set.weight,
          prescribedWeight: set.weight,
          notes: "",
        })),
      })),
      notes: "PR",
      updatedAt: phoneCompletedAt,
    };
  }

  function cycleWith(
    workoutLogs: Record<string, WorkoutLog>,
    inputs: ProgramInputs = baseInputs,
  ): CycleData {
    return {
      id: "cycle-1",
      name: "Cycle 1",
      inputs,
      createdAt: "2026-05-01T00:00:00.000Z",
      updatedAt: "2026-05-01T00:00:00.000Z",
      workoutLogs,
    };
  }

  function laptopAfterRecalculating(before: CycleData): CycleData {
    const inputs: ProgramInputs = { ...before.inputs, squat1RM: 150 };
    return {
      ...before,
      inputs,
      updatedAt: laptopEditedAt,
      workoutLogs: recalculateIncompleteWorkoutLogs(before, inputs),
    };
  }

  function expectWorkoutKept(merged: AppData) {
    const log = merged.currentCycle?.workoutLogs["w0-d0"];
    expect(log?.completed).toBe(true);
    expect(log?.notes).toBe("PR");
    expect(log?.completedAt).toBe(phoneCompletedAt);
    expect(log?.exerciseLogs[0]?.setLogs[0]?.actualReps).toBe(6);
    expect(log?.exerciseLogs[0]?.setLogs[0]?.actualWeight).toBe(
      program.weeks[0].workoutDays[0].exercises[0].sets[0].weight,
    );
    // …and the laptop's new 1RM still reaches the cycle.
    expect(merged.currentCycle?.inputs.squat1RM).toBe(150);
  }

  function mergeBothWays(phone: CycleData, laptop: CycleData) {
    const phoneData = ensureExerciseData({ currentCycle: phone });
    const laptopData = ensureExerciseData({ currentCycle: laptop });
    return [
      mergeAppData(phoneData, laptopData, "cloud"),
      mergeAppData(phoneData, laptopData, "local"),
      mergeAppData(laptopData, phoneData, "cloud"),
      mergeAppData(laptopData, phoneData, "local"),
    ];
  }

  it("keeps the workout when the laptop had no log for that day", () => {
    const phone = cycleWith({ "w0-d0": phoneWorkout() });
    const laptop = laptopAfterRecalculating(cycleWith({}));

    mergeBothWays(phone, laptop).forEach(expectWorkoutKept);
  });

  it("keeps the workout when an earlier recalculation left an empty log for that day", () => {
    // What recalculating used to store for every day not yet started.
    const placeholder: WorkoutLog = {
      ...resyncWorkoutLogPrescription(
        program.weeks[0].workoutDays[0],
        {
          completed: false,
          startedAt: null,
          completedAt: null,
          exerciseLogs: [],
          notes: "",
        },
        "kg",
        snapshotFromInputs(baseInputs),
      ),
      updatedAt: "2026-05-03T09:00:00.000Z",
    };
    const phone = cycleWith({ "w0-d0": phoneWorkout() });
    const laptop = laptopAfterRecalculating(cycleWith({ "w0-d0": placeholder }));

    mergeBothWays(phone, laptop).forEach(expectWorkoutKept);
  });

  it("still sends the new prescriptions to the other device through the cloud", () => {
    // Both devices hold the same synced, unfinished log. Its timestamp no
    // longer moves on recalculation, so the new weights travel on the merge
    // tie-breaks: a save keeps this device's copy, a load keeps the cloud's.
    const synced: WorkoutLog = {
      ...logForFirstExercise(70, false),
      updatedAt: "2026-05-04T08:00:00.000Z",
    };
    const shared = cycleWith({ "w0-d3": synced });
    const laptop = laptopAfterRecalculating(shared);
    const newWeight = laptop.workoutLogs["w0-d3"].exerciseLogs[0].setLogs[0].prescribedWeight;
    expect(newWeight).not.toBe(70);

    const cloudAfterLaptopSave = mergeForCloudSave(
      ensureExerciseData({ currentCycle: laptop }),
      ensureExerciseData({ currentCycle: shared }),
    );
    const phoneAfterLoad = mergeAppData(
      ensureExerciseData({ currentCycle: shared }),
      cloudAfterLaptopSave,
      "cloud",
    );

    for (const data of [cloudAfterLaptopSave, phoneAfterLoad]) {
      const log = data.currentCycle?.workoutLogs["w0-d3"];
      expect(log?.exerciseLogs[0].setLogs[0].prescribedWeight).toBe(newWeight);
      expect(log?.calculatedFrom?.squat1RM).toBe(150);
      expect(log?.notes).toBe("still going");
    }
  });

  it("still re-prescribes the laptop's unfinished days from the new 1RM", () => {
    const laptop = laptopAfterRecalculating(
      cycleWith({ "w0-d3": logForFirstExercise(70, false) }),
    );
    const nextProgram = generateProgram(laptop.inputs);
    const log = laptop.workoutLogs["w0-d3"];

    expect(log.exerciseLogs[0].setLogs[0].prescribedWeight).toBe(
      nextProgram.weeks[0].workoutDays[3].exercises[0].sets[0].weight,
    );
    expect(log.calculatedFrom?.squat1RM).toBe(150);
    expect(verifyWorkoutLogPrescription(log, log.calculatedFrom!)).toBe("signed");
    expect(log.exerciseLogs[0].setLogs[0].actualReps).toBe(3);
  });
});
