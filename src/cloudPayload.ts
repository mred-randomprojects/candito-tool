import { serverTimestamp, type FieldValue } from "firebase/firestore";
import type { AppData } from "./types";

/** Firestore rejects `undefined` fields; drop them from plain JSON-shaped data. */
function stripUndefined(obj: unknown): unknown {
  if (obj == null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(stripUndefined);
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = stripUndefined(value);
    }
  }
  return clean;
}

export interface CloudPayload {
  [field: string]: unknown;
  updatedAt: FieldValue;
}

/**
 * The Firestore document for `data`. `updatedAt` is added after stripping:
 * `stripUndefined` rebuilds every object it walks, which would turn the
 * `serverTimestamp()` sentinel into a plain map instead of a timestamp.
 */
export function payloadFromAppData(data: AppData): CloudPayload {
  const fields = stripUndefined({
    currentCycle: data.currentCycle,
    history: data.history,
    profile: data.profile,
    exercises: data.exercises,
    exerciseMaxes: data.exerciseMaxes,
    freeTrainingDays: data.freeTrainingDays,
    deletedCycles: data.deletedCycles,
    deletedFreeTrainingDays: data.deletedFreeTrainingDays,
    deletedDateOverrides: data.deletedDateOverrides,
  });
  return { ...(fields as Record<string, unknown>), updatedAt: serverTimestamp() };
}
