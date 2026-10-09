/** The localStorage reads `canditoRawData` needs; `localStorage` itself in the app. */
export type ReadableStorage = Pick<Storage, "length" | "key" | "getItem">;

/**
 * Every `candito-*` localStorage value, keyed by its key and kept as the raw
 * string, so a copy can be put back exactly as it was (`setItem(key, value)`),
 * even when a value is not valid JSON. This is the crash screen's
 * "Copy raw data".
 */
export function canditoRawData(
  storage: ReadableStorage = localStorage,
): Record<string, string> {
  const data: Record<string, string> = {};
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key === null || !key.startsWith("candito-")) continue;
      const value = storage.getItem(key);
      if (value !== null) data[key] = value;
    }
  } catch {
    // Storage blocked: return whatever was read.
  }
  return data;
}
