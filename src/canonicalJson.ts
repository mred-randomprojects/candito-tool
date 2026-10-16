/**
 * JSON of `value` with every object's keys in sorted order, so two values with
 * the same content give the same string whatever order their keys were built
 * or received in. `JSON.stringify` keeps insertion order, and Firestore hands
 * map keys back in no fixed order, so it calls identical data different.
 *
 * Same rules as `JSON.stringify` otherwise: object fields that are
 * `undefined` (or functions) are left out, and inside arrays they become
 * `null`.
 */
export function canonicalJson(value: unknown): string {
  const out: string[] = [];
  write(value, out);
  return out.join("");
}

/** Whether `a` and `b` hold the same data, ignoring key order. */
export function sameContent(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function isSkipped(value: unknown): boolean {
  return (
    value === undefined || typeof value === "function" || typeof value === "symbol"
  );
}

function write(value: unknown, out: string[]): void {
  if (value === null || typeof value !== "object") {
    out.push(isSkipped(value) ? "null" : JSON.stringify(value));
    return;
  }
  if (Array.isArray(value)) {
    out.push("[");
    value.forEach((item: unknown, index) => {
      if (index > 0) out.push(",");
      if (isSkipped(item)) out.push("null");
      else write(item, out);
    });
    out.push("]");
    return;
  }
  const withToJson = value as { toJSON?: () => unknown };
  if (typeof withToJson.toJSON === "function") {
    write(withToJson.toJSON(), out);
    return;
  }
  const record = value as Record<string, unknown>;
  out.push("{");
  let first = true;
  for (const key of Object.keys(record).sort()) {
    const field = record[key];
    if (isSkipped(field)) continue;
    if (!first) out.push(",");
    first = false;
    out.push(JSON.stringify(key), ":");
    write(field, out);
  }
  out.push("}");
}
