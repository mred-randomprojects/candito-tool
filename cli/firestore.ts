/**
 * The cloud document over the Firestore REST API, for Claude's connector.
 * Auth is this Mac's gcloud login (`gcloud auth print-access-token`), which
 * owns the Firebase project; nothing secret lives here. The document's path
 * comes from CANDITO_DOC (scripts/mcp.sh reads it from .env.connector, which
 * git ignores).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { isPlainObject } from "../src/appDataShape";

const PROJECT = process.env.CANDITO_PROJECT ?? "candito-tool";

/** A Firestore REST value ({"stringValue": …}), kept as it came unless it is the one that changes. */
export type FsValue = Record<string, unknown>;
export interface FsDocument {
  fields: Record<string, FsValue>;
  updateTime: string;
}

/** Firestore refused the write because the document changed since it was read. */
export class StaleDocumentError extends Error {}

// ------------------------------------------------------------- values

export function decode(value: unknown): unknown {
  if (!isPlainObject(value)) throw new Error("Not a Firestore value.");
  if (isPlainObject(value.mapValue)) {
    const fields = isPlainObject(value.mapValue.fields) ? value.mapValue.fields : {};
    return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, decode(field)]));
  }
  if (isPlainObject(value.arrayValue)) {
    return Array.isArray(value.arrayValue.values) ? value.arrayValue.values.map(decode) : [];
  }
  if ("integerValue" in value || "doubleValue" in value) return Number(value.integerValue ?? value.doubleValue);
  if ("nullValue" in value) return null;
  return Object.values(value)[0];
}

/** Plain data to a Firestore value the way the app's SDK stores it; undefined fields are left out. */
export function encode(value: unknown): FsValue {
  if (value === null) return { nullValue: null };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (isPlainObject(value)) {
    const fields = Object.entries(value).filter(([, field]) => field !== undefined);
    return { mapValue: { fields: Object.fromEntries(fields.map(([key, field]) => [key, encode(field)])) } };
  }
  throw new Error(`Cannot store a ${typeof value} in Firestore.`);
}

export function listItems(value: FsValue | undefined): FsValue[] {
  if (value == null) return [];
  if (!isPlainObject(value.arrayValue)) throw new Error("The cloud document does not have the expected shape.");
  return Array.isArray(value.arrayValue.values) ? value.arrayValue.values.filter(isPlainObject) : [];
}

// ------------------------------------------------------------ requests

function documentUrl(): string {
  const path = process.env.CANDITO_DOC;
  if (path == null || !/^users\/[\w-]+\/data\/appData$/.test(path)) {
    throw new Error("CANDITO_DOC is missing (users/<uid>/data/appData): put it in .env.connector.");
  }
  return `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/${path}`;
}

/** gcloud takes about a third of a second, so a token is kept for a few minutes (they last an hour). */
const TOKEN_MS = 5 * 60_000;
let cachedToken: { value: string; at: number } | null = null;

function token(): string {
  if (cachedToken == null || Date.now() - cachedToken.at > TOKEN_MS) {
    const value = execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();
    cachedToken = { value, at: Date.now() };
  }
  return cachedToken.value;
}

async function call(query: string, init: { method?: string; body?: Uint8Array } = {}): Promise<FsDocument> {
  const send = () =>
    fetch(`${documentUrl()}?${query}&$prettyPrint=false`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token()}`,
        "Content-Type": "application/json",
        ...(init.body != null ? { "Content-Encoding": "gzip" } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
  let response = await send();
  if (response.status === 401) {
    cachedToken = null;
    response = await send();
  }
  const text = await response.text();
  if (response.status === 400 && text.includes("FAILED_PRECONDITION")) {
    throw new StaleDocumentError("The app saved in between; nothing was written.");
  }
  if (!response.ok) throw new Error(`Firestore ${response.status}: ${text.slice(0, 300)}`);
  const parsed: unknown = JSON.parse(text);
  if (!isPlainObject(parsed) || typeof parsed.updateTime !== "string") throw new Error("Unexpected answer from Firestore.");
  const fields = isPlainObject(parsed.fields) ? parsed.fields : {};
  return {
    updateTime: parsed.updateTime,
    fields: Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, FsValue] => isPlainObject(entry[1]))),
  };
}

export function readDocument(): Promise<FsDocument> {
  return call("");
}

/**
 * Writes the given top-level fields, plus single entries of the `exercises`
 * map, in one write that lands whole or not at all, and only if the document
 * is still the one read. Every other field stays out of the request. Returns
 * the written fields as Firestore stored them.
 */
export function writeFields(
  read: FsDocument,
  fields: Record<string, FsValue>,
  exercises: Record<string, FsValue>,
): Promise<FsDocument> {
  const paths = [...Object.keys(fields), ...Object.keys(exercises).map((id) => `exercises.\`${id}\``)];
  const query = [
    ...paths.map((path) => `updateMask.fieldPaths=${encodeURIComponent(path)}`),
    ...paths.map((path) => `mask.fieldPaths=${encodeURIComponent(path)}`),
    `currentDocument.updateTime=${encodeURIComponent(read.updateTime)}`,
  ].join("&");
  const added = Object.keys(exercises).length > 0 ? { exercises: { mapValue: { fields: exercises } } } : {};
  const body = new Uint8Array(gzipSync(JSON.stringify({ fields: { ...fields, ...added } })));
  return call(query, { method: "PATCH", body });
}

/** Saves the whole document as read to ~/.candito/backups/ and returns the file. */
export function backup(document: FsDocument): string {
  const dir = join(homedir(), ".candito", "backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json.gz`);
  writeFileSync(file, gzipSync(JSON.stringify(document)), { mode: 0o600 });
  return file;
}
