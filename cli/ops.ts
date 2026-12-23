/**
 * What the connector reads and writes. The rules are the app's own (src/gym/);
 * backup, precondition, retry and check come with every write (cli/kit.ts).
 * The trainings that do not change go back exactly as they came.
 */
import { randomUUID } from "node:crypto";
import { appDataFromRaw } from "../src/appDataShape";
import { applySessionEdit, GymEditError, gymDayOn, type EditedSession, type SessionEdit } from "../src/gym/gymEdit";
import { localDateString } from "../src/trainingDate";
import { pruneTrash, restoredDay, trashedDays } from "../src/trash";
import type { AppData, FreeTrainingDay, GymLetter } from "../src/types";
import { gymLogOf } from "../src/gym/gymSession";
import { cloudDocument, decode, encode, listItems, type Changes, type FsDocument, type FsValue } from "./kit";

const cloud = cloudDocument({
  app: "candito",
  project: process.env.CANDITO_PROJECT ?? "candito-tool",
  path: process.env.CANDITO_DOC,
  variable: "CANDITO_DOC",
});

function appData(document: FsDocument): AppData {
  return appDataFromRaw(Object.fromEntries(Object.entries(document.fields).map(([key, value]) => [key, decode(value)])));
}

export async function readAppData(): Promise<AppData> {
  return appData(await cloud.read());
}

async function write<T>(
  plan: (data: AppData, document: FsDocument) => { changes: Changes; result: T },
): Promise<T & { backup: string; data: AppData }> {
  const { result, document, backup } = await cloud.write((read) => plan(appData(read), read));
  return { ...result, backup, data: appData(document) };
}

function idOf(value: FsValue): unknown {
  const day = decode(value);
  return typeof day === "object" && day !== null && "id" in day ? day.id : undefined;
}

/** The stored list with one training put in place (or added), the rest untouched. */
function withDay(document: FsDocument, day: FreeTrainingDay): FsValue {
  const items = listItems(document.fields.freeTrainingDays);
  const at = items.findIndex((item) => idOf(item) === day.id);
  const encoded = encode(day);
  return { arrayValue: { values: at < 0 ? [encoded, ...items] : items.map((item, index) => (index === at ? encoded : item)) } };
}

export function saveSession(edit: SessionEdit, today = localDateString()) {
  const id = randomUUID();
  return write<EditedSession>((data, document) => {
    const result = applySessionEdit(data.freeTrainingDays, data.exercises, edit, { now: new Date().toISOString(), today, id });
    return {
      changes: {
        fields: { freeTrainingDays: withDay(document, result.day) },
        maps: { exercises: Object.fromEntries(result.newExercises.map((exercise) => [exercise.id, encode(exercise)])) },
      },
      result,
    };
  });
}

/** Deletes a training the way the app does: a tombstone that keeps it 30 days in the trash. */
export function deleteSession(date: string, letter?: GymLetter) {
  return write<{ day: FreeTrainingDay }>((data, document) => {
    const day = gymDayOn(data.freeTrainingDays, date, letter);
    if (day == null) throw new GymEditError(`No hay entrenamiento${letter != null ? ` ${letter}` : ""} el ${date}.`);
    const others = data.deletedFreeTrainingDays.filter((entry) => entry.dayId !== day.id);
    const deleted = [...pruneTrash(others), { dayId: day.id, deletedAt: new Date().toISOString(), day }];
    const items = listItems(document.fields.freeTrainingDays).filter((item) => idOf(item) !== day.id);
    const fields = { freeTrainingDays: { arrayValue: { values: items } }, deletedFreeTrainingDays: encode(deleted) };
    return { changes: { fields }, result: { day } };
  });
}

export function restoreSession(date: string, letter?: GymLetter) {
  return write<{ day: FreeTrainingDay }>((data, document) => {
    const { deletedFreeTrainingDays: deleted, freeTrainingDays: days } = data;
    const trashed = trashedDays(deleted, days).find(
      (entry) => entry.day.date === date && (letter == null || gymLogOf(entry.day)?.letter === letter),
    );
    if (trashed == null) throw new GymEditError(`La papelera no tiene un entrenamiento${letter != null ? ` ${letter}` : ""} del ${date}.`);
    const day = restoredDay(trashed, deleted, days, new Date().toISOString());
    return { changes: { fields: { freeTrainingDays: withDay(document, day) } }, result: { day } };
  });
}
