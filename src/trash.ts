import type { DeletedFreeTrainingDay, FreeTrainingDay } from "./types";
import { baseEntityId } from "./dataLoss";

/*
 * The trash: a deleted training keeps its data inside its tombstone for
 * TRASH_DAYS, and History lists it with «Recuperar». Tombstones sync and are
 * kept forever, so a day never comes back under its old id (the next sync
 * would delete it again): it comes back as `<id>~rN`, the same rule as a
 * backup restore (backup.ts). A tombstone whose day already came back, here
 * or on another device, is not listed again.
 *
 * Why it exists: on 10 Dec 2026 one tap on the trash of the «Seguir» card
 * deleted the A session of 7 Dec, and only Firestore's one-hour version
 * history had it.
 */
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function suffixOf(id: string): number {
  const match = /~r(\d+)$/.exec(id);
  return match == null ? 0 : Number(match[1]);
}

/** True when `candidate` is a later restore of `id` (`id`'s base with a higher `~rN`). */
function isLaterRestoreOf(candidate: string, id: string): boolean {
  return baseEntityId(candidate) === baseEntityId(id) && suffixOf(candidate) > suffixOf(id);
}

export interface TrashedDay {
  dayId: string;
  deletedAt: string;
  day: FreeTrainingDay;
}

/** What the trash shows: deleted days that still carry their data, newest first. */
export function trashedDays(
  deleted: ReadonlyArray<DeletedFreeTrainingDay>,
  days: ReadonlyArray<FreeTrainingDay>,
  now: Date = new Date(),
): TrashedDay[] {
  const ids = [...days.map((day) => day.id), ...deleted.map((entry) => entry.dayId)];
  return deleted
    .filter((entry): entry is DeletedFreeTrainingDay & { day: FreeTrainingDay } => entry.day != null)
    .filter((entry) => now.getTime() - new Date(entry.deletedAt).getTime() <= TRASH_DAYS * DAY_MS)
    .filter((entry) => !ids.some((id) => isLaterRestoreOf(id, entry.dayId)))
    .map((entry) => ({ dayId: entry.dayId, deletedAt: entry.deletedAt, day: entry.day }))
    .sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
}

/** The day to add back: the next free `~rN` id, stamped now so every device takes it. */
export function restoredDay(
  trashed: TrashedDay,
  deleted: ReadonlyArray<DeletedFreeTrainingDay>,
  days: ReadonlyArray<FreeTrainingDay>,
  now: string,
): FreeTrainingDay {
  const taken = new Set([...days.map((day) => day.id), ...deleted.map((entry) => entry.dayId)]);
  const base = baseEntityId(trashed.dayId);
  let attempt = suffixOf(trashed.dayId) + 1;
  while (taken.has(`${base}~r${attempt}`)) attempt += 1;
  return { ...trashed.day, id: `${base}~r${attempt}`, updatedAt: now };
}

/** Drops the data of tombstones older than TRASH_DAYS, keeping the tombstones. */
export function pruneTrash(
  deleted: ReadonlyArray<DeletedFreeTrainingDay>,
  now: Date = new Date(),
): DeletedFreeTrainingDay[] {
  return deleted.map((entry) =>
    entry.day != null && now.getTime() - new Date(entry.deletedAt).getTime() > TRASH_DAYS * DAY_MS
      ? { dayId: entry.dayId, deletedAt: entry.deletedAt }
      : entry,
  );
}
