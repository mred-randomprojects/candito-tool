import { describe, expect, it } from "vitest";
import { canditoRawData } from "./rawData";
import { MemoryStorage } from "./testing/memoryStorage";

describe("canditoRawData", () => {
  it("copies every candito-* value as its raw string and nothing else", () => {
    const storage = new MemoryStorage();
    storage.setItem("candito-history", '[{"id":"c1"}]');
    storage.setItem("candito-corrupt-recovery:candito-cycle", "{not json");
    storage.setItem("fulbito-data", "{}");
    storage.setItem("nutriapp-data", "{}");

    expect(canditoRawData(storage)).toEqual({
      "candito-history": '[{"id":"c1"}]',
      "candito-corrupt-recovery:candito-cycle": "{not json",
    });
  });
});
