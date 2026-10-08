import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { TextDayEditor } from "./TextDayEditor";
import type { ExerciseDefinition, FreeTrainingDay } from "../types";

const exercises: Record<string, ExerciseDefinition> = {
  squat: { id: "squat", name: "Squat", category: "lower", createdAt: "2026-01-01T00:00:00.000Z" },
};

function day(overrides: Partial<FreeTrainingDay>): FreeTrainingDay {
  return {
    id: "day-1",
    date: "2026-10-12",
    exerciseLogs: [],
    notes: "",
    createdAt: "2026-10-12T19:30:00.000Z",
    updatedAt: "2026-10-12T19:30:00.000Z",
    ...overrides,
  };
}

describe("TextDayEditor", () => {
  it("renders template buttons, the text and a parsed preview with last-time hints", () => {
    const previous = day({
      id: "day-0",
      date: "2026-10-05",
      exerciseLogs: [
        {
          exerciseId: "squat",
          notes: "",
          setLogs: [{ actualReps: 6, actualWeight: 67.5, difficulty: null, notes: "" }],
        },
      ],
    });
    const rendered = renderToString(
      <TextDayEditor
        day={day({ text: "sentadilla 70 6 6 6\nbanca 60 x 8" })}
        freeTrainingDays={[previous]}
        exercises={exercises}
        preferredUnit="kg"
        onApply={() => undefined}
      />,
    );
    const html = rendered.replace(/<!-- -->/g, "");
    expect(html).toContain("Lun");
    expect(html).toContain("Vie");
    expect(html).toContain("sentadilla 70 6 6 6");
    expect(html).toContain("Squat");
    expect(html).toContain("3 series");
    expect(html).toContain("última vez");
    expect(html).toContain("67.5 kg × 6");
    expect(html).toContain("línea 2");
  });
});
