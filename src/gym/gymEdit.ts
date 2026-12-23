import type { ExerciseDefinition, FreeTrainingDay, GymChoice, GymLetter } from "../types";
import { normalizeName } from "../trainingText";
import { GYM_PLANS, movementOf, slotById, type GymSlot } from "./gymPlan";
import {
  chooseMovement,
  completeSlot,
  createGymDay,
  doNow,
  finishSession,
  gymLogOf,
  logSet,
  nextLetter,
  pastChoicesForSlot,
  removeSet,
  setLightWeek,
  setNotesForSlot,
  setSessionNote,
  setSetNote,
  setSlotNote,
  setsForSlot,
  setTiredLegs,
  setWorkingWeight,
  skipSlot,
  startMinimumSession,
  startSession,
  updateSet,
} from "./gymSession";
import { lightWeekChoice } from "./lightWeek";

/**
 * A whole training, or a correction of one, applied in one go: what Claude's
 * connector (cli/) sends. It only chains the actions the screens use
 * (gymSession.ts), so targets, order, statuses and marks come out the same as
 * tapping them. Anything it cannot place throws GymEditError and nothing is
 * kept: the caller writes the returned day or none.
 */
export class GymEditError extends Error {}

export interface SetInput {
  /** Omitted: body weight, only where the target is body weight. */
  weight?: number;
  reps: number;
  /** "" removes the note; omitted keeps the one the set had. */
  note?: string;
}

export interface ExerciseEdit {
  /** Slot id («A2») or the exercise's name, as Max says it («banca», «laterales»). */
  exercise: string;
  /** Slot id, to log something the plan does not name: it goes in as «Otro ejercicio». */
  slot?: string;
  /** Every set of the exercise, replacing what was logged. [] removes them. */
  sets?: SetInput[];
  /** Single sets to correct, counted from 1; what is left out stays. */
  fixSets?: { set: number; weight?: number; reps?: number; note?: string }[];
  /** Sets on top of the ones logged. */
  addSets?: SetInput[];
  /**
   * When the exercise of the slot changes: true (default), the sets logged
   * were of this one; false, they stay under the exercise they were logged.
   */
  moveSets?: boolean;
  skipped?: boolean;
  /** "" removes it. */
  note?: string;
}

export interface SessionEdit {
  date: string;
  /** Default: the session of that date, or the letter that was due. */
  letter?: GymLetter;
  exercises: ExerciseEdit[];
  note?: string;
  /** Everything still to do that `exercises` does not name was skipped. */
  skipRest?: boolean;
  /** Default: a session of an earlier date, or with nothing left to do, gets finished. */
  finish?: boolean;
  minimum?: boolean;
  tiredLegs?: boolean;
  lightWeek?: boolean;
  /** ISO times, when known. */
  startedAt?: string;
  finishedAt?: string;
}

export interface EditClock {
  now: string;
  /** Local date, yyyy-MM-dd. */
  today: string;
  /** Id for the day, if one has to be created. */
  id: string;
}

export interface EditedSession {
  /** The day before the change; null when it was created. */
  before: FreeTrainingDay | null;
  day: FreeTrainingDay;
  newExercises: ExerciseDefinition[];
}

function fail(message: string): never {
  throw new GymEditError(message);
}

/** The gym day of a date; null when there is none. Throws when the date alone does not tell which. */
export function gymDayOn(days: FreeTrainingDay[], date: string, letter?: GymLetter): FreeTrainingDay | null {
  const found = days.filter((day) => day.date === date && gymLogOf(day) != null);
  const matching = letter == null ? found : found.filter((day) => gymLogOf(day)?.letter === letter);
  if (matching.length <= 1) return matching[0] ?? null;
  const withSets = matching.filter((day) => day.exerciseLogs.length > 0);
  if (withSets.length === 1) return withSets[0];
  return fail(
    letter == null
      ? `El ${date} hay más de un entrenamiento (${matching.map((day) => gymLogOf(day)?.letter).join(", ")}): decí la letra.`
      : `El ${date} hay ${matching.length} entrenamientos ${letter}: hay que corregirlo en la app.`,
  );
}

// ------------------------------------------------------------- names

interface Candidate {
  slotId: string;
  choice: GymChoice;
  customName?: string;
  name: string;
  /** What the slot is using now comes first, then the plan, then the rest. */
  rank: number;
}

const SMALL_WORDS = new Set(["de", "del", "con", "en", "el", "la", "los", "las", "a", "al", "un", "una", "por"]);

function matchScore(query: string, name: string): number {
  const wanted = normalizeName(query);
  const key = normalizeName(name);
  if (wanted === "" || key === "") return 0;
  if (wanted === key) return 3;
  if (key.startsWith(`${wanted} `)) return 2;
  const words = key.split(" ");
  const asked = wanted.split(" ").filter((word) => !SMALL_WORDS.has(word));
  return asked.length > 0 && asked.every((word) => words.some((candidate) => candidate.startsWith(word))) ? 1 : 0;
}

function candidatesOf(
  slot: GymSlot,
  day: FreeTrainingDay,
  days: FreeTrainingDay[],
  exercises: Record<string, ExerciseDefinition>,
): Candidate[] {
  const gym = gymLogOf(day);
  const log = gym?.slots[slot.id];
  if (gym == null || log == null) return [];
  const current = movementOf(slot, log);
  const now = { slotId: slot.id, choice: log.choice, customName: log.customName, rank: 0 };
  const custom = (name: string, rank: number): Candidate => ({ slotId: slot.id, choice: "custom", customName: name, name, rank });
  const planned = [
    { choice: "primary" as const, movement: slot.primary },
    ...(slot.alternative != null ? [{ choice: "alternative" as const, movement: slot.alternative }] : []),
  ];
  const catalogName = exercises[log.exerciseId]?.name;
  return [
    { ...now, name: current.name },
    { ...now, name: current.label },
    ...(catalogName != null ? [{ ...now, name: catalogName }] : []),
    ...planned.flatMap(({ choice, movement }) =>
      [movement.name, movement.label].map((name) => ({ slotId: slot.id, choice, name, rank: choice === "primary" ? 1 : 2 })),
    ),
    ...pastChoicesForSlot(days, gym.letter, slot.id).flatMap((past) =>
      past.choice === "custom" && past.customName != null ? [custom(past.customName, 3)] : [],
    ),
    ...slot.similar.map((name) => custom(name, 4)),
  ];
}

/** Which slot and which movement of it a name means. */
function findCandidate(
  edit: ExerciseEdit,
  day: FreeTrainingDay,
  days: FreeTrainingDay[],
  exercises: Record<string, ExerciseDefinition>,
): Candidate {
  const gym = gymLogOf(day);
  if (gym == null) return fail("El entrenamiento no es de gym A/B.");
  const slots = GYM_PLANS[gym.letter].slots.filter((slot) => gym.slots[slot.id] != null);
  const list = () => slots.map((slot) => `${slot.id} ${movementOf(slot, gym.slots[slot.id]).name}`).join(", ");
  const slotNamed = (id: string) => slots.find((slot) => slot.id === id.trim().toUpperCase());

  const direct = slotNamed(edit.exercise);
  if (direct != null) return candidatesOf(direct, day, days, exercises)[0];

  const only = edit.slot == null ? null : slotNamed(edit.slot);
  if (edit.slot != null && only == null) return fail(`${edit.slot} no está en ${gym.letter}: ${list()}.`);

  const best = (only != null ? [only] : slots)
    .map((slot) => {
      const scored = candidatesOf(slot, day, days, exercises)
        .map((candidate) => ({ candidate, score: matchScore(edit.exercise, candidate.name) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || a.candidate.rank - b.candidate.rank);
      return scored[0];
    })
    .filter((match) => match != null)
    .sort((a, b) => b.score - a.score || a.candidate.rank - b.candidate.rank);
  const [first, second] = best;
  // Part of the name of something never done there («peso muerto» for the Romanian with dumbbells) is a guess: ask.
  if (first != null && first.candidate.rank === 4 && first.score < 3) {
    if (only == null) return fail(`¿«${edit.exercise}» es ${first.candidate.name} (${first.candidate.slotId})? Pasá ese nombre completo, o el suyo con slot.`);
    return { slotId: only.id, choice: "custom", customName: edit.exercise.trim(), name: edit.exercise.trim(), rank: 5 };
  }
  if (first == null) {
    if (only != null) {
      return { slotId: only.id, choice: "custom", customName: edit.exercise.trim(), name: edit.exercise.trim(), rank: 5 };
    }
    return fail(`«${edit.exercise}» no está en ${gym.letter} (${list()}). Si lo hizo en lugar de uno de esos, pasá también slot.`);
  }
  if (second != null && second.score === first.score && second.candidate.rank === first.candidate.rank) {
    return fail(`«${edit.exercise}» puede ser ${first.candidate.slotId} ${first.candidate.name} o ${second.candidate.slotId} ${second.candidate.name}: pasá el id.`);
  }
  return first.candidate;
}

// -------------------------------------------------------------- sets

function checkedSet(set: SetInput, bodyWeight: boolean, name: string): { weight: number; reps: number } {
  const weight = set.weight ?? (bodyWeight ? 0 : fail(`Falta el peso de ${name}.`));
  if (!Number.isFinite(weight) || weight < 0 || weight > 500) return fail(`Peso fuera de rango en ${name}: ${weight} kg.`);
  if (!Number.isInteger(set.reps) || set.reps < 1 || set.reps > 200) return fail(`Repeticiones fuera de rango en ${name}: ${set.reps}.`);
  return { weight, reps: set.reps };
}

/** Replaces the sets one by one, so a set that stays keeps its note and what was asked of it. */
function replaceSets(day: FreeTrainingDay, slotId: string, sets: { weight: number; reps: number }[]): FreeTrainingDay {
  const exerciseId = gymLogOf(day)?.slots[slotId]?.exerciseId;
  const had = day.exerciseLogs.find((log) => log.exerciseId === exerciseId)?.setLogs.length ?? 0;
  let next = day;
  for (let index = had - 1; index >= sets.length; index--) next = removeSet(next, slotId, index);
  sets.forEach((set, index) => {
    next = index < had ? updateSet(next, slotId, index, set) : logSet(next, slotId, set);
  });
  return next;
}

// ------------------------------------------------------------ the edit

export function applySessionEdit(
  allDays: FreeTrainingDay[],
  exercises: Record<string, ExerciseDefinition>,
  edit: SessionEdit,
  clock: EditClock,
): EditedSession {
  if (edit.date > clock.today) return fail(`El ${edit.date} todavía no llegó.`);
  // What the app would have known that day: a session logged late never reads later ones.
  const days = allDays.filter((day) => day.date <= edit.date);
  const before = gymDayOn(days, edit.date, edit.letter);
  const catalog = { ...exercises };
  const newExercises: ExerciseDefinition[] = [];
  const learn = (created: ExerciseDefinition[]) => {
    for (const exercise of created) {
      catalog[exercise.id] = exercise;
      newExercises.push(exercise);
    }
  };

  const at = edit.finishedAt ?? clock.now;
  const startAt = edit.startedAt ?? at;
  if (startAt > at) return fail("La hora de inicio es posterior a la de fin.");

  let day: FreeTrainingDay;
  if (before != null) {
    day = before;
  } else {
    const created = createGymDay(
      edit.letter ?? nextLetter(days),
      days,
      exercises,
      edit.date,
      clock.now,
      clock.id,
      lightWeekChoice(days, edit.date),
    );
    day = created.day;
    learn(created.newExercises);
  }

  const wasFinished = gymLogOf(day)?.finishedAt != null;
  if (gymLogOf(day)?.startedAt == null) {
    if (edit.tiredLegs != null) day = setTiredLegs(day, edit.tiredLegs, days);
    if (edit.lightWeek != null) day = setLightWeek(day, edit.lightWeek, days);
    day = edit.minimum === true ? startMinimumSession(day, startAt) : startSession(day, startAt);
  } else if (edit.tiredLegs != null || edit.lightWeek != null || edit.minimum != null) {
    return fail("Piernas cargadas, semana liviana y sesión mínima se eligen antes de empezar, y este entrenamiento ya empezó.");
  } else if (edit.startedAt != null || edit.finishedAt != null) {
    return fail("Este entrenamiento ya tiene sus horas: solo se pasan al cargar uno nuevo.");
  }

  const finish = edit.finish ?? (wasFinished || edit.date < clock.today);
  const touched = new Set<string>();
  for (const item of edit.exercises) {
    const candidate = findCandidate(item, day, days, catalog);
    const { slotId } = candidate;
    if (touched.has(slotId) && item.sets != null) {
      return fail(`${slotId} viene dos veces. Si hizo dos ejercicios en ese lugar, el segundo va con add_sets y move_sets: false.`);
    }
    touched.add(slotId);
    day = applyExercise(day, item, candidate, { days, catalog, learn, at, finish });
  }

  if (edit.skipRest === true) {
    for (const slotId of gymLogOf(day)?.queue ?? []) {
      if (setsForSlot(day, slotId).length === 0) day = skipSlot(day, slotId, at);
    }
  }
  if (edit.note != null) day = setSessionNote(day, edit.note);
  const gym = gymLogOf(day);
  if (gym != null && gym.finishedAt == null && (finish || (edit.finish == null && gym.queue.length === 0))) {
    day = finishSession(day, at);
  }
  return { before, day: stamped(day, before, clock.now), newExercises };
}

interface Context {
  days: FreeTrainingDay[];
  catalog: Record<string, ExerciseDefinition>;
  learn: (created: ExerciseDefinition[]) => void;
  at: string;
  finish: boolean;
}

function applyExercise(start: FreeTrainingDay, item: ExerciseEdit, candidate: Candidate, context: Context): FreeTrainingDay {
  const { slotId } = candidate;
  let day = start;
  const slotOf = () => gymLogOf(day)?.slots[slotId] ?? fail(`${slotId} no está en este entrenamiento.`);
  const planSlot = slotById(gymLogOf(day)?.letter ?? "A", slotId) ?? fail(`${slotId} no está en el plan.`);

  const sameName =
    normalizeName(movementOf(planSlot, slotOf()).name) ===
    normalizeName(movementOf(planSlot, { choice: candidate.choice, customName: candidate.customName }).name);
  if (!sameName) {
    const changed = chooseMovement(day, slotId, candidate.choice, context.days, context.catalog, context.at, {
      customName: candidate.customName,
      moveSets: item.moveSets ?? true,
    });
    day = changed.day;
    context.learn(changed.newExercises);
  }

  const name = movementOf(planSlot, slotOf()).name;
  const bodyWeight = slotOf().target.weight === 0;
  const checked = (sets: SetInput[]) => sets.map((set) => checkedSet(set, bodyWeight, name));
  if (item.sets != null) day = replaceSets(day, slotId, checked(item.sets));
  for (const fix of item.fixSets ?? []) {
    const had = setsForSlot(day, slotId)[fix.set - 1];
    if (had == null) return fail(`${name} no tiene serie ${fix.set}: hay ${setsForSlot(day, slotId).length}.`);
    day = updateSet(day, slotId, fix.set - 1, checkedSet({ weight: fix.weight ?? had.weight, reps: fix.reps ?? had.reps }, bodyWeight, name));
    if (fix.note != null) day = setSetNote(day, slotId, fix.set - 1, fix.note);
  }
  const firstAdded = setsForSlot(day, slotId).length;
  for (const set of checked(item.addSets ?? [])) day = logSet(day, slotId, set);
  const noted = [
    ...(item.sets ?? []).map((set, index) => ({ index, note: set.note })),
    ...(item.addSets ?? []).map((set, index) => ({ index: firstAdded + index, note: set.note })),
  ];
  for (const { index, note } of noted) if (note != null) day = setSetNote(day, slotId, index, note);

  const logged = setsForSlot(day, slotId);
  const last = logged[logged.length - 1];
  if (item.skipped === true) {
    if (last != null) return fail(`${name} tiene series anotadas: para saltearlo, mandá también sets: [].`);
    if (slotOf().status !== "skipped") day = skipSlot(day, slotId, context.at);
  } else if (item.sets != null || item.addSets != null) {
    if (last == null) {
      if (slotOf().status === "done") day = skipSlot(day, slotId, context.at);
    } else {
      day = setWorkingWeight(day, slotId, last.weight);
      if (slotOf().status === "skipped") day = doNow(day, slotId, context.at);
      const complete = context.finish || logged.length >= slotOf().target.reps.length;
      if (complete && slotOf().status === "pending") day = completeSlot(day, slotId, context.at);
    }
  }
  if (item.note != null) day = setSlotNote(day, slotId, item.note);
  return day;
}

/**
 * The time every device compares when it merges: always later than the version
 * it changes, whatever the clocks say. `edited.base` says which version that
 * was, so a set logged meanwhile on the phone is never lost to it
 * (mergeAppData.ts, latestFreeTrainingDay).
 */
function stamped(day: FreeTrainingDay, before: FreeTrainingDay | null, now: string): FreeTrainingDay {
  if (before == null) return { ...day, updatedAt: now };
  const floor = new Date(before.updatedAt).getTime() + 1;
  const updatedAt = Number.isFinite(floor) ? new Date(Math.max(floor, new Date(now).getTime())).toISOString() : now;
  const mark = before.edited?.at === before.updatedAt ? before.edited : null;
  const base = mark?.base ?? before.updatedAt;
  return { ...day, updatedAt, edited: { base, over: mark == null ? [] : [...mark.over, mark.at], at: updatedAt } };
}

/** One line per slot with something to say, for the answer: name, sets, notes. */
export function sessionLines(day: FreeTrainingDay): { slotId: string; name: string; status: string; notes: string[] }[] {
  const gym = gymLogOf(day);
  if (gym == null) return [];
  return GYM_PLANS[gym.letter].slots.flatMap((slot) => {
    const log = gym.slots[slot.id];
    if (log == null) return [];
    const notes = [
      ...(log.note != null && log.note !== "" ? [log.note] : []),
      ...setNotesForSlot(day, slot.id).flatMap((note, index) => (note.trim() === "" ? [] : [`serie ${index + 1}: ${note.trim()}`])),
    ];
    return [{ slotId: slot.id, name: movementOf(slot, log).name, status: log.status, notes }];
  });
}
