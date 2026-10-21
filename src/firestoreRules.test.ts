import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { payloadFromAppData } from "./cloudPayload";
import { ensureExerciseData } from "./exerciseCatalog";

/*
 * firestore.rules accepts only the top-level fields it lists. A field the app
 * starts writing without a matching rules change gets every save denied once
 * those rules are published, so the two lists must match. (The rules
 * themselves are tested against the Rules API by `npm run test:rules`.)
 */
function rulesFieldList(): string[] {
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  const match = /d\.keys\(\)\.hasOnly\(\[([^\]]*)\]\)/.exec(rules);
  if (match == null) throw new Error("firestore.rules: no hasOnly([...]) field list in isAppData");
  return [...match[1].matchAll(/"([^"]+)"/g)].map((field) => field[1]).sort();
}

describe("firestore.rules", () => {
  it("allows exactly the top-level fields the app writes", () => {
    const payload = payloadFromAppData(
      ensureExerciseData({
        currentCycle: null,
        history: [],
        profile: { bodyWeight: 80 },
        exerciseMaxes: [],
        freeTrainingDays: [],
        deletedCycles: [],
        deletedFreeTrainingDays: [],
        deletedDateOverrides: [],
      }),
    );

    expect(Object.keys(payload).sort()).toEqual(rulesFieldList());
  });
});
