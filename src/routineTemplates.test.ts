import { describe, it, expect } from "vitest";
import {
  ROUTINE_TEMPLATES,
  lastPerformance,
  templateForDate,
  templateText,
} from "./routineTemplates";
import { parseTrainingText } from "./trainingText";
import type { ExerciseDefinition, FreeTrainingDay } from "./types";

const CREATED_AT = "2026-01-01T00:00:00.000Z";

function exercise(id: string, name: string): ExerciseDefinition {
  return { id, name, category: "accessory", createdAt: CREATED_AT };
}

const CATALOG: Record<string, ExerciseDefinition> = {
  squat: exercise("squat", "Squat"),
  bench: exercise("bench", "Bench Press"),
  hip: exercise("hip", "Hip Thrust"),
};

function day(
  id: string,
  date: string,
  updatedAt: string,
  logs: { exerciseId: string; sets: [number | null, number | null][] }[],
): FreeTrainingDay {
  return {
    id,
    date,
    createdAt: CREATED_AT,
    updatedAt,
    notes: "",
    exerciseLogs: logs.map((log) => ({
      exerciseId: log.exerciseId,
      notes: "",
      setLogs: log.sets.map(([actualWeight, actualReps]) => ({
        actualWeight,
        actualReps,
        difficulty: null,
        notes: "",
      })),
    })),
  };
}

describe("templateForDate", () => {
  it("maps Monday, Wednesday and Friday to their templates", () => {
    // 2026-10-05 is a Monday
    expect(templateForDate(new Date(2026, 9, 5))?.id).toBe("monday");
    expect(templateForDate(new Date(2026, 9, 7))?.id).toBe("wednesday");
    expect(templateForDate(new Date(2026, 9, 9))?.id).toBe("friday");
  });

  it("returns null on other weekdays", () => {
    expect(templateForDate(new Date(2026, 9, 6))).toBeNull();
    expect(templateForDate(new Date(2026, 9, 10))).toBeNull();
  });
});

describe("lastPerformance", () => {
  const days = [
    day("old", "2026-09-01", "2026-09-01T10:00:00.000Z", [
      { exerciseId: "squat", sets: [[60, 5]] },
    ]),
    day("latest", "2026-10-05", "2026-10-05T10:00:00.000Z", [
      { exerciseId: "squat", sets: [[80, 5], [82.5, 3]] },
    ]),
    day("incomplete", "2026-10-06", "2026-10-06T10:00:00.000Z", [
      { exerciseId: "squat", sets: [[90, null], [null, 5]] },
    ]),
  ];

  it("picks the most recent day with complete sets", () => {
    expect(lastPerformance("squat", days)).toEqual({
      date: "2026-10-05",
      sets: [
        { weight: 80, reps: 5 },
        { weight: 82.5, reps: 3 },
      ],
    });
  });

  it("returns only the complete sets of that day", () => {
    const mixed = [
      day("d", "2026-10-05", "2026-10-05T10:00:00.000Z", [
        { exerciseId: "squat", sets: [[80, 5], [null, 5], [85, null]] },
      ]),
    ];
    expect(lastPerformance("squat", mixed)?.sets).toEqual([{ weight: 80, reps: 5 }]);
  });

  it("skips the excluded day", () => {
    expect(lastPerformance("squat", days, "latest")?.date).toBe("2026-09-01");
    expect(lastPerformance("squat", days, "incomplete")?.date).toBe("2026-10-05");
  });

  it("breaks date ties with updatedAt", () => {
    const tied = [
      day("early", "2026-10-05", "2026-10-05T08:00:00.000Z", [
        { exerciseId: "squat", sets: [[70, 5]] },
      ]),
      day("late", "2026-10-05", "2026-10-05T20:00:00.000Z", [
        { exerciseId: "squat", sets: [[75, 5]] },
      ]),
    ];
    expect(lastPerformance("squat", tied)?.sets).toEqual([{ weight: 75, reps: 5 }]);
  });

  it("ignores other exercises and returns null when there is no history", () => {
    expect(lastPerformance("bench", days)).toBeNull();
    expect(lastPerformance("squat", [])).toBeNull();
  });
});

describe("templateText", () => {
  const monday = ROUTINE_TEMPLATES.find((t) => t.id === "monday");
  if (!monday) throw new Error("monday template missing");

  it("uses the start weight when there is no history", () => {
    const text = templateText(monday, [], CATALOG);
    expect(text.split("\n")[0]).toBe("Sentadilla 70 6 6 6");
  });

  it("uses the max weight of the last performance when available", () => {
    const days = [
      day("d", "2026-10-05", "2026-10-05T10:00:00.000Z", [
        { exerciseId: "squat", sets: [[72.5, 6], [75, 4]] },
      ]),
    ];
    const lines = templateText(monday, days, CATALOG).split("\n");
    expect(lines[0]).toBe("Sentadilla 75 6 6 6");
    expect(lines[1]).toBe("Hip thrust 100 8 8 8");
  });

  it("keeps notes from the template", () => {
    const lines = templateText(monday, [], CATALOG).split("\n");
    expect(lines[2]).toBe("Pallof press 10 10 10 10 # por lado");
  });

  it("produces text that parses without errors for every template", () => {
    for (const template of ROUTINE_TEMPLATES) {
      const parsed = parseTrainingText(templateText(template, [], CATALOG), CATALOG);
      expect(parsed.errors).toEqual([]);
      expect(parsed.exercises).toHaveLength(template.exercises.length);
    }
  });
});
