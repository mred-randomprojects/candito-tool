import type {
  AppData,
  CycleData,
  DeletedCycle,
  DeletedDateOverride,
  DeletedFreeTrainingDay,
  ExerciseDefinition,
  ExerciseMaxEntry,
  FreeTrainingDay,
  UserProfile,
} from "./types";
import { ensureExerciseData } from "./exerciseCatalog";
import { filterDeletedAppEntitiesFromAppData } from "./deletedAppEntities";

/*
 * Shape guards for persisted data (localStorage and the Firestore document).
 *
 * They only reject what the app cannot render at all — a null, a list that is
 * an object, an item without its id — so that one broken item is dropped
 * instead of crashing the app or emptying the whole list. Anything that was
 * ever written with fewer fields (old cycles without a name, logs without
 * updatedAt) still passes: the migrations fill those in.
 */

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isCycleData(value: unknown): value is CycleData {
  return (
    isPlainObject(value) &&
    typeof value.id === "string" &&
    isPlainObject(value.inputs) &&
    isPlainObject(value.workoutLogs)
  );
}

export function isFreeTrainingDay(value: unknown): value is FreeTrainingDay {
  return (
    isPlainObject(value) &&
    typeof value.id === "string" &&
    typeof value.date === "string" &&
    Array.isArray(value.exerciseLogs)
  );
}

export function isExerciseDefinition(value: unknown): value is ExerciseDefinition {
  return (
    isPlainObject(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string"
  );
}

export function isExerciseMaxEntry(value: unknown): value is ExerciseMaxEntry {
  return (
    isPlainObject(value) &&
    typeof value.id === "string" &&
    typeof value.exerciseId === "string"
  );
}

export function isDeletedCycle(value: unknown): value is DeletedCycle {
  return isPlainObject(value) && typeof value.cycleId === "string";
}

export function isDeletedFreeTrainingDay(
  value: unknown,
): value is DeletedFreeTrainingDay {
  return isPlainObject(value) && typeof value.dayId === "string";
}

export function isDeletedDateOverride(
  value: unknown,
): value is DeletedDateOverride {
  return (
    isPlainObject(value) &&
    typeof value.cycleId === "string" &&
    typeof value.overrideKey === "string"
  );
}

export interface Checked<T> {
  value: T;
  /** False when anything was dropped or replaced by the fallback. */
  intact: boolean;
}

/** Keeps the items `isItem` accepts; a missing list is an intact empty one. */
export function checkList<T>(
  value: unknown,
  isItem: (item: unknown) => item is T,
): Checked<T[]> {
  if (value === undefined || value === null) return { value: [], intact: true };
  if (!Array.isArray(value)) return { value: [], intact: false };
  const items = value.filter(isItem);
  return { value: items, intact: items.length === value.length };
}

/** Keeps the entries `isEntry` accepts; a missing record is an intact empty one. */
export function checkRecord<T>(
  value: unknown,
  isEntry: (entry: unknown) => entry is T,
): Checked<Record<string, T>> {
  if (value === undefined || value === null) return { value: {}, intact: true };
  if (!isPlainObject(value)) return { value: {}, intact: false };
  const entries = Object.entries(value).filter(
    (entry): entry is [string, T] => isEntry(entry[1]),
  );
  return {
    value: Object.fromEntries(entries),
    intact: entries.length === Object.keys(value).length,
  };
}

/** Every field of a profile is optional: any plain object is one. */
export function isUserProfile(value: unknown): value is UserProfile {
  return isPlainObject(value);
}

export function checkProfile(value: unknown): Checked<UserProfile> {
  if (value === undefined || value === null) return { value: {}, intact: true };
  if (!isUserProfile(value)) return { value: {}, intact: false };
  return { value, intact: true };
}

/** The Firestore document, read defensively: a bad item is dropped, not fatal. */
export function appDataFromRaw(raw: Record<string, unknown>): AppData {
  return filterDeletedAppEntitiesFromAppData(
    ensureExerciseData({
      currentCycle: isCycleData(raw.currentCycle) ? raw.currentCycle : null,
      history: checkList(raw.history, isCycleData).value,
      profile: checkProfile(raw.profile).value,
      exercises: checkRecord(raw.exercises, isExerciseDefinition).value,
      exerciseMaxes: checkList(raw.exerciseMaxes, isExerciseMaxEntry).value,
      freeTrainingDays: checkList(raw.freeTrainingDays, isFreeTrainingDay).value,
      deletedCycles: checkList(raw.deletedCycles, isDeletedCycle).value,
      deletedFreeTrainingDays: checkList(
        raw.deletedFreeTrainingDays,
        isDeletedFreeTrainingDay,
      ).value,
      deletedDateOverrides: checkList(
        raw.deletedDateOverrides,
        isDeletedDateOverride,
      ).value,
    }),
  );
}
