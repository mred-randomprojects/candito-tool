import type {
  Difficulty,
  ExerciseDefinition,
  FreeTrainingDay,
  FreeTrainingExerciseLog,
  SetLog,
} from "./types";

export interface ParsedSet {
  weight: number;
  reps: number;
  difficulty: Difficulty | null;
}

export interface ParsedExercise {
  line: number;
  name: string;
  exerciseId: string | null;
  sets: ParsedSet[];
  notes: string;
}

export interface ParseError {
  line: number;
  message: string;
}

export interface ParsedTrainingText {
  exercises: ParsedExercise[];
  errors: ParseError[];
}

type TokenKind =
  | { kind: "number"; value: number }
  | { kind: "bodyweight" }
  | { kind: "set"; weight: number; reps: string }
  | { kind: "rpe" }
  | { kind: "text" };

const ALIAS_GROUPS: [aliases: string[], targets: string[]][] = [
  [
    ["banca", "press banca", "press de banca", "bench", "bench press", "press plano"],
    ["bench press"],
  ],
  [["sentadilla", "sentadilla alta", "squat", "back squat"], ["squat"]],
  [["peso muerto", "deadlift"], ["deadlift"]],
  [["hip thrust", "hip trust", "empuje de cadera"], ["hip trust", "hip thrust"]],
  [
    [
      "dominadas",
      "dominada",
      "pull up",
      "pull ups",
      "pullup",
      "chin up",
      "chin ups",
      "chinup",
    ],
    ["pull up", "pull ups", "chin up"],
  ],
  [["remo con barra", "remo barra", "barbell row"], ["barbell row"]],
];

const ALIASES = new Map<string, string[]>(
  ALIAS_GROUPS.flatMap(([aliases, targets]) =>
    aliases.map((alias): [string, string[]] => [alias, targets]),
  ),
);

export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function resolveExerciseName(
  name: string,
  exercises: Record<string, ExerciseDefinition>,
): ExerciseDefinition | null {
  const query = normalizeName(name);
  if (query === "") return null;

  const active = Object.values(exercises)
    .filter((exercise) => !exercise.archived)
    .map((exercise) => ({ exercise, key: normalizeName(exercise.name) }));

  for (const target of ALIASES.get(query) ?? []) {
    const hit = active.find((candidate) => candidate.key === target);
    if (hit) return hit.exercise;
  }

  const exact = active.find((candidate) => candidate.key === query);
  if (exact) return exact.exercise;

  const prefixMatches = active.filter(
    ({ key }) =>
      key !== "" && (key.startsWith(query) || query.startsWith(key)),
  );
  return prefixMatches.length === 1 ? prefixMatches[0].exercise : null;
}

function toNumber(text: string): number {
  return Number(text.replace(",", "."));
}

function classify(token: string): TokenKind {
  if (/^\d+(?:[.,]\d+)?$/.test(token)) {
    return { kind: "number", value: toNumber(token) };
  }
  if (/^(bw|pc)$/i.test(token)) return { kind: "bodyweight" };
  const set = /^(\d+(?:[.,]\d+)?|bw|pc)x(.*)$/i.exec(token);
  if (set) {
    const weight = /^(bw|pc)$/i.test(set[1]) ? 0 : toNumber(set[1]);
    return { kind: "set", weight, reps: set[2] };
  }
  if (token.startsWith("@")) return { kind: "rpe" };
  return { kind: "text" };
}

function parseReps(text: string): number | null {
  return /^\d+$/.test(text) && Number(text) >= 1 ? Number(text) : null;
}

function rpeToDifficulty(rpe: number): Difficulty | null {
  switch (rpe) {
    case 6:
      return 1;
    case 7:
      return 2;
    case 8:
      return 3;
    case 9:
      return 4;
    case 10:
      return 5;
    default:
      return null;
  }
}

type LineResult =
  | { name: string; exerciseId: string | null; sets: ParsedSet[] }
  | { message: string };

function parseBody(
  body: string,
  exercises: Record<string, ExerciseDefinition>,
): LineResult {
  const tokens = body.split(/\s+/).filter((token) => token !== "");
  const firstNumeric = tokens.findIndex(
    (token) => classify(token).kind !== "text",
  );
  const nameTokens = firstNumeric === -1 ? tokens : tokens.slice(0, firstNumeric);
  const name = nameTokens.join(" ");
  if (name === "") return { message: "Falta el nombre del ejercicio" };

  const missingWeight = "Falta el peso (0 o bw para peso corporal)";
  let weight: number | null = null;
  let difficulty: Difficulty | null = null;
  const sets: { weight: number; reps: number }[] = [];

  for (const token of tokens.slice(nameTokens.length)) {
    const parsed = classify(token);
    if (weight === null) {
      if (parsed.kind === "number") {
        weight = parsed.value;
      } else if (parsed.kind === "bodyweight") {
        weight = 0;
      } else if (parsed.kind === "set") {
        const setReps = parseReps(parsed.reps);
        if (setReps === null) {
          return { message: `Reps inválidas '${token}'` };
        }
        weight = parsed.weight;
        sets.push({ weight, reps: setReps });
      } else {
        return { message: missingWeight };
      }
    } else if (parsed.kind === "number") {
      const plainReps = parseReps(token);
      if (plainReps === null) return { message: `Reps inválidas '${token}'` };
      sets.push({ weight, reps: plainReps });
    } else if (parsed.kind === "set") {
      const setReps = parseReps(parsed.reps);
      if (setReps === null) return { message: `Reps inválidas '${token}'` };
      weight = parsed.weight;
      sets.push({ weight, reps: setReps });
    } else if (parsed.kind === "rpe") {
      const rpe = /^@(\d+)$/.exec(token);
      const value = rpe ? rpeToDifficulty(Number(rpe[1])) : null;
      if (value === null) return { message: "RPE va de 6 a 10" };
      difficulty = value;
    } else {
      return { message: `No entiendo '${token}'` };
    }
  }

  if (weight === null) return { message: missingWeight };
  if (sets.length === 0) return { message: "Faltan las reps" };

  const exerciseId = resolveExerciseName(name, exercises)?.id ?? null;
  return {
    name,
    exerciseId,
    sets: sets.map((set) => ({ ...set, difficulty })),
  };
}

/** Lines with errors are reported in `errors` and omitted from `exercises`. `line` is 1-based. */
export function parseTrainingText(
  text: string,
  exercises: Record<string, ExerciseDefinition>,
): ParsedTrainingText {
  const result: ParsedTrainingText = { exercises: [], errors: [] };

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) return;

    const hash = raw.indexOf("#");
    const body = hash === -1 ? raw : raw.slice(0, hash);
    const notes = hash === -1 ? "" : raw.slice(hash + 1).trim();
    const parsed = parseBody(body, exercises);

    if ("message" in parsed) {
      result.errors.push({ line, message: parsed.message });
    } else {
      result.exercises.push({ line, ...parsed, notes });
    }
  });

  return result;
}

export function formatWeight(weight: number): string {
  return String(weight);
}

function formatSets(sets: ReadonlyArray<{ weight: number; reps: number }>): string {
  const [first] = sets;
  if (first && sets.every((set) => set.weight === first.weight)) {
    return [formatWeight(first.weight), ...sets.map((set) => String(set.reps))].join(" ");
  }
  return sets.map((set) => `${formatWeight(set.weight)}x${set.reps}`).join(" ");
}

function buildLine(
  name: string,
  sets: ReadonlyArray<{ weight: number; reps: number }>,
  rpe: number | null,
  notes: string,
): string {
  const parts = [name, formatSets(sets)];
  if (rpe !== null) parts.push(`@${rpe}`);
  const note = notes
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join("; ");
  if (note !== "") parts.push(`# ${note}`);
  return parts.join(" ");
}

/** all weights equal → "name W r1 r2 r3"; otherwise "name W1xR1 W2xR2". Appends " # notes" when notes is non-empty (newlines → "; "). */
export function formatTrainingLine(
  name: string,
  sets: ReadonlyArray<{ weight: number; reps: number }>,
  notes = "",
): string {
  return buildLine(name, sets, null, notes);
}

/** Rebuilds text from exerciseLogs for days that have no `text`. Only sets with both actualWeight and actualReps non-null; exercises with no such set are skipped. Name = exercises[id]?.name ?? id. If every set of an exercise shares a non-null difficulty, append " @<difficulty+5>" before the notes. Lines joined with "\n". */
export function formatTrainingText(
  day: FreeTrainingDay,
  exercises: Record<string, ExerciseDefinition>,
): string {
  const lines = day.exerciseLogs.flatMap((log) => {
    const sets = log.setLogs.flatMap((set) =>
      set.actualWeight !== null && set.actualReps !== null
        ? [{ weight: set.actualWeight, reps: set.actualReps, difficulty: set.difficulty }]
        : [],
    );
    if (sets.length === 0) return [];

    const shared = sets[0].difficulty;
    const sharedDifficulty =
      shared !== null && sets.every((set) => set.difficulty === shared)
        ? shared + 5
        : null;
    const name = exercises[log.exerciseId]?.name ?? log.exerciseId;
    return [buildLine(name, sets, sharedDifficulty, log.notes)];
  });
  return lines.join("\n");
}

/** ParsedSet → SetLog { actualReps, actualWeight, difficulty, notes: "" } (omit prescribedWeight). exerciseId null → idForNewExercise(name). */
export function toExerciseLogs(
  parsed: ParsedTrainingText,
  idForNewExercise: (name: string) => string,
): FreeTrainingExerciseLog[] {
  return parsed.exercises.map((exercise) => {
    const setLogs: SetLog[] = exercise.sets.map((set) => ({
      actualReps: set.reps,
      actualWeight: set.weight,
      difficulty: set.difficulty,
      notes: "",
    }));
    return {
      exerciseId: exercise.exerciseId ?? idForNewExercise(exercise.name),
      setLogs,
      notes: exercise.notes,
    };
  });
}
