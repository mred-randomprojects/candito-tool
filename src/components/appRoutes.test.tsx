import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ActiveWorkoutRoute } from "./appRoutes";
import { generateProgram } from "../programEngine";
import { snapshotFromInputs } from "../trainingMaxSnapshot";
import type { CycleData, ProgramInputs, WorkoutLog } from "../types";

const inputs: ProgramInputs = {
  startDate: "2026-06-01",
  weightUnit: "kg",
  bench1RM: 100,
  squat1RM: 140,
  deadlift1RM: 180,
  horizontalPull: "Barbell Row",
  shoulderExercise: "Military Press",
  verticalPull: "Weighted Pull-up",
};
const program = generateProgram(inputs);

function loggedDay(completed: boolean): WorkoutLog {
  return {
    completed,
    startedAt: "2026-06-01T10:00:00.000Z",
    completedAt: completed ? "2026-06-01T11:00:00.000Z" : null,
    exerciseLogs: program.weeks[0].workoutDays[0].exercises.map((exercise) => ({
      setLogs: exercise.sets.map((set) => ({
        actualReps: 5,
        actualWeight: set.weight,
        difficulty: 3,
        prescribedWeight: set.weight,
        notes: "",
      })),
    })),
    notes: "done",
    calculatedFrom: snapshotFromInputs(inputs),
    updatedAt: "2026-06-01T11:00:00.000Z",
  };
}

function renderActiveRoute(log: WorkoutLog) {
  const cycle: CycleData = {
    id: "c1",
    name: "Cycle 1",
    inputs,
    createdAt: "2026-06-01T00:00:00.000Z",
    workoutLogs: { "w0-d0": log },
  };
  const saves: WorkoutLog[] = [];
  const html = renderToString(
    <MemoryRouter initialEntries={["/active/0/0"]}>
      <Routes>
        <Route
          path="/active/:weekIndex/:dayIndex"
          element={
            <ActiveWorkoutRoute
              program={program}
              activeCycle={cycle}
              updateLog={(_cycleId, _weekIndex, _dayIndex, saved) => saves.push(saved)}
              navigate={() => undefined}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  return { html, saves };
}

describe("ActiveWorkoutRoute", () => {
  it("does not reopen a finished workout (Back after Finish lands here)", () => {
    const { html, saves } = renderActiveRoute(loggedDay(true));

    expect(html).not.toContain("Save &amp; Exit");
    expect(saves).toEqual([]);
  });

  it("still resumes a workout in progress", () => {
    const { html, saves } = renderActiveRoute(loggedDay(false));

    expect(html).toContain("Save &amp; Exit");
    expect(saves).toEqual([]);
  });
});
