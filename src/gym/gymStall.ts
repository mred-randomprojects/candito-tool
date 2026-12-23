import { differenceInCalendarDays, parseISO } from "date-fns";
import type { FreeTrainingDay, GymLetter } from "../types";
import { formatWeight } from "../trainingText";
import { slotById, type GymMovement } from "./gymPlan";
import { estimatedStrength, type ProgressSet } from "./gymProgress";
import { gymDaysInARowBefore, gymLogOf, gymSessions, isMinimumSession, setsForSlot } from "./gymSession";

/**
 * Tells when a main lift has stopped progressing. It only reads and warns: the
 * targets come from `computeTarget` and nothing here changes them.
 *
 * - Mark: the best session so far, weight and average reps together (Epley), so
 *   60×6-8-6 → 60×8-8-8 is progress.
 * - Short session: it did not beat the mark and came out under what the app
 *   asked, in weight or in reps. Going lighter than asked counts too.
 * - Cycle: short sessions, then the app lowers the weight, then it climbs again.
 * - Stalled: two short sessions in the climb after a drop (the plan's «two
 *   times», so one bad day is not enough), or four short sessions with the same
 *   mark when the weight never dropped (lighter than asked every time, which
 *   the app takes as done and never resets).
 * - Beating the mark clears everything. So does a long break: strength comes
 *   back from below, and that is not a stall.
 */
const SHORT_AFTER_DROP = 2;
const SHORT_WITHOUT_DROP = 4;

/** The breaks in Max's log that cost him weight started at 10 days (plan-gym.md, section 1). */
const LONG_BREAK_DAYS = 10;
/** The first week back does not count (plan-gym.md, section 4). */
const COMEBACK_DAYS = 7;

/** From this many stalled lifts on, it is the scheme and not one exercise. */
export const STALLED_LIFTS_FOR_REVIEW = 2;

const MAIN_LIFTS: { letter: GymLetter; slotId: string; name: string; stalledWord: string }[] = [
  { letter: "A", slotId: "A1", name: "Sentadilla", stalledWord: "frenada" },
  { letter: "A", slotId: "A2", name: "Press banca", stalledWord: "frenado" },
  { letter: "B", slotId: "B1", name: "Hip thrust", stalledWord: "frenado" },
  { letter: "B", slotId: "B2", name: "Press militar", stalledWord: "frenado" },
];

export interface LiftStall {
  exerciseId: string;
  name: string;
  /** Weight of the mark it has not beaten. */
  weight: number;
  /** Climbs that ended without beating the mark; 1 when the weight never dropped. */
  cycles: number;
  shortSessions: number;
  /** «Sentadilla: frenada en 100 kg, dos ciclos sin pasar». */
  text: string;
}

interface Mark {
  strength: number;
  weight: number;
}

/** The best weight of the session with its average reps over the planned sets; a set not done is 0 reps. */
function sessionMark(sets: ProgressSet[], plannedSets: number): Mark {
  return [...new Set(sets.map((set) => set.weight))]
    .map((weight) => {
      const reps = sets
        .filter((set) => set.weight >= weight)
        .map((set) => set.reps)
        .sort((a, b) => b - a)
        .slice(0, plannedSets);
      return { weight, strength: strengthAt(weight, reps, plannedSets) };
    })
    .reduce((best, mark) => (mark.strength > best.strength ? mark : best));
}

function strengthAt(weight: number, reps: number[], sets: number): number {
  return estimatedStrength({ weight, reps: reps.reduce((sum, count) => sum + count, 0) / sets });
}

const NUMBERS = ["cero", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];

function inWords(count: number): string {
  return NUMBERS[count] ?? String(count);
}

/** The dates of the first session after each long break. */
function comebackDates(sessions: FreeTrainingDay[]): string[] {
  return sessions.flatMap((day, index) => {
    const previous = sessions[index - 1];
    return previous != null && differenceInCalendarDays(parseISO(day.date), parseISO(previous.date)) >= LONG_BREAK_DAYS
      ? [day.date]
      : [];
  });
}

function liftStall(
  lift: (typeof MAIN_LIFTS)[number],
  movement: GymMovement,
  sessions: FreeTrainingDay[],
  comebacks: string[],
): LiftStall | null {
  const plannedSets = movement.reps.length;
  let exerciseId: string | null = null;
  let mark: Mark | null = null;
  let short = 0;
  let shortAfterDrop = 0;
  let cycles = 0;
  /** Heaviest weight of a short session since the last drop. */
  let shortWeight: number | null = null;
  /** Lowest weight the app has asked since it lowered it; null while it has not. */
  let low: number | null = null;
  let newClimb = false;
  let comeback: string | null = null;
  const reset = () => {
    short = 0;
    shortAfterDrop = 0;
    cycles = 0;
    shortWeight = null;
    low = null;
    newClimb = false;
  };

  for (const day of sessions) {
    const gym = gymLogOf(day);
    const slot = gym?.letter === lift.letter ? gym.slots[lift.slotId] : undefined;
    if (gym == null || slot == null || slot.choice !== "primary" || slot.status === "skipped") continue;
    if (slot.status !== "done" && gym.finishedAt == null) continue;
    const sets = setsForSlot(day, lift.slotId).filter((set) => set.weight > 0 && set.reps > 0);
    if (sets.length === 0) continue;
    exerciseId = slot.exerciseId;
    // Light week or tired legs: the progression leaves it out, and so does the mark.
    if (slot.target.light === true) continue;

    const lastComeback = comebacks.filter((date) => date <= day.date).pop() ?? null;
    if (lastComeback !== comeback) {
      comeback = lastComeback;
      reset();
    }

    const result = sessionMark(sets, plannedSets);
    if (mark == null || result.strength > mark.strength + 1e-6) {
      mark = result;
      reset();
      continue;
    }

    const target = slot.target;
    const goalMet = sets.every((set, index) => set.reps >= (target.reps[index] ?? 0));
    const heldBack =
      gymDaysInARowBefore(sessions, day.date) > 0 ||
      isMinimumSession(gym) ||
      // Deload or cut short: fewer sets, and the ones done came out.
      (sets.length < plannedSets && goalMet) ||
      (lastComeback != null && differenceInCalendarDays(parseISO(day.date), parseISO(lastComeback)) < COMEBACK_DAYS);
    if (heldBack) continue;

    const weight = Math.max(...sets.map((set) => set.weight));
    if (target.weight != null) {
      if (shortWeight != null && target.weight < shortWeight) {
        low = target.weight;
        shortWeight = null;
        newClimb = true;
      } else if (low != null) {
        low = Math.min(low, target.weight);
      }
    }

    const asked = target.weight == null ? 0 : strengthAt(target.weight, target.reps, target.reps.length);
    if (goalMet && result.strength >= asked - 1e-6) continue;

    short += 1;
    shortWeight = Math.max(shortWeight ?? 0, weight);
    if (cycles === 0) cycles = 1;
    if (low != null && Math.max(target.weight ?? 0, weight) > low) {
      shortAfterDrop += 1;
      if (newClimb) cycles += 1;
      newClimb = false;
    }
  }

  if (exerciseId == null || mark == null) return null;
  if (shortAfterDrop < SHORT_AFTER_DROP && short < SHORT_WITHOUT_DROP) return null;
  const since = cycles > 1 ? `${inWords(cycles)} ciclos sin pasar` : `${inWords(short)} veces sin pasar`;
  return {
    exerciseId,
    name: lift.name,
    weight: mark.weight,
    cycles,
    shortSessions: short,
    text: `${lift.name}: ${lift.stalledWord} en ${formatWeight(mark.weight)} kg, ${since}`,
  };
}

/** The main lifts that have stopped progressing, in plan order. */
export function stalledLifts(days: FreeTrainingDay[]): LiftStall[] {
  const sessions = gymSessions(days).reverse();
  const comebacks = comebackDates(sessions);
  return MAIN_LIFTS.flatMap((lift) => {
    const movement = slotById(lift.letter, lift.slotId)?.primary;
    const stall = movement == null ? null : liftStall(lift, movement, sessions, comebacks);
    return stall == null ? [] : [stall];
  });
}
