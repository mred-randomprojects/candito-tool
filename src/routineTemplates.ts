import type { ExerciseDefinition, FreeTrainingDay } from "./types";
import { formatTrainingLine, resolveExerciseName } from "./trainingText";

export interface RoutineTemplateExercise {
  name: string;
  startWeight: number;
  reps: number[];
  notes?: string;
}

export interface RoutineTemplate {
  id: "monday" | "wednesday" | "friday";
  label: string;
  title: string;
  exercises: RoutineTemplateExercise[];
}

export const ROUTINE_TEMPLATES: readonly RoutineTemplate[] = [
  {
    id: "monday",
    label: "Lun",
    title: "Piernas + empuje",
    exercises: [
      { name: "Sentadilla", startWeight: 70, reps: [6, 6, 6] },
      { name: "Hip thrust", startWeight: 100, reps: [8, 8, 8] },
      { name: "Pallof press", startWeight: 10, reps: [10, 10, 10], notes: "por lado" },
      { name: "Press banca", startWeight: 65, reps: [6, 6, 6] },
      { name: "Tibialis raise", startWeight: 0, reps: [20, 20] },
    ],
  },
  {
    id: "wednesday",
    label: "Mié",
    title: "Tracción",
    exercises: [
      { name: "Dominadas", startWeight: 0, reps: [5, 5, 5, 5] },
      { name: "Remo con apoyo", startWeight: 50, reps: [10, 10, 10] },
      { name: "Face pull", startWeight: 15, reps: [15, 15, 15] },
      { name: "Y-raise", startWeight: 2, reps: [12, 12, 12] },
      { name: "Curl mancuernas", startWeight: 12, reps: [10, 10, 10] },
      { name: "Ab wheel", startWeight: 0, reps: [8, 8, 8] },
    ],
  },
  {
    id: "friday",
    label: "Vie",
    title: "Empuje liviano + core",
    exercises: [
      { name: "Press inclinado mancuernas", startWeight: 22, reps: [10, 10, 10] },
      {
        name: "Landmine press",
        startWeight: 10,
        reps: [10, 10, 10],
        notes: "por lado, barra + 10",
      },
      { name: "Face pull", startWeight: 15, reps: [15, 15, 15] },
      {
        name: "Copenhague",
        startWeight: 0,
        reps: [6, 6, 6],
        notes: "por lado, 3 s arriba",
      },
      {
        name: "Suitcase carry",
        startWeight: 24,
        reps: [30, 30, 30],
        notes: "metros por lado",
      },
    ],
  },
];

const TEMPLATE_ID_BY_WEEKDAY: Record<number, RoutineTemplate["id"] | undefined> = {
  1: "monday",
  3: "wednesday",
  5: "friday",
};

export function templateForDate(date: Date): RoutineTemplate | null {
  const id = TEMPLATE_ID_BY_WEEKDAY[date.getDay()];
  return ROUTINE_TEMPLATES.find((template) => template.id === id) ?? null;
}

export interface LastPerformance {
  date: string;
  sets: { weight: number; reps: number }[];
}

/** Most recent day (by `date` desc, then `updatedAt` desc), excluding excludeDayId, that has an exerciseLog with this exerciseId and ≥1 set with both actualWeight and actualReps non-null. Returns those complete sets. */
export function lastPerformance(
  exerciseId: string,
  days: FreeTrainingDay[],
  excludeDayId?: string,
): LastPerformance | null {
  const sorted = [...days].sort(
    (a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt),
  );
  for (const day of sorted) {
    if (day.id === excludeDayId) continue;
    const sets = day.exerciseLogs
      .filter((log) => log.exerciseId === exerciseId)
      .flatMap((log) =>
        log.setLogs.flatMap((set) =>
          set.actualWeight !== null && set.actualReps !== null
            ? [{ weight: set.actualWeight, reps: set.actualReps }]
            : [],
        ),
      );
    if (sets.length > 0) return { date: day.date, sets };
  }
  return null;
}

/** One line per template exercise via formatTrainingLine(name, sets, notes). Weight = max weight of lastPerformance(resolved id) when resolveExerciseName finds the exercise and a last performance exists; otherwise startWeight. reps from the template. Lines joined with "\n". */
export function templateText(
  template: RoutineTemplate,
  days: FreeTrainingDay[],
  exercises: Record<string, ExerciseDefinition>,
): string {
  return template.exercises
    .map((exercise) => {
      const exerciseId = resolveExerciseName(exercise.name, exercises)?.id;
      const last = exerciseId ? lastPerformance(exerciseId, days) : null;
      const weight = last
        ? Math.max(...last.sets.map((set) => set.weight))
        : exercise.startWeight;
      const sets = exercise.reps.map((reps) => ({ weight, reps }));
      return formatTrainingLine(exercise.name, sets, exercise.notes);
    })
    .join("\n");
}
