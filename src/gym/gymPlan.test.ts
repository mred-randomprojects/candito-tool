import { describe, expect, it } from "vitest";
import { normalizeName } from "../trainingText";
import { GYM_PLANS } from "./gymPlan";

describe("gym plan", () => {
  const slots = [...GYM_PLANS.A.slots, ...GYM_PLANS.B.slots];

  it("gives every exercise a short list of similar ones, none repeating the plan's own", () => {
    for (const slot of slots) {
      expect(slot.similar.length, slot.id).toBeGreaterThanOrEqual(2);
      expect(slot.similar.length, slot.id).toBeLessThanOrEqual(6);
      const own = [slot.primary.name, slot.alternative?.name].filter((name) => name != null).map(normalizeName);
      const similar = slot.similar.map(normalizeName);
      expect(new Set(similar).size, slot.id).toBe(similar.length);
      for (const name of similar) expect(own, slot.id).not.toContain(name);
    }
  });
});
