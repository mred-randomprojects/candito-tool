import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  StorageQuotaError,
  isCanditoKey,
  isQuotaError,
  saveAppData,
  storageSpaceMessage,
  storageUsage,
} from "./storage";
import { ensureExerciseData } from "./exerciseCatalog";
import { installMemoryStorage, type MemoryStorage } from "./testing/memoryStorage";

let storage: MemoryStorage;

beforeEach(() => {
  storage = installMemoryStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("storageUsage", () => {
  it("splits this app's bytes from the other apps' on the shared origin", () => {
    storage.setItem("candito-history", "x".repeat(100));
    storage.setItem("candito-cycle", "y".repeat(10));
    storage.setItem("fulbito-data", "z".repeat(1000));
    storage.setItem("settings", "{}");

    expect(storageUsage(isCanditoKey)).toEqual({
      mine: ("candito-history".length + 100 + "candito-cycle".length + 10) * 2,
      others: ("fulbito-data".length + 1000 + "settings".length + 2) * 2,
    });
  });

  it("reports nothing when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      get length(): number {
        throw new DOMException("blocked", "SecurityError");
      },
    });

    expect(storageUsage(isCanditoKey)).toEqual({ mine: 0, others: 0 });
  });
});

describe("storageSpaceMessage", () => {
  it("names both shares and suggests deleting cycles when Candito holds most of it", () => {
    const message = storageSpaceMessage("full", { mine: 3 * 1024 * 1024, others: 1024 });

    expect(message).toBe(
      "This browser is out of space for this site. All apps on mred-randomprojects.github.io share about 5 MB: this one uses 3.00 MB, the others 1.0 KB. Deleting old cycles you no longer need, from History, frees space.",
    );
  });

  it("does not point at Candito's cycles when other apps hold most of it", () => {
    const message = storageSpaceMessage("almost-full", {
      mine: 200 * 1024,
      others: 4 * 1024 * 1024,
    });

    expect(message).toBe(
      "This browser is almost out of space for this site. All apps on mred-randomprojects.github.io share about 5 MB: this one uses 200.0 KB, the others 4.00 MB.",
    );
  });

  it("never mentions exporting (the app has no export)", () => {
    for (const usage of [
      { mine: 1, others: 0 },
      { mine: 0, others: 1 },
    ]) {
      expect(storageSpaceMessage("full", usage).toLowerCase()).not.toContain("export");
      expect(storageSpaceMessage("almost-full", usage).toLowerCase()).not.toContain("export");
    }
  });
});

describe("quota errors", () => {
  it("recognises the browsers' quota exceptions", () => {
    expect(isQuotaError(new DOMException("full", "QuotaExceededError"))).toBe(true);
    expect(isQuotaError(new DOMException("full", "NS_ERROR_DOM_QUOTA_REACHED"))).toBe(true);
    expect(isQuotaError(new DOMException("nope", "SecurityError"))).toBe(false);
    expect(isQuotaError(new Error("QuotaExceededError"))).toBe(false);
  });

  it("turns a full localStorage into a StorageQuotaError with the shared-origin message", () => {
    storage.setItem("fulbito-photos", "p".repeat(5000));
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    let thrown: unknown = null;
    try {
      saveAppData(ensureExerciseData({}));
    } catch (e: unknown) {
      thrown = e;
    }

    expect(thrown).toBeInstanceOf(StorageQuotaError);
    expect((thrown as StorageQuotaError).message).toContain("the others 9.8 KB");
    expect((thrown as StorageQuotaError).message).not.toContain("Deleting old cycles");
  });
});
