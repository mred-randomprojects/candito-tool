import type { ProgramWeek, TrainingMaxSnapshot, WorkoutLog } from "./types";
import { emptySetLog } from "./setLogs";
import { signWorkoutLogPrescription } from "./trainingMaxSnapshot";

/**
 * A cycle's workout logs after "Mark week complete" on week `weekIndex`.
 *
 * A day this device has no log for gets a completed log with no updatedAt.
 * The merge keeps the newer copy of a log whole and lets any timestamped
 * copy beat an untimestamped one, so a day another device logged (offline,
 * not synced yet) keeps its sets and notes instead of being replaced by this
 * empty one; with no other copy the mark stays. Completing a log this device
 * already has is an edit of it, and is stamped like one.
 */
export function markWeekCompleteLogs(
  workoutLogs: Record<string, WorkoutLog>,
  week: ProgramWeek,
  weekIndex: number,
  calculatedFrom: TrainingMaxSnapshot,
  now: string,
): Record<string, WorkoutLog> {
  const updatedLogs = { ...workoutLogs };
  week.workoutDays.forEach((day, dayIndex) => {
    const key = `w${weekIndex}-d${dayIndex}`;
    const existing = updatedLogs[key];
    if (existing == null) {
      updatedLogs[key] = signWorkoutLogPrescription(
        {
          completed: true,
          startedAt: null,
          completedAt: now,
          exerciseLogs: day.exercises.map((exercise) => ({
            setLogs: exercise.sets.map((set) => emptySetLog(set.weight)),
          })),
          notes: "",
          calculatedFrom,
        },
        calculatedFrom,
      );
    } else if (!existing.completed) {
      const snapshot = existing.calculatedFrom ?? calculatedFrom;
      updatedLogs[key] = signWorkoutLogPrescription(
        {
          ...existing,
          completed: true,
          completedAt: now,
          calculatedFrom: snapshot,
          updatedAt: now,
        },
        snapshot,
      );
    }
  });
  return updatedLogs;
}
