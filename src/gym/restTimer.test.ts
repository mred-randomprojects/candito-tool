import { describe, expect, it } from "vitest";
import { REST_STALE_MS, parseRest } from "./restTimer";

const now = 1_800_000_000_000;
const rest = { dayId: "d1", slotId: "a1", endsAt: now + 60_000 };

describe("parseRest", () => {
  it("brings back a rest that is still running", () => {
    expect(parseRest(JSON.stringify(rest), now)).toEqual(rest);
  });

  it("keeps one that just ended and drops one from long ago", () => {
    expect(parseRest(JSON.stringify({ ...rest, endsAt: now - 1000 }), now)).not.toBeNull();
    expect(parseRest(JSON.stringify({ ...rest, endsAt: now - REST_STALE_MS - 1 }), now)).toBeNull();
  });

  it("ignores anything else found under the key", () => {
    for (const raw of [null, "", "{", "null", "3", '{"dayId":"d1"}', '{"dayId":1,"slotId":"a","endsAt":2}']) {
      expect(parseRest(raw, now)).toBeNull();
    }
  });
});
