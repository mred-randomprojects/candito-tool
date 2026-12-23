/**
 * What the connector reads and writes. Every write: a backup of the whole
 * document first; one request with the document's update time as a
 * precondition (if the app saved in between, nothing lands and it starts over
 * from a fresh read, twice at most); the other trainings go back exactly as
 * they came; and what Firestore stored is compared with what was sent.
 */
import { randomUUID } from "node:crypto";
import { appDataFromRaw } from "../src/appDataShape";
import { canonicalJson } from "../src/canonicalJson";
import { applySessionEdit, GymEditError, gymDayOn, type EditedSession, type SessionEdit } from "../src/gym/gymEdit";
import { localDateString } from "../src/trainingDate";
import { pruneTrash, restoredDay, trashedDays } from "../src/trash";
import type { AppData, FreeTrainingDay, GymLetter } from "../src/types";
import { gymLogOf } from "../src/gym/gymSession";
import { backup, decode, encode, listItems, readDocument, StaleDocumentError, writeFields, type FsDocument, type FsValue } from "./firestore";

function appData(document: FsDocument): AppData {
  return appDataFromRaw(Object.fromEntries(Object.entries(document.fields).map(([key, value]) => [key, decode(value)])));
}

export async function readAppData(): Promise<AppData> {
  return appData(await readDocument());
}

interface Planned<T> {
  fields: Record<string, FsValue>;
  exercises: Record<string, FsValue>;
  result: T;
}

async function write<T>(plan: (data: AppData, document: FsDocument) => Planned<T>): Promise<T & { backup: string; data: AppData }> {
  for (let attempt = 1; ; attempt++) {
    const document = await readDocument();
    const { fields, exercises, result } = plan(appData(document), document);
    const file = backup(document);
    let stored: FsDocument;
    try {
      stored = await writeFields(document, fields, exercises);
    } catch (error) {
      if (error instanceof StaleDocumentError && attempt < 3) continue;
      throw error;
    }
    for (const [name, value] of Object.entries(fields)) {
      if (canonicalJson(decode(stored.fields[name])) !== canonicalJson(decode(value))) {
        throw new Error(`Se escribió, pero ${name} no quedó como se mandó. Respaldo: ${file}`);
      }
    }
    const allExercises = { ...listFields(document.fields.exercises), ...exercises };
    const after = { ...document.fields, ...fields, exercises: { mapValue: { fields: allExercises } } };
    return { ...result, backup: file, data: appData({ updateTime: stored.updateTime, fields: after }) };
  }
}

function listFields(value: FsValue | undefined): Record<string, unknown> {
  const map = value?.mapValue;
  return typeof map === "object" && map !== null && "fields" in map && typeof map.fields === "object" && map.fields !== null
    ? { ...map.fields }
    : {};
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
      fields: { freeTrainingDays: withDay(document, result.day) },
      exercises: Object.fromEntries(result.newExercises.map((exercise) => [exercise.id, encode(exercise)])),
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
    return { fields: { freeTrainingDays: { arrayValue: { values: items } }, deletedFreeTrainingDays: encode(deleted) }, exercises: {}, result: { day } };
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
    return { fields: { freeTrainingDays: withDay(document, day) }, exercises: {}, result: { day } };
  });
}
