import { addDays, format, parseISO, startOfWeek } from "date-fns";
import type {
  ExerciseDefinition,
  FreeTrainingDay,
  FreeTrainingExerciseLog,
  GymChoice,
  GymEventKind,
  GymLetter,
  GymSessionLog,
  GymSlotLog,
  GymTarget,
  SetLog,
} from "../types";
import { createExercise } from "../exerciseCatalog";
import { normalizeName } from "../trainingText";
import { formatWeight } from "../trainingText";
import { ROUNDING_SLACK } from "../weightRounding";
import {
  GYM_PLANS,
  GYM_PLAN_VERSION,
  movementFor,
  movementOf,
  otherLetter,
  slotById,
  type GymMovement,
} from "./gymPlan";

// ---------------------------------------------------------------- reading

/** The day's gym log, or null when it is not a gym day or the log is malformed. */
export function gymLogOf(day: FreeTrainingDay): GymSessionLog | null {
  const gym: unknown = day.gym;
  if (gym == null || typeof gym !== "object") return null;
  const candidate = gym as Partial<GymSessionLog>;
  if (candidate.letter !== "A" && candidate.letter !== "B") return null;
  if (!Array.isArray(candidate.queue) || !Array.isArray(candidate.events)) return null;
  if (candidate.slots == null || typeof candidate.slots !== "object") return null;
  return day.gym ?? null;
}

export function isGymDay(day: FreeTrainingDay): boolean {
  return gymLogOf(day) != null;
}

function completeSets(log: FreeTrainingExerciseLog): { weight: number; reps: number }[] {
  return log.setLogs.flatMap((set) =>
    set.actualWeight !== null && set.actualReps !== null
      ? [{ weight: set.actualWeight, reps: set.actualReps }]
      : [],
  );
}

export function loggedSetCount(day: FreeTrainingDay): number {
  return day.exerciseLogs.reduce((sum, log) => sum + completeSets(log).length, 0);
}

function byRecency(a: FreeTrainingDay, b: FreeTrainingDay): number {
  return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
}

/** Gym days that count as a session: at least one set logged. Newest first. */
export function gymSessions(days: FreeTrainingDay[]): FreeTrainingDay[] {
  return days.filter((day) => isGymDay(day) && loggedSetCount(day) > 0).sort(byRecency);
}

export function nextLetter(days: FreeTrainingDay[]): GymLetter {
  const last = gymSessions(days)[0];
  const letter = last == null ? null : gymLogOf(last)?.letter;
  return letter == null ? "A" : otherLetter(letter);
}

/** Sessions in the Monday-to-Sunday week that contains `today` (yyyy-MM-dd). */
export function sessionsThisWeek(days: FreeTrainingDay[], today: string): number {
  const monday = startOfWeek(parseISO(today), { weekStartsOn: 1 });
  const from = format(monday, "yyyy-MM-dd");
  const to = format(addDays(monday, 6), "yyyy-MM-dd");
  return gymSessions(days).filter((day) => day.date >= from && day.date <= to).length;
}

/** Gym days in a row right before `date`: 0 when there was no gym the day before. */
export function gymDaysInARowBefore(days: FreeTrainingDay[], date: string): number {
  const trained = new Set(gymSessions(days).map((day) => day.date));
  let count = 0;
  while (trained.has(format(addDays(parseISO(date), -count - 1), "yyyy-MM-dd"))) count += 1;
  return count;
}

/** The last times this exercise was done in the gym, in A or B, newest first. */
export function recentSetsForExercise(
  exerciseId: string,
  days: FreeTrainingDay[],
  excludeDayId: string | null,
  limit: number,
): { date: string; letter: GymLetter; sets: { weight: number; reps: number }[] }[] {
  return gymSessions(days)
    .filter((day) => day.id !== excludeDayId)
    .flatMap((day) => {
      const gym = gymLogOf(day);
      const sets = day.exerciseLogs.filter((log) => log.exerciseId === exerciseId).flatMap(completeSets);
      return gym == null || sets.length === 0 ? [] : [{ date: day.date, letter: gym.letter, sets }];
    })
    .slice(0, limit);
}

/** A gym day that was not finished, to resume instead of starting another. */
/**
 * Today's unfinished session, the one the Gym screen offers to continue. Only
 * today's: a past session reopened to correct it (from History) is not «in
 * progress», and offering it next to a trash button cost the A of 7 Dec 2026.
 */
export function openGymDay(days: FreeTrainingDay[], today: string): FreeTrainingDay | null {
  return (
    days
      .filter((day) => {
        const gym = gymLogOf(day);
        return gym != null && gym.finishedAt == null && day.date === today;
      })
      .sort(byRecency)[0] ?? null
  );
}

// ------------------------------------------------------------ progression

interface Performance {
  sets: { weight: number; reps: number }[];
  target: GymTarget | null;
}

/**
 * Earlier gym sessions that logged this exercise, newest first. Only gym
 * days count: the progression starts from the plan's start weights, not from
 * older free-training days logged under another plan.
 */
function history(
  exerciseId: string,
  days: FreeTrainingDay[],
  excludeDayId: string | null,
  onlySlot?: { letter: GymLetter; slotId: string },
): Performance[] {
  return days
    .filter((day) => day.id !== excludeDayId)
    .sort(byRecency)
    .flatMap((day) => {
      const gym = gymLogOf(day);
      if (gym == null) return [];
      if (onlySlot != null) {
        const slot = gym.slots[onlySlot.slotId];
        if (gym.letter !== onlySlot.letter || slot?.exerciseId !== exerciseId) return [];
      }
      const sets = day.exerciseLogs
        .filter((log) => log.exerciseId === exerciseId)
        .flatMap(completeSets);
      if (sets.length === 0) return [];
      const slot = Object.values(gym.slots).find((s) => s.exerciseId === exerciseId);
      return [{ sets, target: slot?.target ?? null }];
    });
}

function workingWeight(performance: Performance): number {
  return Math.max(...performance.sets.map((set) => set.weight));
}

function setsAt(performance: Performance, weight: number): number[] {
  return performance.sets.filter((set) => set.weight === weight).map((set) => set.reps);
}

function total(reps: number[]): number {
  return reps.reduce((sum, count) => sum + count, 0);
}

function met(performance: Performance, goal: number[]): boolean {
  const reps = setsAt(performance, workingWeight(performance));
  return reps.length >= goal.length && goal.every((goalReps, i) => reps[i] >= goalReps);
}

export function roundToStep(weight: number, step: number): number {
  if (step <= 0) return weight;
  return Math.round(weight / step + ROUNDING_SLACK) * step;
}

function repsText(reps: number[]): string {
  return reps.every((r) => r === reps[0]) ? `${reps.length}×${reps[0]}` : reps.join("-");
}

function kg(weight: number): string {
  return weight === 0 ? "peso corporal" : `${formatWeight(weight)} kg`;
}

/** How the lifter gets to the session: what holds the weights back that day. */
export interface Readiness {
  gymYesterday: boolean;
  tiredLegs: boolean;
  lightWeek: boolean;
}

const FRESH: Readiness = { gymYesterday: false, tiredLegs: false, lightWeek: false };

function readinessOf(
  days: FreeTrainingDay[],
  date: string,
  gym: { tiredLegs?: boolean; lightWeek?: boolean },
): Readiness {
  return {
    gymYesterday: gymDaysInARowBefore(days, date) > 0,
    tiredLegs: gym.tiredLegs === true,
    lightWeek: gym.lightWeek === true,
  };
}

function isLegWork(movement: GymMovement): boolean {
  return movement.category === "lower" || movement.legs === true;
}

/**
 * Today's target. Tired legs: leg exercises lose a set and never go up, and
 * that light target is left out of the history next time, so an easy day
 * neither earns nor costs weight. A light week does the same to every
 * exercise: 2 sets instead of 3, the reps and weight of last time.
 */
export function computeTarget(
  movement: GymMovement,
  exerciseId: string,
  days: FreeTrainingDay[],
  excludeDayId: string | null,
  slot: { letter: GymLetter; slotId: string },
  readiness: Readiness = FRESH,
): GymTarget {
  const past = history(
    exerciseId,
    days,
    excludeDayId,
    movement.progression === "ladder" ? slot : undefined,
  ).filter((performance) => performance.target?.light !== true);
  const target = freshTarget(movement, past, readiness.gymYesterday);
  const tired = readiness.tiredLegs && isLegWork(movement);
  if (!tired && !readiness.lightWeek) return target;
  const last = past[0] == null ? null : workingWeight(past[0]);
  const weight = target.weight == null || last == null ? target.weight : Math.min(target.weight, last);
  if (readiness.lightWeek) {
    const sets = tired || movement.reps.length === 3 ? Math.max(1, movement.reps.length - 1) : movement.reps.length;
    return {
      weight,
      reps: heldReps(movement, past[0]).slice(0, sets),
      reason: "Semana liviana: menos series y sin subir. No cambia lo que toca después.",
      light: true,
    };
  }
  return {
    weight,
    reps: movement.reps.slice(0, Math.max(1, movement.reps.length - 1)),
    reason: "Piernas cargadas: una serie menos y sin subir. No cambia lo que toca la próxima.",
    light: true,
  };
}

/** The reps of last time without going up: the goal for linear and fixed, what came out for the rest. */
function heldReps(movement: GymMovement, last: Performance | undefined): number[] {
  if (last == null || movement.progression === "linear" || movement.progression === "fixed") return movement.reps;
  const top = movement.progression === "ladder" ? 5 : (movement.topReps ?? movement.reps[0] + 2);
  const done = setsAt(last, workingWeight(last));
  return movement.reps.map((goal, index) => Math.min(top, done[index] ?? goal));
}

function freshTarget(movement: GymMovement, past: Performance[], gymYesterday: boolean): GymTarget {
  const plan = movement.reps;
  const last = past[0];
  if (last == null) {
    return {
      weight: movement.startWeight,
      reps: plan,
      reason:
        movement.startWeight == null
          ? "Primera vez: elegí un peso con el que salga la meta con 2 reps de sobra."
          : "Primera vez: peso de arranque del plan.",
    };
  }
  const weight = workingWeight(last);
  const lastReps = setsAt(last, weight);
  const lastText = `${repsText(lastReps)} con ${kg(weight)}`;

  switch (movement.progression) {
    case "fixed":
      return { weight: movement.startWeight ?? weight, reps: plan, reason: `La vez pasada: ${lastText}.` };

    case "linear": {
      const goal = last.target?.reps ?? plan;
      if (met(last, goal)) {
        if (gymYesterday) {
          return {
            weight,
            reps: plan,
            reason: `La vez pasada salió ${lastText}, pero ayer también entrenaste → hoy no se sube.`,
          };
        }
        const next = weight + movement.increment;
        return {
          weight: next,
          reps: plan,
          reason: `La vez pasada salió ${lastText} → +${formatWeight(movement.increment)} kg.`,
        };
      }
      // The weight jumped more than one step over the last one that came out
      // (77,5 after 72,5, 22 Dec 2026): go to the step that was skipped.
      const lastMet = past.find((performance) => met(performance, performance.target?.reps ?? plan));
      const skipped = lastMet == null ? weight : workingWeight(lastMet) + movement.increment;
      if (movement.increment > 0 && skipped < weight) {
        return {
          weight: skipped,
          reps: plan,
          reason: `La vez pasada no salió (${lastText}) y era un salto grande → ${kg(skipped)}.`,
        };
      }
      const before = past[1];
      if (
        before != null &&
        workingWeight(before) === weight &&
        !met(before, before.target?.reps ?? plan) &&
        // More reps than the time before is progress, not a stall (militar 4-4-4 → 6-6-5 with 40).
        total(lastReps) <= total(setsAt(before, weight))
      ) {
        const next = roundToStep(weight * 0.9, 2.5);
        return {
          weight: next,
          reps: plan,
          reason: `Dos veces sin salir con ${kg(weight)} → −10 %.`,
        };
      }
      // Far from the goal (2 reps or more short in the best set): the weight
      // that the best set says gives the goal reps (Epley), rounded down.
      const best = Math.max(...lastReps);
      const goalReps = Math.max(...goal);
      if (goalReps - best >= 2 && weight > 0) {
        const step = movement.barbell ? 2.5 : movement.increment > 0 ? movement.increment : 2.5;
        const estimate = (weight * (1 + best / 30)) / (1 + goalReps / 30);
        const next = Math.max(step, Math.floor(estimate / step + ROUNDING_SLACK) * step);
        if (next < weight) {
          return {
            weight: next,
            reps: plan,
            reason: `La vez pasada ${lastText}, lejos de ${goalReps}: con ${kg(next)} deberían salir.`,
          };
        }
      }
      return {
        weight,
        reps: plan,
        reason: `La vez pasada no salió completa (${lastText}) → mismo peso.`,
      };
    }

    case "reps": {
      const top = movement.topReps ?? plan[0] + 2;
      if (lastReps.length >= plan.length && lastReps.slice(0, plan.length).every((r) => r >= top)) {
        if (movement.increment > 0) {
          return {
            weight: weight + movement.increment,
            reps: plan,
            reason: `Llegaste a ${lastText} → +${formatWeight(movement.increment)} kg y vuelta a ${repsText(plan)}.`,
          };
        }
        return {
          weight,
          reps: plan.map(() => top),
          reason: `Ya estás en el tope (${lastText}): mantené.`,
        };
      }
      const reps = plan.map((goal, i) =>
        lastReps[i] == null ? goal : Math.min(top, lastReps[i] + 1),
      );
      return {
        weight,
        reps,
        reason: `La vez pasada ${lastText} → una rep más por serie.`,
      };
    }

    case "ladder": {
      const asked = last.target?.reps ?? plan;
      if (!met(last, asked)) {
        return { weight, reps: asked, reason: `La vez pasada no salió ${repsText(asked)} → repetí.` };
      }
      // From what really came out, not what was asked: extra reps count.
      const goal = asked.map((_, index) => Math.min(5, lastReps[index]));
      if (goal.every((r) => r >= 5)) {
        return {
          weight: weight + movement.increment,
          reps: plan,
          reason: `Salió 5×5 → +${formatWeight(movement.increment)} kg y vuelta a 5×3.`,
        };
      }
      const reps = [...goal];
      const index = reps.findIndex((r) => r < 5);
      reps[index] += 1;
      return { weight, reps, reason: `Salió ${repsText(goal)} → +1 rep en una serie.` };
    }
  }
}

/** Approach sets for barbell lifts: bar ×8, half ×5, three quarters ×3. */
export function approachSets(weight: number | null): { weight: number; reps: number }[] {
  if (weight == null || weight <= 20) return [];
  const sets = [
    { weight: 20, reps: 8 },
    { weight: roundToStep(weight / 2, 2.5), reps: 5 },
    { weight: roundToStep(weight * 0.75, 2.5), reps: 3 },
  ];
  // A set less than 5 kg above the one before it is the same warm-up again: drop it.
  const kept: { weight: number; reps: number }[] = [];
  for (const set of sets) {
    const previous = kept[kept.length - 1];
    if (set.weight >= weight - ROUNDING_SLACK) continue;
    if (previous != null && set.weight < previous.weight + 5) continue;
    kept.push(set);
  }
  return kept;
}

// ------------------------------------------------------------- exercises

/** Catalog exercise for a movement, matched by normalized name; created when missing. */
export function resolveMovementExercise(
  movement: GymMovement,
  exercises: Record<string, ExerciseDefinition>,
  createdAt: string,
): { exercise: ExerciseDefinition; created: boolean } {
  const key = normalizeName(movement.name);
  const found = Object.values(exercises).find(
    (exercise) => exercise.archived !== true && normalizeName(exercise.name) === key,
  );
  if (found != null) return { exercise: found, created: false };
  return {
    exercise: createExercise(movement.name, movement.category, exercises, createdAt),
    created: true,
  };
}

// ------------------------------------------------------------- creating

export function createGymDay(
  letter: GymLetter,
  days: FreeTrainingDay[],
  exercises: Record<string, ExerciseDefinition>,
  date: string,
  now: string,
  id: string,
  /** From lightWeekChoice (lightWeek.ts); undefined outside a light week. */
  lightWeek?: boolean,
): { day: FreeTrainingDay; newExercises: ExerciseDefinition[] } {
  const plan = GYM_PLANS[letter];
  const catalog = { ...exercises };
  const newExercises: ExerciseDefinition[] = [];
  const slots: Record<string, GymSlotLog> = {};
  const readiness = readinessOf(days, date, { lightWeek });
  for (const slot of plan.slots) {
    const { exercise, created } = resolveMovementExercise(slot.primary, catalog, now);
    if (created) {
      catalog[exercise.id] = exercise;
      newExercises.push(exercise);
    }
    const target = computeTarget(slot.primary, exercise.id, days, id, { letter, slotId: slot.id }, readiness);
    slots[slot.id] = {
      slotId: slot.id,
      choice: "primary",
      exerciseId: exercise.id,
      status: "pending",
      target,
      weight: target.weight,
    };
  }
  const day: FreeTrainingDay = {
    id,
    date,
    exerciseLogs: [],
    notes: `Gym ${letter} · ${plan.title}`,
    gym: {
      letter,
      planVersion: GYM_PLAN_VERSION,
      startedAt: null,
      finishedAt: null,
      ...(lightWeek != null ? { lightWeek } : {}),
      queue: plan.slots.map((slot) => slot.id),
      slots,
      events: [],
    },
    createdAt: now,
    updatedAt: now,
  };
  return { day, newExercises };
}

// -------------------------------------------------------------- actions

function withGym(
  day: FreeTrainingDay,
  change: (gym: GymSessionLog) => GymSessionLog,
  extra?: Partial<FreeTrainingDay>,
): FreeTrainingDay {
  const gym = gymLogOf(day);
  if (gym == null) return day;
  return { ...day, ...extra, text: undefined, gym: change(gym) };
}

function event(gym: GymSessionLog, kind: GymEventKind, at: string, slotId?: string) {
  return [...gym.events, slotId == null ? { at, kind } : { at, kind, slotId }];
}

function setSlot(gym: GymSessionLog, slotId: string, patch: Partial<GymSlotLog>) {
  const slot = gym.slots[slotId];
  if (slot == null) return gym.slots;
  return { ...gym.slots, [slotId]: { ...slot, ...patch } };
}

export function startSession(day: FreeTrainingDay, now: string): FreeTrainingDay {
  return withGym(day, (gym) => ({ ...gym, startedAt: now, events: event(gym, "start", now) }));
}

/** Tired legs on or off, before starting: every target is worked out again. */
export function setTiredLegs(day: FreeTrainingDay, tiredLegs: boolean, days: FreeTrainingDay[]): FreeTrainingDay {
  return withReadiness(day, { tiredLegs }, days);
}

/** Takes the light week or turns it down (a normal session), before starting. */
export function setLightWeek(day: FreeTrainingDay, lightWeek: boolean, days: FreeTrainingDay[]): FreeTrainingDay {
  return withReadiness(day, { lightWeek }, days);
}

function withReadiness(
  day: FreeTrainingDay,
  change: Pick<GymSessionLog, "tiredLegs" | "lightWeek">,
  days: FreeTrainingDay[],
): FreeTrainingDay {
  return withGym(day, (gym) => {
    const readiness = readinessOf(days, day.date, { ...gym, ...change });
    const slots = Object.fromEntries(
      Object.entries(gym.slots).map(([slotId, log]) => {
        const planSlot = slotById(gym.letter, slotId);
        if (planSlot == null) return [slotId, log];
        const target = computeTarget(
          movementOf(planSlot, log),
          log.exerciseId,
          days,
          day.id,
          { letter: gym.letter, slotId },
          readiness,
        );
        return [slotId, { ...log, target, weight: target.weight }];
      }),
    );
    return { ...gym, ...change, slots };
  });
}

/** Starts the minimum session: exercises 1 and 2, the rest skipped (each can be brought back). */
export function startMinimumSession(day: FreeTrainingDay, now: string): FreeTrainingDay {
  const started = startSession(day, now);
  const rest = gymLogOf(started)?.queue.slice(2) ?? [];
  return rest.reduce((current, slotId) => skipSlot(current, slotId, now), started);
}

/** Started with «sesión mínima»: the rest was skipped in the same tap that started it. */
export function isMinimumSession(gym: GymSessionLog): boolean {
  return gym.events.some((entry) => entry.kind === "skip" && entry.at === gym.startedAt);
}

export function setWorkingWeight(
  day: FreeTrainingDay,
  slotId: string,
  weight: number | null,
): FreeTrainingDay {
  return withGym(day, (gym) => ({ ...gym, slots: setSlot(gym, slotId, { weight }) }));
}

export function logSet(
  day: FreeTrainingDay,
  slotId: string,
  set: { weight: number; reps: number },
): FreeTrainingDay {
  const gym = gymLogOf(day);
  const slot = gym?.slots[slotId];
  if (gym == null || slot == null) return day;
  const setLog: SetLog = {
    actualReps: set.reps,
    actualWeight: set.weight,
    prescribedWeight: slot.target.weight,
    difficulty: null,
    notes: "",
  };
  const exists = day.exerciseLogs.some((log) => log.exerciseId === slot.exerciseId);
  const exerciseLogs = exists
    ? day.exerciseLogs.map((log) =>
        log.exerciseId === slot.exerciseId ? { ...log, setLogs: [...log.setLogs, setLog] } : log,
      )
    : [...day.exerciseLogs, { exerciseId: slot.exerciseId, setLogs: [setLog], notes: "" }];
  return withGym(day, (current) => current, { exerciseLogs });
}

export function removeSet(day: FreeTrainingDay, slotId: string, index: number): FreeTrainingDay {
  const slot = gymLogOf(day)?.slots[slotId];
  if (slot == null) return day;
  const exerciseLogs = day.exerciseLogs
    .map((log) =>
      log.exerciseId === slot.exerciseId
        ? { ...log, setLogs: log.setLogs.filter((_, i) => i !== index) }
        : log,
    )
    .filter((log) => log.setLogs.length > 0);
  return withGym(day, (gym) => gym, { exerciseLogs });
}

/** Correct a set already logged (the weight or the reps typed by hand). */
export function updateSet(
  day: FreeTrainingDay,
  slotId: string,
  index: number,
  set: { weight: number; reps: number },
): FreeTrainingDay {
  const slot = gymLogOf(day)?.slots[slotId];
  if (slot == null) return day;
  const exerciseLogs = day.exerciseLogs.map((log) =>
    log.exerciseId === slot.exerciseId
      ? {
          ...log,
          setLogs: log.setLogs.map((setLog, i) =>
            i === index ? { ...setLog, actualWeight: set.weight, actualReps: set.reps } : setLog,
          ),
        }
      : log,
  );
  return withGym(day, (gym) => gym, { exerciseLogs });
}

/** A skipped or finished slot goes back to the end of the list, pending again. */
export function backToList(day: FreeTrainingDay, slotId: string, now: string): FreeTrainingDay {
  return withGym(day, (gym) => ({
    ...gym,
    finishedAt: null,
    queue: [...gym.queue.filter((id) => id !== slotId), slotId],
    slots: setSlot(gym, slotId, { status: "pending" }),
    events: event(gym, "back", now, slotId),
  }));
}

export function setsForSlot(day: FreeTrainingDay, slotId: string): { weight: number; reps: number }[] {
  const slot = gymLogOf(day)?.slots[slotId];
  if (slot == null) return [];
  const log = day.exerciseLogs.find((candidate) => candidate.exerciseId === slot.exerciseId);
  return log == null ? [] : completeSets(log);
}

/**
 * Switch a slot to its alternative, back to the original, or to any other
 * exercise (choice "custom" with its name). The sets already logged in this
 * slot stay with the exercise they were logged under, unless `moveSets`: then
 * they move to the new one (they were logged under the wrong exercise).
 */
export function chooseMovement(
  day: FreeTrainingDay,
  slotId: string,
  choice: GymChoice,
  days: FreeTrainingDay[],
  exercises: Record<string, ExerciseDefinition>,
  now: string,
  options: { customName?: string; moveSets?: boolean } = {},
): { day: FreeTrainingDay; newExercises: ExerciseDefinition[] } {
  const gym = gymLogOf(day);
  const planSlot = gym == null ? null : slotById(gym.letter, slotId);
  const current = gym?.slots[slotId];
  const customName = options.customName?.trim();
  if (
    gym == null ||
    planSlot == null ||
    current == null ||
    (choice === "alternative" && planSlot.alternative == null) ||
    (choice === "custom" && (customName == null || customName === ""))
  ) {
    return { day, newExercises: [] };
  }
  const movement = movementFor(planSlot, choice, customName);
  const { exercise, created } = resolveMovementExercise(movement, exercises, now);
  const target = computeTarget(
    movement,
    exercise.id,
    days,
    day.id,
    { letter: gym.letter, slotId },
    readinessOf(days, day.date, gym),
  );

  let exerciseLogs = day.exerciseLogs;
  let weight = target.weight;
  if (options.moveSets && exercise.id !== current.exerciseId) {
    const moving = day.exerciseLogs.find((log) => log.exerciseId === current.exerciseId);
    if (moving != null && moving.setLogs.length > 0) {
      const into = day.exerciseLogs.find((log) => log.exerciseId === exercise.id);
      exerciseLogs = day.exerciseLogs
        .filter((log) => log.exerciseId !== current.exerciseId)
        .map((log) => (log.exerciseId === exercise.id ? { ...log, setLogs: [...log.setLogs, ...moving.setLogs] } : log));
      if (into == null) exerciseLogs = [...exerciseLogs, { ...moving, exerciseId: exercise.id }];
      // The weight of the last set moved is the best guess for the rest of the sets.
      weight = moving.setLogs[moving.setLogs.length - 1]?.actualWeight ?? current.weight ?? target.weight;
    }
  }

  const updated = withGym(
    day,
    (log) => ({
      ...log,
      slots: setSlot(log, slotId, {
        choice,
        customName: choice === "custom" ? customName : undefined,
        exerciseId: exercise.id,
        target,
        weight,
      }),
      events: event(log, choice, now, slotId),
    }),
    { exerciseLogs },
  );
  return { day: updated, newExercises: created ? [exercise] : [] };
}

/**
 * How a slot went against its target: "met" (every set at or above the
 * target's reps and weight), "under" (something logged, but less than the
 * target), "none" (nothing logged).
 */
export function slotOutcome(day: FreeTrainingDay, slotId: string): "met" | "under" | "none" {
  const slot = gymLogOf(day)?.slots[slotId];
  const sets = setsForSlot(day, slotId);
  if (slot == null || sets.length === 0) return "none";
  return slot.target.reps.every((_, index) => setMeetsTarget(slot.target, sets[index], index)) ? "met" : "under";
}

/**
 * Whether one logged set reached the target for its position: the target's
 * reps at the target's weight or more, or, with more weight than the target,
 * at least the target's estimated strength (Epley), so 9 kg × 15 meets
 * 8 kg × 16 (16 Dec 2026: going up in weight showed as rose). Body-weight
 * targets (weight 0) compare reps only: Epley without the body means nothing.
 */
export function setMeetsTarget(
  target: GymTarget,
  set: { weight: number; reps: number } | undefined,
  index: number,
): boolean {
  if (set == null) return false;
  const reps = target.reps[index] ?? target.reps[target.reps.length - 1] ?? 0;
  if (target.weight == null) return set.reps >= reps;
  if (set.weight < target.weight) return false;
  if (set.reps >= reps) return true;
  if (target.weight === 0 || set.weight === target.weight) return false;
  const strength = (weight: number, count: number) => weight * (1 + count / 30);
  return strength(set.weight, set.reps) >= strength(target.weight, reps) - 1e-9;
}

export function doLater(day: FreeTrainingDay, slotId: string, now: string): FreeTrainingDay {
  return withGym(day, (gym) => ({
    ...gym,
    queue: [...gym.queue.filter((id) => id !== slotId), slotId],
    events: event(gym, "later", now, slotId),
  }));
}

export function doNow(day: FreeTrainingDay, slotId: string, now: string): FreeTrainingDay {
  return withGym(day, (gym) => ({
    ...gym,
    queue: [slotId, ...gym.queue.filter((id) => id !== slotId)],
    slots: setSlot(gym, slotId, { status: "pending" }),
    events: event(gym, "now", now, slotId),
  }));
}

function closeSlot(
  day: FreeTrainingDay,
  slotId: string,
  status: "done" | "skipped",
  now: string,
): FreeTrainingDay {
  return withGym(day, (gym) => ({
    ...gym,
    queue: gym.queue.filter((id) => id !== slotId),
    slots: setSlot(gym, slotId, { status }),
    events: event(gym, status === "done" ? "done" : "skip", now, slotId),
  }));
}

export function completeSlot(day: FreeTrainingDay, slotId: string, now: string): FreeTrainingDay {
  return closeSlot(day, slotId, "done", now);
}

export function skipSlot(day: FreeTrainingDay, slotId: string, now: string): FreeTrainingDay {
  return closeSlot(day, slotId, "skipped", now);
}

export function finishSession(day: FreeTrainingDay, now: string): FreeTrainingDay {
  return withGym(day, (gym) => ({ ...gym, finishedAt: now, events: event(gym, "finish", now) }));
}

export function reopenSession(day: FreeTrainingDay, now: string): FreeTrainingDay {
  return withGym(day, (gym) => ({
    ...gym,
    finishedAt: null,
    queue:
      gym.queue.length > 0
        ? gym.queue
        : Object.values(gym.slots)
            .filter((slot) => slot.status === "skipped")
            .map((slot) => slot.slotId),
    events: event(gym, "reopen", now),
  }));
}

// -------------------------------------------------------------- display

export function targetText(target: GymTarget, movement: GymMovement): string {
  const reps = repsText(target.reps);
  const weight =
    target.weight == null
      ? "elegí el peso"
      : target.weight === 0
        ? "peso corporal"
        : `${formatWeight(target.weight)} kg${movement.weightNote ? ` ${movement.weightNote}` : ""}`;
  return `${reps}${movement.repsNote ? ` ${movement.repsNote}` : ""} · ${weight}`;
}

export function restText(seconds: number): string {
  return seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60}'` : `${seconds}"`;
}

// ---------------------------------------------------------------- notes and order

/** The note about one exercise of the session (empty text removes it). */
export function setSlotNote(day: FreeTrainingDay, slotId: string, note: string): FreeTrainingDay {
  return withGym(day, (gym) => ({ ...gym, slots: setSlot(gym, slotId, { note: note.trim() === "" ? undefined : note.trim() }) }));
}

/** The note about the whole session. */
export function setSessionNote(day: FreeTrainingDay, note: string): FreeTrainingDay {
  return withGym(day, (gym) => ({ ...gym, note: note.trim() === "" ? undefined : note.trim() }));
}

/** The note on one logged set of a slot (index among its complete sets). */
export function setSetNote(day: FreeTrainingDay, slotId: string, index: number, note: string): FreeTrainingDay {
  const slot = gymLogOf(day)?.slots[slotId];
  if (slot == null) return day;
  const exerciseLogs = day.exerciseLogs.map((log) =>
    log.exerciseId === slot.exerciseId
      ? { ...log, setLogs: noteOnCompleteSet(log.setLogs, index, note.trim()) }
      : log,
  );
  return withGym(day, (gym) => gym, { exerciseLogs });
}

/** Counts only complete sets, the same ones setsForSlot and setNotesForSlot list. */
function noteOnCompleteSet(setLogs: SetLog[], index: number, note: string): SetLog[] {
  let complete = -1;
  return setLogs.map((setLog) => {
    if (setLog.actualWeight === null || setLog.actualReps === null) return setLog;
    complete += 1;
    return complete === index ? { ...setLog, notes: note } : setLog;
  });
}

/** The notes of a slot's logged sets, in order (empty string: no note). */
export function setNotesForSlot(day: FreeTrainingDay, slotId: string): string[] {
  const slot = gymLogOf(day)?.slots[slotId];
  const log = slot == null ? null : day.exerciseLogs.find((candidate) => candidate.exerciseId === slot.exerciseId);
  return log == null ? [] : log.setLogs.filter((set) => set.actualWeight !== null && set.actualReps !== null).map((set) => set.notes ?? "");
}

/**
 * The notes Max wrote for this exercise the last gym day it was done before
 * `excludeDayId` (exercise note first, then each set's, numbered), so a
 * machine's pin or seat setting written once is there next time
 * (16 Dec 2026: «el eje de arriba en el pin 4»). Null when there are none.
 */
export function lastNotesForExercise(
  exerciseId: string,
  days: FreeTrainingDay[],
  excludeDayId: string | null,
): { date: string; notes: string[] } | null {
  for (const day of [...days].filter((d) => d.id !== excludeDayId).sort(byRecency)) {
    const gym = gymLogOf(day);
    const log = day.exerciseLogs.find((candidate) => candidate.exerciseId === exerciseId);
    if (gym == null || log == null || completeSets(log).length === 0) continue;
    const slot = Object.values(gym.slots).find((candidate) => candidate.exerciseId === exerciseId);
    const notes = [
      ...(slot?.note?.trim() ? [slot.note.trim()] : []),
      ...log.setLogs
        .filter((set) => set.actualWeight !== null && set.actualReps !== null)
        .flatMap((set, index) => (set.notes?.trim() ? [`Serie ${index + 1}: ${set.notes.trim()}`] : [])),
    ];
    return notes.length === 0 ? null : { date: day.date, notes };
  }
  return null;
}

/**
 * Slots in the order they were really done: by the first time each was
 * finished or skipped (a later reopen to correct it does not move it), then
 * the ones never closed, in plan order.
 */
export function slotsInDoneOrder(day: FreeTrainingDay): string[] {
  const gym = gymLogOf(day);
  if (gym == null) return [];
  const firstClose = new Map<string, number>();
  gym.events.forEach((entry, index) => {
    if ((entry.kind === "done" || entry.kind === "skip") && entry.slotId != null && !firstClose.has(entry.slotId)) {
      firstClose.set(entry.slotId, index);
    }
  });
  const plan = GYM_PLANS[gym.letter].slots.map((slot) => slot.id).filter((id) => gym.slots[id] != null);
  return [...plan].sort((a, b) => (firstClose.get(a) ?? Infinity) - (firstClose.get(b) ?? Infinity) || plan.indexOf(a) - plan.indexOf(b));
}

/**
 * What else has been done in this slot before (newest first): the plan's
 * movements and the names typed in «Otro ejercicio», so the list offers
 * those first instead of the whole catalog.
 */
export function pastChoicesForSlot(
  days: FreeTrainingDay[],
  letter: GymLetter,
  slotId: string,
): { choice: GymChoice; customName?: string; date: string }[] {
  const seen = new Set<string>();
  const out: { choice: GymChoice; customName?: string; date: string }[] = [];
  for (const day of [...days].sort(byRecency)) {
    const gym = gymLogOf(day);
    const slot = gym?.letter === letter ? gym.slots[slotId] : undefined;
    if (slot == null || setsForSlot(day, slotId).length === 0) continue;
    const key = slot.choice === "custom" ? `custom:${normalizeName(slot.customName ?? "")}` : slot.choice;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ choice: slot.choice, customName: slot.customName, date: day.date });
  }
  return out;
}
