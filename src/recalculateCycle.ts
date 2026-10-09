import { generateProgram } from "./programEngine";
import type { CycleData, ProgramInputs, WorkoutLog } from "./types";
import {
  resyncWorkoutLogPrescription,
  snapshotFromInputs,
  signWorkoutLogPrescription,
} from "./trainingMaxSnapshot";

/**
 * Re-prescribes a cycle's unfinished workout logs for `nextInputs`.
 *
 * Two things here keep a recalculation on one device from wiping a workout
 * that another device logged offline (the merge keeps whichever copy of a
 * log has the newer `updatedAt`, whole):
 *
 * - Days with no log are left alone. Nothing is stored for them, and their
 *   prescription comes live from `generateProgram(nextInputs)`; writing one
 *   here would only create an empty log that outranks the real one.
 * - A log's `updatedAt` is not touched. Only prescribed weights and the
 *   1RM snapshot change, which is not something anyone logged.
 */
export function recalculateIncompleteWorkoutLogs(
  cycle: CycleData,
  nextInputs: ProgramInputs,
): Record<string, WorkoutLog> {
  const previousSnapshot = snapshotFromInputs(cycle.inputs);
  const nextSnapshot = snapshotFromInputs(nextInputs);
  const nextProgram = generateProgram(nextInputs);
  const recalculatedLogs: Record<string, WorkoutLog> = {};
  const programLogKeys = new Set<string>();

  nextProgram.weeks.forEach((week, weekIndex) => {
    week.workoutDays.forEach((day, dayIndex) => {
      const key = `w${weekIndex}-d${dayIndex}`;
      programLogKeys.add(key);
      const existingLog = cycle.workoutLogs[key];
      if (existingLog == null) return;
      if (existingLog.completed === true) {
        const calculatedFrom = existingLog.calculatedFrom ?? previousSnapshot;
        recalculatedLogs[key] =
          existingLog.prescriptionSignature == null
            ? signWorkoutLogPrescription(
                { ...existingLog, calculatedFrom },
                calculatedFrom,
              )
            : { ...existingLog, calculatedFrom };
        return;
      }

      recalculatedLogs[key] = resyncWorkoutLogPrescription(
        day,
        existingLog,
        nextInputs.weightUnit,
        nextSnapshot,
      );
    });
  });

  Object.entries(cycle.workoutLogs).forEach(([key, log]) => {
    if (programLogKeys.has(key)) return;
    const calculatedFrom = log.completed
      ? log.calculatedFrom ?? previousSnapshot
      : nextSnapshot;
    recalculatedLogs[key] =
      log.prescriptionSignature == null
        ? signWorkoutLogPrescription({ ...log, calculatedFrom }, calculatedFrom)
        : { ...log, calculatedFrom };
  });

  return recalculatedLogs;
}
