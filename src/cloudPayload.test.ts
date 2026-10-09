import { describe, expect, it } from "vitest";
import { FieldValue, serverTimestamp } from "firebase/firestore";
import { payloadFromAppData } from "./cloudPayload";
import { ensureExerciseData } from "./exerciseCatalog";

describe("payloadFromAppData", () => {
  const data = ensureExerciseData({
    profile: { bodyWeight: 80, sex: undefined },
    freeTrainingDays: [
      {
        id: "d1",
        date: "2026-10-06",
        exerciseLogs: [],
        text: undefined,
        notes: "",
        createdAt: "2026-10-06T20:00:00.000Z",
        updatedAt: "2026-10-06T20:00:00.000Z",
      },
    ],
  });

  it("keeps updatedAt as the serverTimestamp() sentinel, not a plain map", () => {
    const payload = payloadFromAppData(data);

    expect(payload.updatedAt).toBeInstanceOf(FieldValue);
    expect(payload.updatedAt.isEqual(serverTimestamp())).toBe(true);
  });

  it("still drops undefined fields everywhere else", () => {
    const payload = payloadFromAppData(data);

    expect(payload.profile).toEqual({ bodyWeight: 80 });
    expect(Object.keys(payload.profile as object)).not.toContain("sex");
    expect(Object.keys((payload.freeTrainingDays as object[])[0] ?? {})).not.toContain("text");
  });
});
