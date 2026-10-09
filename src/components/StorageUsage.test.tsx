import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { StorageUsage } from "./StorageUsage";
import { installMemoryStorage } from "../testing/memoryStorage";

afterEach(() => {
  vi.unstubAllGlobals();
});

function render(): string {
  return renderToString(<StorageUsage />).replace(/<!-- -->/g, "");
}

describe("StorageUsage", () => {
  it("shows Candito's share next to the other apps' share", () => {
    const storage = installMemoryStorage();
    storage.setItem("candito-history", "x".repeat(500));
    storage.setItem("fulbito-data", "y".repeat(2000));

    const html = render();

    expect(html).toContain("Candito: 1.0 KB");
    expect(html).toContain("Other apps on this site: 3.9 KB");
    expect(html).not.toContain("almost out of space");
  });

  it("warns past 80% without blaming Candito when another app is the big one", () => {
    const storage = installMemoryStorage();
    storage.setItem("candito-history", "x".repeat(1000));
    storage.setItem("fulbito-photos", "p".repeat(2_200_000));

    const html = render();

    expect(html).toContain("almost out of space for this site");
    expect(html).not.toContain("Deleting old cycles");
    expect(html.toLowerCase()).not.toContain("export");
  });
});
