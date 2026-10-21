import type {
  AppData,
  CycleData,
  ExerciseDefinition,
  ExerciseMaxEntry,
  FreeTrainingDay,
  UserProfile,
} from "./types";
import { ensureExerciseData, migrateCycleExerciseInputs } from "./exerciseCatalog";
import {
  buildDeletedCycleSet,
  buildDeletedFreeTrainingDaySet,
  filterDeletedAppEntitiesFromAppData,
  upsertDeletedCycle,
} from "./deletedAppEntities";
import {
  appDataFromRaw,
  checkList,
  checkProfile,
  checkRecord,
  isCycleData,
  isDeletedCycle,
  isDeletedDateOverride,
  isDeletedFreeTrainingDay,
  isExerciseDefinition,
  isExerciseMaxEntry,
  isFreeTrainingDay,
  isPlainObject,
  type Checked,
} from "./appDataShape";

const STORAGE_KEY = "candito-cycle";
const HISTORY_KEY = "candito-history";
const PROFILE_KEY = "candito-profile";
const EXERCISES_KEY = "candito-exercises";
const EXERCISE_MAXES_KEY = "candito-exercise-maxes";
const FREE_TRAINING_DAYS_KEY = "candito-free-training-days";
const DELETED_ENTITIES_KEY = "candito-deleted-entities";

// --- Shared quota ---

/** Every app on mred-randomprojects.github.io shares one ~5 MB localStorage. */
export const ORIGIN_QUOTA_BYTES = 5 * 1024 * 1024; // the meters count UTF-16: chars × 2

export function isQuotaError(e: unknown): boolean {
  return (
    e instanceof DOMException &&
    (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22)
  );
}

/** This app's bytes vs. everybody else's. Reads lengths only. */
export function storageUsage(isMine: (key: string) => boolean): { mine: number; others: number } {
  let mine = 0;
  let others = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === null) continue;
      const bytes = (key.length + (localStorage.getItem(key)?.length ?? 0)) * 2;
      if (isMine(key)) mine += bytes;
      else others += bytes;
    }
  } catch {
    /* storage blocked */
  }
  return { mine, others };
}

export function isCanditoKey(key: string): boolean {
  return key.startsWith("candito-");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

/**
 * Why a save failed (`"full"`) or the meter is nearly full (`"almost-full"`).
 * The bytes may be other apps': deleting cycles is only suggested when this
 * app holds at least half of what is stored.
 */
export function storageSpaceMessage(
  kind: "full" | "almost-full",
  usage: { mine: number; others: number },
): string {
  const lead =
    kind === "full"
      ? "This browser is out of space for this site."
      : "This browser is almost out of space for this site.";
  const shared = `All apps on mred-randomprojects.github.io share about 5 MB: this one uses ${formatBytes(usage.mine)}, the others ${formatBytes(usage.others)}.`;
  const advice =
    usage.mine >= usage.others
      ? " Deleting old cycles you no longer need, from History, frees space."
      : "";
  return `${lead} ${shared}${advice}`;
}

export class StorageQuotaError extends Error {
  constructor() {
    super(storageSpaceMessage("full", storageUsage(isCanditoKey)));
    this.name = "StorageQuotaError";
  }
}

/**
 * Wraps localStorage.setItem and throws a clear StorageQuotaError
 * when the browser's quota is exceeded.
 */
function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (e: unknown) {
    if (isQuotaError(e)) {
      throw new StorageQuotaError();
    }
    throw e;
  }
}

/**
 * Backfills the `name` field for cycles saved before the history feature existed.
 */
function migrateCycle(cycle: CycleData, fallbackIndex: number): CycleData {
  return migrateCycleExerciseInputs(cycle, fallbackIndex);
}

// --- Reading defensively ---
//
// The app saves everything back right after it loads, so whatever a loader
// drops is gone from this device on the next save. Before dropping anything,
// the raw string is kept: the first time under `candito-corrupt-recovery:<key>`
// (never replaced), and each later, different time under
// `candito-corrupt-recovery:<key>:<ISO time>`, keeping the newest few of those
// (the localStorage quota is shared with every app on the site).

export const CORRUPT_RECOVERY_PREFIX = "candito-corrupt-recovery:";

/** How many later copies of one key are kept, besides the first. */
export const LATER_CORRUPT_COPIES = 3;

function stashCorrupt(key: string): void {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return;
    const firstKey = `${CORRUPT_RECOVERY_PREFIX}${key}`;
    const firstCopy = localStorage.getItem(firstKey);
    if (firstCopy === null) {
      localStorage.setItem(firstKey, raw);
      return;
    }
    if (firstCopy === raw) return;

    const laterPrefix = `${firstKey}:`;
    const laterKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const candidate = localStorage.key(i);
      if (candidate !== null && candidate.startsWith(laterPrefix)) laterKeys.push(candidate);
    }
    // Loaders run more than once per load: the same value is kept once.
    if (laterKeys.some((laterKey) => localStorage.getItem(laterKey) === raw)) return;

    const stamp = new Date().toISOString();
    let stashKey = `${laterPrefix}${stamp}`;
    for (let n = 2; localStorage.getItem(stashKey) !== null; n++) {
      stashKey = `${laterPrefix}${stamp}#${n}`;
    }
    localStorage.setItem(stashKey, raw);
    // ISO times sort by time: drop the oldest beyond the limit.
    const stale = laterKeys.sort().slice(0, Math.max(0, laterKeys.length + 1 - LATER_CORRUPT_COPIES));
    for (const staleKey of stale) localStorage.removeItem(staleKey);
  } catch {
    // Full or blocked: nothing more to do.
  }
}

/**
 * The parsed value of `key`, or `undefined` when there is nothing usable: the
 * key is missing, storage is blocked, or the value is not JSON (stashed).
 */
function readJson(key: string): { value: unknown } | undefined {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  try {
    return { value: JSON.parse(raw) };
  } catch {
    stashCorrupt(key);
    return undefined;
  }
}

/** Unwraps a checked value, stashing the raw string first if anything was dropped. */
function keepValid<T>(key: string, checked: Checked<T>): T {
  if (!checked.intact) stashCorrupt(key);
  return checked.value;
}

/** Applies `migrate` item by item: one item that throws is dropped, not the list. */
function migrateEach<T>(
  key: string,
  items: T[],
  migrate: (item: T, index: number) => T,
): T[] {
  const migrated: T[] = [];
  items.forEach((item, index) => {
    try {
      migrated.push(migrate(item, index));
    } catch {
      stashCorrupt(key);
    }
  });
  return migrated;
}

type DeletedEntities = Pick<
  AppData,
  "deletedCycles" | "deletedFreeTrainingDays" | "deletedDateOverrides"
>;

const DEFAULT_DELETED_ENTITIES: DeletedEntities = {
  deletedCycles: [],
  deletedFreeTrainingDays: [],
  deletedDateOverrides: [],
};

function loadDeletedEntities(): DeletedEntities {
  const stored = readJson(DELETED_ENTITIES_KEY);
  if (stored === undefined) return DEFAULT_DELETED_ENTITIES;
  const parsed = stored.value;
  if (!isPlainObject(parsed)) {
    stashCorrupt(DELETED_ENTITIES_KEY);
    return DEFAULT_DELETED_ENTITIES;
  }
  return {
    deletedCycles: keepValid(
      DELETED_ENTITIES_KEY,
      checkList(parsed.deletedCycles, isDeletedCycle),
    ),
    deletedFreeTrainingDays: keepValid(
      DELETED_ENTITIES_KEY,
      checkList(parsed.deletedFreeTrainingDays, isDeletedFreeTrainingDay),
    ),
    deletedDateOverrides: keepValid(
      DELETED_ENTITIES_KEY,
      checkList(parsed.deletedDateOverrides, isDeletedDateOverride),
    ),
  };
}

function saveDeletedEntities(data: DeletedEntities): void {
  safeSetItem(DELETED_ENTITIES_KEY, JSON.stringify(data));
}

// --- Current cycle ---

export function loadCycle(): CycleData | null {
  const stored = readJson(STORAGE_KEY);
  if (stored === undefined) return null;
  const cycle = stored.value;
  if (!isCycleData(cycle)) {
    stashCorrupt(STORAGE_KEY);
    return null;
  }
  const deletedCycleSet = buildDeletedCycleSet(loadDeletedEntities().deletedCycles);
  if (deletedCycleSet.has(cycle.id)) return null;
  const history = loadHistory();
  try {
    return migrateCycle(cycle, history.length + 1);
  } catch {
    stashCorrupt(STORAGE_KEY);
    return null;
  }
}

export function saveCycle(cycle: CycleData): void {
  safeSetItem(STORAGE_KEY, JSON.stringify(cycle));
}

export function clearCycle(): void {
  localStorage.removeItem(STORAGE_KEY);
}

// --- History ---

export function loadHistory(): CycleData[] {
  const stored = readJson(HISTORY_KEY);
  if (stored === undefined) return [];
  const history = keepValid(HISTORY_KEY, checkList(stored.value, isCycleData));
  const deletedCycleSet = buildDeletedCycleSet(loadDeletedEntities().deletedCycles);
  return migrateEach(
    HISTORY_KEY,
    history.filter((cycle) => !deletedCycleSet.has(cycle.id)),
    (c, i) => migrateCycle(c, i + 1),
  );
}

function saveHistory(history: CycleData[]): void {
  safeSetItem(HISTORY_KEY, JSON.stringify(history));
}

export function archiveCycle(cycle: CycleData): void {
  const history = loadHistory();
  history.push(cycle);
  saveHistory(history);
}

export function renameCycleInHistory(cycleId: string, newName: string): void {
  const history = loadHistory();
  const updated = history.map((c) =>
    c.id === cycleId ? { ...c, name: newName, updatedAt: new Date().toISOString() } : c,
  );
  saveHistory(updated);
}

export function updateCycleInHistory(
  cycleId: string,
  updates: Pick<CycleData, "name" | "inputs"> &
    Partial<Pick<CycleData, "updatedAt" | "dateOverrides">>,
): void {
  const history = loadHistory();
  const updated = history.map((c) =>
    c.id === cycleId ? { ...c, ...updates } : c,
  );
  saveHistory(updated);
}

export function deleteCycleFromHistory(cycleId: string): void {
  const history = loadHistory();
  const deletedEntities = loadDeletedEntities();
  saveDeletedEntities({
    ...deletedEntities,
    deletedCycles: upsertDeletedCycle(deletedEntities.deletedCycles, {
      cycleId,
      deletedAt: new Date().toISOString(),
    }),
  });
  saveHistory(history.filter((c) => c.id !== cycleId));
}

// --- User profile ---

export function loadProfile(): UserProfile {
  const stored = readJson(PROFILE_KEY);
  if (stored === undefined) return {};
  return keepValid(PROFILE_KEY, checkProfile(stored.value));
}

export function saveProfile(profile: UserProfile): void {
  safeSetItem(PROFILE_KEY, JSON.stringify(profile));
}

// --- Exercises ---

export function loadExercises(): Record<string, ExerciseDefinition> {
  const stored = readJson(EXERCISES_KEY);
  if (stored === undefined) return {};
  return keepValid(EXERCISES_KEY, checkRecord(stored.value, isExerciseDefinition));
}

export function saveExercises(exercises: Record<string, ExerciseDefinition>): void {
  safeSetItem(EXERCISES_KEY, JSON.stringify(exercises));
}

export function loadExerciseMaxes(): ExerciseMaxEntry[] {
  const stored = readJson(EXERCISE_MAXES_KEY);
  if (stored === undefined) return [];
  return keepValid(EXERCISE_MAXES_KEY, checkList(stored.value, isExerciseMaxEntry));
}

export function saveExerciseMaxes(maxes: ExerciseMaxEntry[]): void {
  safeSetItem(EXERCISE_MAXES_KEY, JSON.stringify(maxes));
}

export function loadFreeTrainingDays(): FreeTrainingDay[] {
  const stored = readJson(FREE_TRAINING_DAYS_KEY);
  if (stored === undefined) return [];
  const days = keepValid(
    FREE_TRAINING_DAYS_KEY,
    checkList(stored.value, isFreeTrainingDay),
  );
  const deletedDaySet = buildDeletedFreeTrainingDaySet(
    loadDeletedEntities().deletedFreeTrainingDays,
  );
  return days.filter((day) => !deletedDaySet.has(day.id));
}

export function saveFreeTrainingDays(days: FreeTrainingDay[]): void {
  safeSetItem(FREE_TRAINING_DAYS_KEY, JSON.stringify(days));
}

// --- Whole-app data ---

export function loadAppData(): AppData {
  const deletedEntities = loadDeletedEntities();
  return filterDeletedAppEntitiesFromAppData(
    ensureExerciseData({
      currentCycle: loadCycle(),
      history: loadHistory(),
      profile: loadProfile(),
      exercises: loadExercises(),
      exerciseMaxes: loadExerciseMaxes(),
      freeTrainingDays: loadFreeTrainingDays(),
      ...deletedEntities,
    }),
  );
}

export function saveAppData(data: AppData): void {
  if (data.currentCycle != null) {
    saveCycle(data.currentCycle);
  } else {
    clearCycle();
  }
  saveHistory(data.history);
  saveProfile(data.profile);
  saveExercises(data.exercises);
  saveExerciseMaxes(data.exerciseMaxes);
  saveFreeTrainingDays(data.freeTrainingDays);
  saveDeletedEntities({
    deletedCycles: data.deletedCycles,
    deletedFreeTrainingDays: data.deletedFreeTrainingDays,
    deletedDateOverrides: data.deletedDateOverrides,
  });
}

// --- Safety copy ---
//
// This device's data as it was right before a cloud merge took something
// away from it (a delete on another device, or a bad write wiping the
// document). One copy, kept until the lifter restores or dismisses it; a
// later loss is added to it (see safetyCopy.ts).

export const SAFETY_COPY_KEY = "candito-safety-copy";

export interface SafetyCopy {
  savedAt: string;
  data: AppData;
}

export function loadSafetyCopy(): SafetyCopy | null {
  const stored = readJson(SAFETY_COPY_KEY);
  if (stored === undefined) return null;
  const value = stored.value;
  if (!isPlainObject(value) || typeof value.savedAt !== "string" || !isPlainObject(value.data)) {
    return null;
  }
  return { savedAt: value.savedAt, data: appDataFromRaw(value.data) };
}

/**
 * False when it was not stored: storage blocked or full, or so close to full
 * that the copy would crowd out the saves of the data itself (the quota is
 * shared with every app on the site).
 */
export function saveSafetyCopy(copy: SafetyCopy): boolean {
  try {
    const json = JSON.stringify(copy);
    const usage = storageUsage(() => true);
    if (usage.mine + (SAFETY_COPY_KEY.length + json.length) * 2 > ORIGIN_QUOTA_BYTES * 0.9) {
      return false;
    }
    localStorage.setItem(SAFETY_COPY_KEY, json);
    return true;
  } catch {
    return false;
  }
}

export function clearSafetyCopy(): void {
  try {
    localStorage.removeItem(SAFETY_COPY_KEY);
  } catch {
    // Blocked storage: nothing was stored either.
  }
}

// --- Migration helper ---

/**
 * Returns the next default cycle name based on how many cycles exist.
 */
export function nextCycleName(): string {
  const history = loadHistory();
  const current = loadCycle();
  const total = history.length + (current != null ? 1 : 0);
  return `Cycle ${total + 1}`;
}
