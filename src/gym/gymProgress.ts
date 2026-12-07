import { format, parseISO, startOfWeek } from "date-fns";
import type { FreeTrainingDay } from "../types";
import { GYM_PLANS, movementFor, slotById } from "./gymPlan";
import { formatWeight } from "../trainingText";
import { gymLogOf } from "./gymSession";

export interface ProgressSet {
  weight: number;
  reps: number;
}

export interface ProgressSession {
  dayId: string;
  date: string;
  sets: ProgressSet[];
}

export interface ProgressWeek {
  /** Monday of the week, yyyy-MM-dd. */
  monday: string;
  sessions: ProgressSession[];
  /** The week's value on the chart: best estimated strength, or total reps without weight. */
  value: number;
}

export interface ExerciseProgress {
  exerciseId: string;
  /** The plan's label for it («Press banca (banco de press)»). */
  name: string;
  /** Every set at body weight: the chart shows total reps instead of kg. */
  bodyweight: boolean;
  /** Oldest first. */
  weeks: ProgressWeek[];
}

/**
 * Estimated one-rep strength of a set (Epley: weight × (1 + reps / 30)), so a
 * week with one more rep at the same weight still shows as progress.
 */
export function estimatedStrength(set: ProgressSet): number {
  return set.reps <= 1 ? set.weight : set.weight * (1 + set.reps / 30);
}

function sessionValue(sets: ProgressSet[], bodyweight: boolean): number {
  if (bodyweight) return sets.reduce((sum, set) => sum + set.reps, 0);
  return Math.max(...sets.map(estimatedStrength));
}

/** Plan order (A1…A6, B1…B6, primary before alternative), for sorting the list. */
function planOrder(): Map<string, number> {
  const order = new Map<string, number>();
  let index = 0;
  for (const plan of Object.values(GYM_PLANS)) {
    for (const slot of plan.slots) {
      for (const movement of [slot.primary, slot.alternative]) {
        if (movement != null && !order.has(movement.label)) order.set(movement.label, index++);
      }
    }
  }
  return order;
}

/** Week-by-week progress of every exercise done in an A/B session. */
export function exerciseProgress(days: FreeTrainingDay[]): ExerciseProgress[] {
  const byExercise = new Map<string, { label: string; sessions: ProgressSession[] }>();
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  for (const day of ordered) {
    const gym = gymLogOf(day);
    if (gym == null) continue;
    for (const slotLog of Object.values(gym.slots)) {
      const slot = slotById(gym.letter, slotLog.slotId);
      const log = day.exerciseLogs.find((candidate) => candidate.exerciseId === slotLog.exerciseId);
      if (slot == null || log == null) continue;
      const sets = log.setLogs.flatMap((set) =>
        set.actualWeight !== null && set.actualReps !== null && set.actualReps > 0
          ? [{ weight: set.actualWeight, reps: set.actualReps }]
          : [],
      );
      if (sets.length === 0) continue;
      const entry = byExercise.get(slotLog.exerciseId) ?? {
        label: movementFor(slot, slotLog.choice).label,
        sessions: [],
      };
      entry.sessions.push({ dayId: day.id, date: day.date, sets });
      byExercise.set(slotLog.exerciseId, entry);
    }
  }

  const order = planOrder();
  return [...byExercise.entries()]
    .map(([exerciseId, { label, sessions }]) => {
      const bodyweight = sessions.every((session) => session.sets.every((set) => set.weight === 0));
      const weeks: ProgressWeek[] = [];
      for (const session of sessions) {
        const monday = format(startOfWeek(parseISO(session.date), { weekStartsOn: 1 }), "yyyy-MM-dd");
        const value = sessionValue(session.sets, bodyweight);
        const last = weeks[weeks.length - 1];
        if (last?.monday === monday) {
          last.sessions.push(session);
          last.value = Math.max(last.value, value);
        } else {
          weeks.push({ monday, sessions: [session], value });
        }
      }
      return { exerciseId, name: label, bodyweight, weeks };
    })
    .sort((a, b) => (order.get(a.name) ?? 999) - (order.get(b.name) ?? 999));
}

/** «3×6 · 70 kg», «70×6 · 72,5×5» when the weight changed, «5-4-3 reps» at body weight. */
export function setsSummary(sets: ProgressSet[]): string {
  const reps = sets.map((set) => set.reps);
  const repsText = reps.every((r) => r === reps[0]) ? `${reps.length}×${reps[0]}` : reps.join("-");
  const weights = new Set(sets.map((set) => set.weight));
  if (weights.size === 1) {
    const weight = sets[0].weight;
    return weight > 0 ? `${repsText} · ${formatWeight(weight)} kg` : `${repsText} reps`;
  }
  return sets.map((set) => `${formatWeight(set.weight)}×${set.reps}`).join(" · ");
}

export function topWeight(week: ProgressWeek): number {
  return Math.max(...week.sessions.flatMap((session) => session.sets.map((set) => set.weight)));
}
