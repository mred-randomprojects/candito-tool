import { describe, expect, it } from "vitest";
import { isMidWorkoutHash } from "./midWorkout";

describe("isMidWorkoutHash", () => {
  it("defers updates in an open workout or active session", () => {
    expect(isMidWorkoutHash("#/workout/0/1")).toBe(true);
    expect(isMidWorkoutHash("#/active/2/0")).toBe(true);
  });

  it("defers updates while a free-training day is open", () => {
    expect(isMidWorkoutHash("#/free-training/ft-123")).toBe(true);
    expect(isMidWorkoutHash("#/gym/abc")).toBe(true);
    expect(isMidWorkoutHash("#/gym")).toBe(false);
  });

  it("applies updates everywhere else", () => {
    expect(isMidWorkoutHash("")).toBe(false);
    expect(isMidWorkoutHash("#/")).toBe(false);
    expect(isMidWorkoutHash("#/overview")).toBe(false);
    expect(isMidWorkoutHash("#/free-training")).toBe(false);
    expect(isMidWorkoutHash("#/history")).toBe(false);
    expect(isMidWorkoutHash("#/account")).toBe(false);
    expect(isMidWorkoutHash("#/exercises")).toBe(false);
  });
});
