import type { AppData, CycleData, FreeTrainingDay, SetLog, WorkoutLog } from "./types";

/** Whether anything was entered for a set: reps, weight, difficulty or a note. */
export function setHasData(setLog: SetLog): boolean {
  return (
    setLog.actualReps != null ||
    setLog.actualWeight != null ||
    setLog.difficulty != null ||
    setLog.notes.trim().length > 0
  );
}

/**
 * How much was actually logged in a workout: sets with anything entered,
 * plus the session notes. Completion is left out on purpose, so marking a
 * day done or not done is never mistaken for losing what was lifted.
 */
export function loggedFacts(log: WorkoutLog): number {
  let facts = log.notes.trim().length > 0 ? 1 : 0;
  for (const exerciseLog of log.exerciseLogs) {
    for (const setLog of [...exerciseLog.setLogs, ...(exerciseLog.warmUpSetLogs ?? [])]) {
      if (setHasData(setLog)) facts += 1;
    }
  }
  return facts;
}

/** The same measure for a free-training day: its text, notes and logged sets. */
export function loggedDayFacts(day: FreeTrainingDay): number {
  let facts = (day.text ?? "").trim().length > 0 ? 1 : 0;
  if (day.notes.trim().length > 0) facts += 1;
  for (const exerciseLog of day.exerciseLogs) {
    for (const setLog of exerciseLog.setLogs) {
      if (setHasData(setLog)) facts += 1;
    }
  }
  return facts;
}

/**
 * A restore brings a deleted cycle or day back as `<id>~r1` (see backup.ts);
 * for "is it still here?" that is the same cycle.
 */
export function baseEntityId(id: string): string {
  return id.replace(/~r\d+$/, "");
}

export function allCycles(data: AppData): CycleData[] {
  return [...(data.currentCycle != null ? [data.currentCycle] : []), ...data.history];
}

/** What a change took away from this device's data. */
export interface DataLoss {
  /** Names of the cycles that are gone. */
  cycles: string[];
  freeTrainingDays: number;
  /** Workout logs (in cycles still present) that are gone or hold less. */
  workoutLogs: number;
}

/**
 * What `after` lost compared with `before`, or null when nothing was lost.
 * Used on every merge the cloud imposes on this device: a delete from
 * another device, or a wipe by a bad write, shows up here before it is
 * saved over the only local copy.
 */
export function detectDataLoss(before: AppData, after: AppData): DataLoss | null {
  const afterCycles = new Map(
    allCycles(after).map((cycle) => [baseEntityId(cycle.id), cycle]),
  );
  const cycles: string[] = [];
  let workoutLogs = 0;
  for (const cycle of allCycles(before)) {
    const kept = afterCycles.get(baseEntityId(cycle.id));
    if (kept == null) {
      cycles.push(cycle.name);
      continue;
    }
    for (const [key, log] of Object.entries(cycle.workoutLogs)) {
      const facts = loggedFacts(log);
      if (facts === 0) continue;
      const keptLog = kept.workoutLogs[key];
      if (keptLog == null || loggedFacts(keptLog) < facts) workoutLogs += 1;
    }
  }
  const afterDays = new Set(after.freeTrainingDays.map((day) => baseEntityId(day.id)));
  const freeTrainingDays = before.freeTrainingDays.filter(
    (day) => !afterDays.has(baseEntityId(day.id)),
  ).length;

  if (cycles.length === 0 && freeTrainingDays === 0 && workoutLogs === 0) return null;
  return { cycles, freeTrainingDays, workoutLogs };
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "2 cycles (Cycle 3, Cycle 4), 1 free-training day and 3 workout logs". */
export function describeDataLoss(loss: DataLoss): string {
  const parts: string[] = [];
  if (loss.cycles.length > 0) {
    parts.push(`${plural(loss.cycles.length, "cycle", "cycles")} (${loss.cycles.join(", ")})`);
  }
  if (loss.freeTrainingDays > 0) {
    parts.push(plural(loss.freeTrainingDays, "free-training day", "free-training days"));
  }
  if (loss.workoutLogs > 0) {
    parts.push(
      `logged sets in ${plural(loss.workoutLogs, "workout", "workouts")}`,
    );
  }
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
