import type {
  AppData,
  CycleData,
  ExerciseLog,
  FreeTrainingDay,
  SetLog,
  WorkoutLog,
} from "./types";
import { appDataFromRaw, isPlainObject } from "./appDataShape";
import { ensureExerciseData } from "./exerciseCatalog";
import {
  buildDeletedCycleSet,
  buildDeletedFreeTrainingDaySet,
  filterDeletedAppEntitiesFromAppData,
} from "./deletedAppEntities";
import {
  allCycles,
  baseEntityId,
  loggedDayFacts,
  loggedFacts,
  setHasData,
} from "./dataLoss";
import { sameContent } from "./canonicalJson";
import { signWorkoutLogPrescription } from "./trainingMaxSnapshot";
import { localDateString } from "./trainingDate";

/*
 * Backups: a file with everything, and a restore that brings it back.
 *
 * Deletes sync as tombstones (an id plus deletedAt) that every device keeps
 * forever and applies on every merge, so putting a deleted cycle back under
 * its old id would only be deleted again by the next sync, on every device,
 * by old builds as well. A restore therefore brings each deleted cycle or
 * free-training day back under a new id, `<id>~r1` (`~r2` if that one was
 * deleted too, …): to every build that is simply a new cycle, so it sticks
 * everywhere. The new id is derived, not random, so restoring the same backup
 * twice, or on two devices, lands on the same cycle instead of a copy.
 *
 * A restore only adds. It brings back what is missing here: cycles, days and
 * 1RM entries, and the logged sets and notes of a workout that holds less here
 * than in the backup. It never removes, shrinks or overwrites anything on this
 * device, so restoring the wrong file costs nothing that is not undone by
 * deleting what came back. A free-training day that holds something different
 * here comes back next to it, as a copy, since its text cannot be merged.
 *
 * What a restore changes in an existing workout or day is stamped just after
 * the newest copy of it this device knows (not with the current time): it
 * wins over that copy, and over a stale copy with the same stamp on another
 * device, but not over an edit another device made later and has not synced
 * here yet.
 */

/** Marks a file as a Candito backup; the value is the format version. */
export const BACKUP_FORMAT_KEY = "candito-backup";
const BACKUP_FORMAT_VERSION = 1;

export function backupFileName(date = new Date()): string {
  return `candito-backup-${localDateString(date)}.json`;
}

/**
 * The backup file. AppData's own fields sit at the top level, next to the
 * marker, so any script that reads the cloud document's shape reads it too.
 */
export function serializeBackup(data: AppData, exportedAt: string): string {
  return JSON.stringify(
    {
      [BACKUP_FORMAT_KEY]: BACKUP_FORMAT_VERSION,
      exportedAt,
      currentCycle: data.currentCycle,
      history: data.history,
      profile: data.profile,
      exercises: data.exercises,
      exerciseMaxes: data.exerciseMaxes,
      freeTrainingDays: data.freeTrainingDays,
      deletedCycles: data.deletedCycles,
      deletedFreeTrainingDays: data.deletedFreeTrainingDays,
      deletedDateOverrides: data.deletedDateOverrides,
    },
    null,
    1,
  );
}

export class BackupFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupFormatError";
  }
}

export type BackupSource = "backup" | "raw-data" | "firestore";

export interface ParsedBackup {
  data: AppData;
  source: BackupSource;
  /** When the file says it was made, if it does. */
  exportedAt: string | null;
}

/** Firestore REST "typed values" (`{ mapValue: { fields } }`, …) as plain JSON. */
function fromFirestoreValue(value: unknown): unknown {
  if (!isPlainObject(value)) return null;
  if ("mapValue" in value) {
    const map = value.mapValue;
    const fields = isPlainObject(map) && isPlainObject(map.fields) ? map.fields : {};
    return Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [key, fromFirestoreValue(field)]),
    );
  }
  if ("arrayValue" in value) {
    const array = value.arrayValue;
    const values = isPlainObject(array) && Array.isArray(array.values) ? array.values : [];
    return values.map(fromFirestoreValue);
  }
  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return Number(value.doubleValue);
  if ("booleanValue" in value) return value.booleanValue;
  if ("timestampValue" in value) return value.timestampValue;
  return null;
}

function firestoreFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, field]) => [key, fromFirestoreValue(field)]),
  );
}

/** The crash screen's "Copy raw data": every candito-* localStorage value as a string. */
function fromRawStorage(raw: Record<string, unknown>): Record<string, unknown> {
  function parsed(key: string): unknown {
    const value = raw[key];
    if (typeof value !== "string") return undefined;
    try {
      return JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  const deleted = parsed("candito-deleted-entities");
  const tombstones = isPlainObject(deleted) ? deleted : {};
  return {
    currentCycle: parsed("candito-cycle") ?? null,
    history: parsed("candito-history"),
    profile: parsed("candito-profile"),
    exercises: parsed("candito-exercises"),
    exerciseMaxes: parsed("candito-exercise-maxes"),
    freeTrainingDays: parsed("candito-free-training-days"),
    deletedCycles: tombstones.deletedCycles,
    deletedFreeTrainingDays: tombstones.deletedFreeTrainingDays,
    deletedDateOverrides: tombstones.deletedDateOverrides,
  };
}

function hasTrainingData(data: AppData): boolean {
  return (
    allCycles(data).length > 0 ||
    data.freeTrainingDays.length > 0 ||
    data.exerciseMaxes.some((entry) => entry.source !== "cycle")
  );
}

/**
 * Reads a backup: this app's own file, the crash screen's "Copy raw data",
 * or a Firestore export of the cloud document (the nightly REST export, or a
 * single REST document). Throws a BackupFormatError with a readable message.
 */
export function parseBackup(text: string): ParsedBackup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BackupFormatError("This file is not JSON, so it is not a Candito backup.");
  }
  if (!isPlainObject(json)) {
    throw new BackupFormatError("This file does not hold Candito training data.");
  }

  let raw: Record<string, unknown>;
  let source: BackupSource;
  let exportedAt: string | null =
    typeof json.exportedAt === "string" ? json.exportedAt : null;

  if (isPlainObject(json.documents)) {
    const documents = json.documents;
    const path =
      Object.keys(documents).find((key) => key.endsWith("/data/appData")) ??
      (Object.keys(documents).length === 1 ? Object.keys(documents)[0] : undefined);
    const document = path != null ? documents[path] : undefined;
    if (!isPlainObject(document) || !isPlainObject(document.fields)) {
      throw new BackupFormatError("This Firestore export has no Candito document in it.");
    }
    raw = firestoreFields(document.fields);
    source = "firestore";
    if (exportedAt == null && typeof document.updateTime === "string") {
      exportedAt = document.updateTime;
    }
  } else if (isPlainObject(json.fields) && typeof json.name === "string") {
    raw = firestoreFields(json.fields);
    source = "firestore";
    exportedAt = typeof json.updateTime === "string" ? json.updateTime : null;
  } else if (
    typeof json["candito-cycle"] === "string" ||
    typeof json["candito-history"] === "string"
  ) {
    raw = fromRawStorage(json);
    source = "raw-data";
  } else {
    raw = json;
    source = "backup";
  }

  const data = appDataFromRaw(raw);
  if (!hasTrainingData(data)) {
    throw new BackupFormatError("This file has no Candito training data in it.");
  }
  return { data, source, exportedAt };
}

export interface RestoreSummary {
  /** Names of the cycles brought back (deleted or missing here). */
  cycles: string[];
  freeTrainingDays: number;
  /** Workouts added to a cycle here, or replaced by a fuller backup copy. */
  workoutLogs: number;
  exerciseMaxes: number;
}

export interface RestoreResult {
  data: AppData;
  restored: RestoreSummary;
}

export function nothingToRestore(summary: RestoreSummary): boolean {
  return (
    summary.cycles.length === 0 &&
    summary.freeTrainingDays === 0 &&
    summary.workoutLogs === 0 &&
    summary.exerciseMaxes === 0
  );
}

interface RestoreOptions {
  /** ISO time stamped on a deleted cycle or day that comes back. */
  now: string;
}

/**
 * The id a backup entity comes back under: its own while that is here or
 * not deleted, otherwise the first `<id>~rN` that is here or not deleted.
 */
function restoreId(
  id: string,
  isHere: (candidate: string) => boolean,
  isDeleted: (candidate: string) => boolean,
): string {
  if (isHere(id) || !isDeleted(id)) return id;
  const base = baseEntityId(id);
  for (let attempt = 1; ; attempt++) {
    const candidate = `${base}~r${attempt}`;
    if (isHere(candidate) || !isDeleted(candidate)) return candidate;
  }
}

/**
 * The stamp for something a restore changed: 1 ms after the newest of the
 * copies it was made from, or none when neither had one (the merge then
 * combines it field by field with any other unstamped copy).
 */
function stampAfter(...stamps: Array<string | undefined>): string | undefined {
  const times = stamps
    .map((stamp) => (stamp != null ? new Date(stamp).getTime() : NaN))
    .filter((time) => Number.isFinite(time));
  if (times.length === 0) return undefined;
  return new Date(Math.max(...times) + 1).toISOString();
}

/** `here`'s sets, with the backup's set wherever `here` has nothing logged. */
function fillSets(
  here: SetLog[] | undefined,
  backup: SetLog[] | undefined,
): { sets: SetLog[] | undefined; added: number } {
  if (backup == null || backup.length === 0) return { sets: here, added: 0 };
  const length = Math.max(here?.length ?? 0, backup.length);
  let added = 0;
  const sets = Array.from({ length }, (_, index) => {
    const mine = here?.[index];
    const theirs = backup[index];
    if (mine != null && setHasData(mine)) return mine;
    if (theirs != null && setHasData(theirs)) {
      added += 1;
      return theirs;
    }
    return mine ?? theirs;
  });
  return { sets, added };
}

function fillExerciseLog(
  here: ExerciseLog | undefined,
  backup: ExerciseLog | undefined,
): { log: ExerciseLog; added: number } {
  const work = fillSets(here?.setLogs, backup?.setLogs);
  const warmUp = fillSets(here?.warmUpSetLogs, backup?.warmUpSetLogs);
  return {
    log: {
      setLogs: work.sets ?? [],
      ...(warmUp.sets != null ? { warmUpSetLogs: warmUp.sets } : {}),
    },
    added: work.added + warmUp.added,
  };
}

/**
 * `here` with what `backup` logged and `here` lacks, or null when the backup
 * adds nothing. Nothing logged here is replaced: a set keeps this device's
 * values when it has any, and the notes stay when they say anything.
 */
function fillWorkoutLog(here: WorkoutLog, backup: WorkoutLog): WorkoutLog | null {
  if (loggedFacts(backup) === 0) return null;
  const updatedAt = stampAfter(here.updatedAt, backup.updatedAt);
  if (loggedFacts(here) === 0) {
    // Nothing logged here (emptied, or only marked done): the backup's copy
    // comes back whole, with its own prescription and signature.
    const whole: WorkoutLog = {
      ...backup,
      completed: here.completed || backup.completed,
      completedAt: backup.completedAt ?? here.completedAt,
    };
    if (updatedAt != null) whole.updatedAt = updatedAt;
    return whole;
  }
  const length = Math.max(here.exerciseLogs.length, backup.exerciseLogs.length);
  let added = 0;
  const exerciseLogs = Array.from({ length }, (_, index) => {
    const filled = fillExerciseLog(here.exerciseLogs[index], backup.exerciseLogs[index]);
    added += filled.added;
    return filled.log;
  });
  const notesBack = here.notes.trim().length === 0 && backup.notes.trim().length > 0;
  if (added === 0 && !notesBack) return null;

  const filled: WorkoutLog = {
    ...here,
    completed: here.completed || backup.completed,
    startedAt: here.startedAt ?? backup.startedAt,
    completedAt: here.completedAt ?? backup.completedAt,
    exerciseLogs,
    notes: notesBack ? backup.notes : here.notes,
  };
  if (updatedAt != null) filled.updatedAt = updatedAt;
  // Restored sets carry their own prescribed weights: sign the log again so
  // it does not read as a mismatch.
  const calculatedFrom = here.calculatedFrom ?? backup.calculatedFrom;
  if (here.prescriptionSignature != null && calculatedFrom != null) {
    return signWorkoutLogPrescription(filled, calculatedFrom);
  }
  return filled;
}

function restoreLogs(
  cycle: CycleData,
  backupCycle: CycleData,
): { cycle: CycleData; restored: number } {
  const workoutLogs: Record<string, WorkoutLog> = { ...cycle.workoutLogs };
  let restored = 0;
  for (const [key, backupLog] of Object.entries(backupCycle.workoutLogs)) {
    const log = workoutLogs[key];
    if (log == null) {
      // Never on this device: keep the backup's own timestamp, so a newer
      // copy from another device still wins.
      workoutLogs[key] = backupLog;
      restored += 1;
      continue;
    }
    const filled = fillWorkoutLog(log, backupLog);
    if (filled != null) {
      workoutLogs[key] = filled;
      restored += 1;
    }
  }
  return { cycle: { ...cycle, workoutLogs }, restored };
}

/** A free-training day's own content, for "is this the same day?". */
function dayContent(day: FreeTrainingDay): unknown {
  return { date: day.date, text: day.text ?? "", notes: day.notes, exerciseLogs: day.exerciseLogs };
}

/**
 * `current` plus everything in `backup` that it lacks (see the top of this
 * file). The backup's own tombstones are not imported: they could only
 * delete something that is on this device now.
 */
export function restoreFromBackup(
  current: AppData,
  backup: AppData,
  { now }: RestoreOptions,
): RestoreResult {
  const here = ensureExerciseData(current);
  const saved = ensureExerciseData(backup);
  const deletedCycles = buildDeletedCycleSet(here.deletedCycles);
  const deletedDays = buildDeletedFreeTrainingDaySet(here.deletedFreeTrainingDays);
  const restored: RestoreSummary = {
    cycles: [],
    freeTrainingDays: 0,
    workoutLogs: 0,
    exerciseMaxes: 0,
  };

  const cycles = new Map(allCycles(here).map((cycle) => [cycle.id, cycle]));
  let currentCycle = here.currentCycle;
  const history = [...here.history];
  const savedCycles = [
    ...(saved.currentCycle != null ? [{ cycle: saved.currentCycle, wasCurrent: true }] : []),
    ...saved.history.map((cycle) => ({ cycle, wasCurrent: false })),
  ];
  for (const { cycle, wasCurrent } of savedCycles) {
    const id = restoreId(
      cycle.id,
      (candidate) => cycles.has(candidate),
      (candidate) => deletedCycles.has(candidate),
    );
    const existing = cycles.get(id);
    if (existing != null) {
      const merged = restoreLogs(existing, cycle);
      if (merged.restored === 0) continue;
      restored.workoutLogs += merged.restored;
      if (currentCycle?.id === existing.id) {
        currentCycle = merged.cycle;
      } else {
        const index = history.findIndex((candidate) => candidate.id === existing.id);
        history[index] = merged.cycle;
      }
      continue;
    }
    const comeback: CycleData = id === cycle.id ? cycle : { ...cycle, id, updatedAt: now };
    cycles.set(id, comeback);
    restored.cycles.push(cycle.name);
    if (wasCurrent && currentCycle == null) {
      currentCycle = comeback;
    } else {
      history.push(comeback);
    }
  }
  history.sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );

  const days = new Map(here.freeTrainingDays.map((day) => [day.id, day]));
  for (const day of saved.freeTrainingDays) {
    const id = restoreId(
      day.id,
      (candidate) => days.has(candidate),
      (candidate) => deletedDays.has(candidate),
    );
    const existing = days.get(id);
    if (existing == null) {
      days.set(id, id === day.id ? day : { ...day, id, updatedAt: now });
      restored.freeTrainingDays += 1;
      continue;
    }
    if (loggedDayFacts(day) === 0 || sameContent(dayContent(existing), dayContent(day))) continue;
    if (loggedDayFacts(existing) === 0) {
      // Nothing logged here: the backup's day takes its place.
      days.set(id, { ...day, id, updatedAt: stampAfter(existing.updatedAt, day.updatedAt) ?? now });
      restored.freeTrainingDays += 1;
      continue;
    }
    if (loggedDayFacts(day) <= loggedDayFacts(existing)) continue;
    // Both hold something and the backup holds more: it comes back as a copy
    // next to this device's day (the first `~rN` id that is free, or that
    // already holds this very copy from an earlier restore).
    const base = baseEntityId(id);
    for (let attempt = 1; ; attempt++) {
      const copyId = `${base}~r${attempt}`;
      if (deletedDays.has(copyId)) continue;
      const there = days.get(copyId);
      if (there == null) {
        days.set(copyId, { ...day, id: copyId, updatedAt: now });
        restored.freeTrainingDays += 1;
        break;
      }
      if (sameContent(dayContent(there), dayContent(day))) break;
    }
  }

  const maxIds = new Set(here.exerciseMaxes.map((entry) => entry.id));
  const addedMaxes = saved.exerciseMaxes.filter(
    // Cycle starting maxes are rebuilt from the cycles themselves.
    (entry) => entry.source !== "cycle" && !maxIds.has(entry.id),
  );
  restored.exerciseMaxes = addedMaxes.length;

  const data = filterDeletedAppEntitiesFromAppData(
    ensureExerciseData({
      currentCycle,
      history,
      profile: {
        bodyWeight: here.profile.bodyWeight ?? saved.profile.bodyWeight,
        sex: here.profile.sex ?? saved.profile.sex,
      },
      exercises: { ...saved.exercises, ...here.exercises },
      exerciseMaxes: [...here.exerciseMaxes, ...addedMaxes],
      freeTrainingDays: [...days.values()],
      deletedCycles: here.deletedCycles,
      deletedFreeTrainingDays: here.deletedFreeTrainingDays,
      deletedDateOverrides: here.deletedDateOverrides,
    }),
  );
  return { data, restored };
}

/** "2 cycles (Cycle 3, Cycle 4), 1 free-training day, 3 workouts and 2 1RM entries". */
export function describeRestore(summary: RestoreSummary): string {
  const parts: string[] = [];
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (summary.cycles.length > 0) {
    parts.push(`${count(summary.cycles.length, "cycle", "cycles")} (${summary.cycles.join(", ")})`);
  }
  if (summary.freeTrainingDays > 0) {
    parts.push(count(summary.freeTrainingDays, "free-training day", "free-training days"));
  }
  if (summary.workoutLogs > 0) parts.push(count(summary.workoutLogs, "workout", "workouts"));
  if (summary.exerciseMaxes > 0) {
    parts.push(count(summary.exerciseMaxes, "1RM entry", "1RM entries"));
  }
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
