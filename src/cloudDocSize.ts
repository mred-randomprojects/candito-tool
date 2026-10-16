import { FieldValue } from "firebase/firestore";

/*
 * The whole training log lives in one Firestore document, and a document can
 * hold at most 1 MiB. Past that every save is rejected, so the devices stop
 * syncing for good; this module sees it coming. Sizes follow Firestore's
 * documented formula (https://firebase.google.com/docs/firestore/storage-size).
 */

export const FIRESTORE_DOC_LIMIT_BYTES = 1_048_576;

/** From here on the app warns that sync will stop at the limit. */
export const CLOUD_DOC_WARNING_RATIO = 0.75;

function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

function stringBytes(text: string): number {
  return utf8Length(text) + 1;
}

function valueBytes(value: unknown): number {
  if (value === null || value === undefined) return 1;
  if (typeof value === "boolean") return 1;
  if (typeof value === "number") return 8;
  if (typeof value === "string") return stringBytes(value);
  // serverTimestamp() is stored as a timestamp.
  if (value instanceof FieldValue) return 8;
  if (Array.isArray(value)) {
    return value.reduce((total: number, item: unknown) => total + valueBytes(item), 0);
  }
  if (typeof value === "object") return mapBytes(value as Record<string, unknown>);
  return 0;
}

function mapBytes(map: Record<string, unknown>): number {
  let bytes = 0;
  for (const [key, field] of Object.entries(map)) {
    if (field === undefined) continue;
    bytes += stringBytes(key) + valueBytes(field);
  }
  return bytes;
}

/** Stored size of a document at `path` (e.g. ["users", uid, "data", "appData"]). */
export function firestoreDocumentBytes(
  fields: Record<string, unknown>,
  path: string[],
): number {
  const nameBytes = path.reduce((total, segment) => total + stringBytes(segment), 16);
  return nameBytes + mapBytes(fields) + 32;
}

/** Thrown before a save that Firestore would reject for size. */
export class CloudDocumentTooLargeError extends Error {
  constructor(readonly bytes: number) {
    super(`The cloud document would be ${bytes} bytes, over Firestore's ${FIRESTORE_DOC_LIMIT_BYTES}.`);
    this.name = "CloudDocumentTooLargeError";
  }
}

/** Firestore's own rejection of a document over the limit. */
export function isDocumentTooLargeError(error: unknown): boolean {
  if (error instanceof CloudDocumentTooLargeError) return true;
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === "invalid-argument" &&
    typeof message === "string" &&
    /exceeds the maximum allowed size|too large/i.test(message)
  );
}

/** What the lifter sees when a save is refused for size. */
export function documentTooLargeMessage(error: unknown): string {
  const size =
    error instanceof CloudDocumentTooLargeError ? ` (${formatKilobytes(error.bytes)})` : "";
  return (
    `Cloud sync has stopped: your training log${size} no longer fits in one ` +
    "cloud document (1 MB). Everything is still " +
    "saved on this device. Download a backup from Account, then delete old cycles " +
    "you no longer need to make room."
  );
}

export function formatKilobytes(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

export function cloudDocShare(bytes: number): number {
  return bytes / FIRESTORE_DOC_LIMIT_BYTES;
}

/** "The cloud copy is 79% full: …", or null while there is room. */
export function cloudDocWarning(bytes: number | null): string | null {
  if (bytes == null || cloudDocShare(bytes) < CLOUD_DOC_WARNING_RATIO) return null;
  return (
    `The cloud copy of your training log is ${Math.round(cloudDocShare(bytes) * 100)}% full ` +
    "(it holds 1 MB). Sync stops when it is full: deleting old cycles you no " +
    "longer need makes room, after downloading a backup from Account."
  );
}
