import { describe, it, expect } from "vitest";
import {
  formatTrainingLine,
  formatTrainingText,
  formatWeight,
  normalizeName,
  parseTrainingText,
  resolveExerciseName,
  toExerciseLogs,
} from "./trainingText";
import type { ExerciseDefinition, FreeTrainingDay } from "./types";

const CREATED_AT = "2026-01-01T00:00:00.000Z";

function exercise(
  id: string,
  name: string,
  archived?: boolean,
): ExerciseDefinition {
  return { id, name, category: "accessory", createdAt: CREATED_AT, archived };
}

const CATALOG: Record<string, ExerciseDefinition> = {
  bench: exercise("bench", "Bench Press"),
  squat: exercise("squat", "Squat"),
  hip: exercise("hip", "Hip Trust"),
  pull: exercise("pull", "Pull up"),
  pallof: exercise("pallof", "Pallof Press"),
};

describe("normalizeName", () => {
  it("lowercases, strips accents and collapses punctuation", () => {
    expect(normalizeName("  Press  Banca! ")).toBe("press banca");
    expect(normalizeName("Sentadilla Búlgara")).toBe("sentadilla bulgara");
    expect(normalizeName("Y-raise")).toBe("y raise");
  });
});

describe("parseTrainingText", () => {
  it("parses a basic line with equal-weight sets", () => {
    const result = parseTrainingText("sentadilla 70 6 6 6", CATALOG);
    expect(result.errors).toEqual([]);
    expect(result.exercises).toEqual([
      {
        line: 1,
        name: "sentadilla",
        exerciseId: "squat",
        notes: "",
        sets: [
          { weight: 70, reps: 6, difficulty: null },
          { weight: 70, reps: 6, difficulty: null },
          { weight: 70, reps: 6, difficulty: null },
        ],
      },
    ]);
  });

  it("parses WxR sets and keeps the current weight for following reps", () => {
    const [ex] = parseTrainingText("banca 60x8 65x6 6", CATALOG).exercises;
    expect(ex.sets).toEqual([
      { weight: 60, reps: 8, difficulty: null },
      { weight: 65, reps: 6, difficulty: null },
      { weight: 65, reps: 6, difficulty: null },
    ]);
  });

  it("maps bw and pc to zero kg", () => {
    const [bw] = parseTrainingText("dominadas bw 5 5", CATALOG).exercises;
    const [pc] = parseTrainingText("dominadas pc 5", CATALOG).exercises;
    const [setBw] = parseTrainingText("dominadas bwx5", CATALOG).exercises;
    expect(bw.sets.map((s) => s.weight)).toEqual([0, 0]);
    expect(pc.sets).toEqual([{ weight: 0, reps: 5, difficulty: null }]);
    expect(setBw.sets).toEqual([{ weight: 0, reps: 5, difficulty: null }]);
  });

  it("accepts a decimal comma and a decimal point", () => {
    const [comma] = parseTrainingText("press 67,5 8 8", CATALOG).exercises;
    const [dot] = parseTrainingText("press 67.5x8", CATALOG).exercises;
    expect(comma.sets[0]).toEqual({ weight: 67.5, reps: 8, difficulty: null });
    expect(dot.sets).toEqual([{ weight: 67.5, reps: 8, difficulty: null }]);
  });

  it("maps @RPE to difficulty for every set on the line", () => {
    const result = parseTrainingText("dominadas bw 5 5 5 5 @8", CATALOG);
    expect(result.errors).toEqual([]);
    expect(result.exercises[0].sets).toHaveLength(4);
    for (const set of result.exercises[0].sets) {
      expect(set.difficulty).toBe(3);
    }
  });

  it("maps RPE 6 to 1 and RPE 10 to 5", () => {
    const [low] = parseTrainingText("press 50 5 @6", CATALOG).exercises;
    const [high] = parseTrainingText("press 50 5 @10", CATALOG).exercises;
    expect(low.sets[0].difficulty).toBe(1);
    expect(high.sets[0].difficulty).toBe(5);
  });

  it("reports RPE outside 6..10", () => {
    const result = parseTrainingText("press 50 5 @5\npress 50 5 @11", CATALOG);
    expect(result.errors).toEqual([
      { line: 1, message: "RPE va de 6 a 10" },
      { line: 2, message: "RPE va de 6 a 10" },
    ]);
  });

  it("stores a trailing # note as the exercise notes and ignores it for parsing", () => {
    const [ex] = parseTrainingText("pallof 10 10 10 10 # por lado", CATALOG).exercises;
    expect(ex.notes).toBe("por lado");
    expect(ex.sets).toHaveLength(3);
  });

  it("ignores blank lines and full-line comments but keeps line numbers", () => {
    const text = "\n# nórdico: desde la semana 5\n  \nsentadilla 70 6\n";
    const result = parseTrainingText(text, CATALOG);
    expect(result.errors).toEqual([]);
    expect(result.exercises.map((ex) => ex.line)).toEqual([4]);
  });

  it("reports an empty exercise name", () => {
    expect(parseTrainingText("70 6 6", CATALOG).errors).toEqual([
      { line: 1, message: "Falta el nombre del ejercicio" },
    ]);
  });

  it("reports a missing weight", () => {
    const message = "Falta el peso (0 o bw para peso corporal)";
    expect(parseTrainingText("sentadilla", CATALOG).errors).toEqual([
      { line: 1, message },
    ]);
    expect(parseTrainingText("sentadilla @8 6", CATALOG).errors).toEqual([
      { line: 1, message },
    ]);
  });

  it("reports invalid reps for plain numbers and set tokens", () => {
    const result = parseTrainingText(
      "press 50 0\npress 50 2.5\npress 50 4x0\npress 50x1.5",
      CATALOG,
    );
    expect(result.errors).toEqual([
      { line: 1, message: "Reps inválidas '0'" },
      { line: 2, message: "Reps inválidas '2.5'" },
      { line: 3, message: "Reps inválidas '4x0'" },
      { line: 4, message: "Reps inválidas '50x1.5'" },
    ]);
  });

  it("reports unknown tokens after the weight", () => {
    expect(parseTrainingText("press 50 6 foo", CATALOG).errors).toEqual([
      { line: 1, message: "No entiendo 'foo'" },
    ]);
  });

  it("reports a weight without any reps", () => {
    expect(parseTrainingText("press 50", CATALOG).errors).toEqual([
      { line: 1, message: "Faltan las reps" },
    ]);
  });

  it("omits error lines from exercises and keeps the valid ones", () => {
    const result = parseTrainingText("press 50\nsquat 70 5", CATALOG);
    expect(result.exercises.map((ex) => ex.name)).toEqual(["squat"]);
    expect(result.errors).toHaveLength(1);
  });
});

describe("resolveExerciseName", () => {
  it("resolves aliases to catalog exercises", () => {
    expect(resolveExerciseName("banca", CATALOG)?.id).toBe("bench");
    expect(resolveExerciseName("Press de banca", CATALOG)?.id).toBe("bench");
    expect(resolveExerciseName("sentadilla", CATALOG)?.id).toBe("squat");
    expect(resolveExerciseName("empuje de cadera", CATALOG)?.id).toBe("hip");
    expect(resolveExerciseName("dominadas", CATALOG)?.id).toBe("pull");
  });

  it("uses the next alias target when the first one is missing", () => {
    const onlyHipThrust = { hip2: exercise("hip2", "Hip Thrust") };
    expect(resolveExerciseName("hip thrust", onlyHipThrust)?.id).toBe("hip2");
  });

  it("matches exact normalized names", () => {
    expect(resolveExerciseName("pallof press", CATALOG)?.id).toBe("pallof");
  });

  it("matches a unique prefix in either direction", () => {
    expect(resolveExerciseName("pallof", CATALOG)?.id).toBe("pallof");
    expect(resolveExerciseName("pallof press variant", CATALOG)?.id).toBe("pallof");
  });

  it("returns null when several exercises match a prefix", () => {
    const ambiguous = {
      a: exercise("a", "Press inclinado"),
      b: exercise("b", "Press declinado"),
    };
    expect(resolveExerciseName("press", ambiguous)).toBeNull();
    const twoPrefix = {
      a: exercise("a", "Curl martillo"),
      b: exercise("b", "Curl concentrado"),
    };
    expect(resolveExerciseName("curl", twoPrefix)).toBeNull();
  });

  it("returns null for unknown names and empty queries", () => {
    expect(resolveExerciseName("nórdico", CATALOG)).toBeNull();
    expect(resolveExerciseName("!!!", CATALOG)).toBeNull();
  });

  it("ignores archived exercises", () => {
    const archived = { squat: exercise("squat", "Squat", true) };
    expect(resolveExerciseName("sentadilla", archived)).toBeNull();
    expect(resolveExerciseName("squat", archived)).toBeNull();
  });

  it("parseTrainingText returns a null exerciseId for new exercises", () => {
    const [ex] = parseTrainingText("nordico 0 5", CATALOG).exercises;
    expect(ex.exerciseId).toBeNull();
  });
});

describe("formatTrainingLine", () => {
  it("uses the short shape when all weights are equal", () => {
    expect(
      formatTrainingLine("Sentadilla", [
        { weight: 70, reps: 6 },
        { weight: 70, reps: 5 },
      ]),
    ).toBe("Sentadilla 70 6 5");
  });

  it("uses WxR tokens when weights differ", () => {
    expect(
      formatTrainingLine("Banca", [
        { weight: 60, reps: 8 },
        { weight: 67.5, reps: 6 },
      ]),
    ).toBe("Banca 60x8 67.5x6");
  });

  it("appends notes, turning newlines into semicolons", () => {
    expect(
      formatTrainingLine("Pallof", [{ weight: 10, reps: 10 }], "por lado\nlento"),
    ).toBe("Pallof 10 10 # por lado; lento");
    expect(formatTrainingLine("Pallof", [{ weight: 10, reps: 10 }], "  ")).toBe(
      "Pallof 10 10",
    );
  });

  it("formats weights without trailing zeros", () => {
    expect(formatWeight(70)).toBe("70");
    expect(formatWeight(67.5)).toBe("67.5");
  });
});

describe("formatTrainingText and round trips", () => {
  const day: FreeTrainingDay = {
    id: "d1",
    date: "2026-10-05",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    notes: "",
    exerciseLogs: [
      {
        exerciseId: "bench",
        notes: "",
        setLogs: [
          { actualWeight: 60, actualReps: 8, difficulty: 3, notes: "" },
          { actualWeight: 60, actualReps: 6, difficulty: 3, notes: "" },
        ],
      },
      {
        exerciseId: "pallof",
        notes: "por lado",
        setLogs: [
          { actualWeight: 10, actualReps: 10, difficulty: null, notes: "" },
          { actualWeight: null, actualReps: 10, difficulty: null, notes: "" },
        ],
      },
      {
        exerciseId: "squat",
        notes: "",
        setLogs: [{ actualWeight: null, actualReps: null, difficulty: null, notes: "" }],
      },
    ],
  };

  it("rebuilds text from logs, skipping incomplete sets and empty exercises", () => {
    expect(formatTrainingText(day, CATALOG)).toBe(
      "Bench Press 60 8 6 @8\nPallof Press 10 10 # por lado",
    );
  });

  it("round-trips formatted text back to equivalent exercises", () => {
    const parsed = parseTrainingText(formatTrainingText(day, CATALOG), CATALOG);
    expect(parsed.errors).toEqual([]);
    const logs = toExerciseLogs(parsed, () => "new");
    expect(logs).toEqual([
      {
        exerciseId: "bench",
        notes: "",
        setLogs: [
          { actualReps: 8, actualWeight: 60, difficulty: 3, notes: "" },
          { actualReps: 6, actualWeight: 60, difficulty: 3, notes: "" },
        ],
      },
      {
        exerciseId: "pallof",
        notes: "por lado",
        setLogs: [{ actualReps: 10, actualWeight: 10, difficulty: null, notes: "" }],
      },
    ]);
  });
});

describe("toExerciseLogs", () => {
  it("maps parsed sets to SetLogs and creates ids for new exercises", () => {
    const parsed = parseTrainingText("nordico 0 5 @7 # desde semana 5", CATALOG);
    const ids: string[] = [];
    const logs = toExerciseLogs(parsed, (name) => {
      ids.push(name);
      return "new-1";
    });
    expect(ids).toEqual(["nordico"]);
    expect(logs).toEqual([
      {
        exerciseId: "new-1",
        notes: "desde semana 5",
        setLogs: [{ actualReps: 5, actualWeight: 0, difficulty: 2, notes: "" }],
      },
    ]);
  });
});
