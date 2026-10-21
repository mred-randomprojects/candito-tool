#!/usr/bin/env node

/**
 * Tests firestore.rules against every path the client uses (ALLOW) and every
 * attack we know of (DENY), through the Firebase Rules API `:test` endpoint.
 * It only evaluates the rules sent with the request: nothing is published and
 * no data is read or written.
 *
 * Usage:
 *   npm run test:rules
 *   node scripts/rules-test.mjs [--rules path/to/firestore.rules] [--payload-out out.json]
 *
 * Needs `gcloud` signed in with access to the project (RULES_PROJECT, default
 * candito-tool). Exits 1 if any case does not get the expected result.
 */

import { execFileSync } from "child_process";
import { readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.RULES_PROJECT ?? "candito-tool";

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const RULES_PATH = resolve(argValue("--rules") ?? resolve(__dirname, "../firestore.rules"));
const PAYLOAD_OUT = argValue("--payload-out");

const MAX = "maxUid";
const EVIL = "evilUid";
const MAX_EMAIL = "maxiredigonda@gmail.com";
const DB = "/databases/(default)/documents";

function token(uid, email, { verified = true, provider = "google.com", omitVerified = false } = {}) {
  const claims = { firebase: { sign_in_provider: provider } };
  if (email != null) {
    claims.email = email;
    if (!omitVerified) claims.email_verified = verified;
  }
  return { uid, token: claims };
}

const AS_MAX = token(MAX, MAX_EMAIL);
const AS_STRANGER = token(EVIL, "stranger@gmail.com");
const AS_ANONYMOUS = { uid: "anonUid", token: { firebase: { sign_in_provider: "anonymous" } } };

const appDataPath = (uid) => `${DB}/users/${uid}/data/appData`;

// What payloadFromAppData() writes (src/cloudPayload.ts), in the app's own
// shapes (src/types.ts). updatedAt is a serverTimestamp() the Rules API
// cannot express; the rules leave its type free, so a stand-in is used.
const inputs = {
  programType: "linear",
  linearVariant: "control",
  linearWeekCount: 8,
  linearIncrements: { squat: { 2: 5 } },
  startDate: "2026-09-01",
  weightUnit: "kg",
  bench1RM: 100,
  squat1RM: 140,
  deadlift1RM: 180,
  mainLiftNames: { bench: "Bench Press" },
  mainLiftExerciseIds: { bench: "bench-press", squat: "squat", deadlift: "deadlift" },
  horizontalPull: "Barbell Row",
  shoulderExercise: "Military Press",
  verticalPull: "Weighted Pull-up",
};

function setLog(reps) {
  return { actualReps: reps, difficulty: 3, actualWeight: 100, prescribedWeight: 100, notes: "" };
}

function workoutLog(day, { completed = true, stamped = true } = {}) {
  return {
    completed,
    startedAt: `${day}T10:00:00.000Z`,
    completedAt: completed ? `${day}T11:00:00.000Z` : null,
    exerciseLogs: [
      { setLogs: [setLog(5), setLog(5), setLog(4)], warmUpSetLogs: [setLog(8)] },
      { setLogs: [setLog(8), setLog(8)] },
    ],
    notes: "felt good",
    calculatedFrom: { weightUnit: "kg", bench1RM: 100, squat1RM: 140, deadlift1RM: 180 },
    prescriptionSignature: "v1:0123abcd",
    ...(stamped ? { updatedAt: `${day}T11:00:00.000Z` } : {}),
  };
}

function cycle(id, createdAt, logs) {
  const workoutLogs = {};
  for (let i = 0; i < logs; i++) {
    workoutLogs[`w${Math.floor(i / 4)}-d${i % 4}`] = workoutLog("2026-09-02", { stamped: i % 7 !== 0 });
  }
  return {
    id,
    name: `Cycle ${id}`,
    inputs,
    workoutLogs,
    dateOverrides: { "w0-d1": { date: "2026-09-03", reason: "travel", updatedAt: "2026-09-02T00:00:00.000Z" } },
    createdAt,
    updatedAt: createdAt,
    currentSince: createdAt,
  };
}

function appData({ cycles = 2, logs = 6, days = 2, maxes = 6 } = {}) {
  const all = Array.from({ length: cycles }, (_, i) =>
    cycle(`c${i}`, new Date(Date.UTC(2026, 3 + i, 1)).toISOString(), logs),
  );
  return {
    currentCycle: all[all.length - 1] ?? null,
    history: all.slice(0, -1),
    profile: { bodyWeight: 80, sex: "male" },
    exercises: {
      squat: { id: "squat", name: "Squat", category: "lower", createdAt: "2026-04-25T00:00:00.000Z" },
      "bench-press": { id: "bench-press", name: "Bench Press", category: "upper", createdAt: "2026-04-25T00:00:00.000Z", archived: false },
    },
    exerciseMaxes: Array.from({ length: maxes }, (_, i) => ({
      id: `m${i}`,
      exerciseId: "squat",
      value: 140 + i,
      unit: "kg",
      date: "2026-08-01",
      source: i % 2 === 0 ? "manual" : "cycle",
      createdAt: "2026-08-01T10:00:00.000Z",
      notes: "Program setting",
    })),
    freeTrainingDays: Array.from({ length: days }, (_, i) => ({
      id: `d${i}`,
      date: "2026-10-06",
      exerciseLogs: [{ exerciseId: "squat", setLogs: [setLog(6)], notes: "" }],
      text: "sentadilla 70 6 6 6",
      notes: "",
      createdAt: "2026-10-06T20:00:00.000Z",
      updatedAt: "2026-10-06T20:00:00.000Z",
    })),
    deletedCycles: [{ cycleId: "c-old", deletedAt: "2026-06-01T00:00:00.000Z" }],
    deletedFreeTrainingDays: [{ dayId: "d-old", deletedAt: "2026-10-01T00:00:00.000Z" }],
    deletedDateOverrides: [{ cycleId: "c0", overrideKey: "w1-d0", deletedAt: "2026-09-10T00:00:00.000Z" }],
    updatedAt: "serverTimestamp()",
  };
}

const REAL = appData();
// Bigger than the real document today (about 167 KB in October 2026).
const PRODUCTION_SIZE = appData({ cycles: 8, logs: 32, days: 40, maxes: 120 });
// A fresh device: no cycle yet, the default catalog only.
const FRESH = {
  currentCycle: null,
  history: [],
  profile: {},
  exercises: {},
  exerciseMaxes: [],
  freeTrainingDays: [],
  deletedCycles: [],
  deletedFreeTrainingDays: [],
  deletedDateOverrides: [],
  updatedAt: "serverTimestamp()",
};
// The first builds with sync (April 2026) wrote only these fields, with the
// serverTimestamp() sentinel flattened into a map.
const APRIL_BUILD = {
  currentCycle: REAL.currentCycle,
  history: REAL.history,
  profile: REAL.profile,
  updatedAt: { _methodName: "serverTimestamp" },
};
// What a stolen owner session (or a merge bug) could write: every cycle
// tombstoned. Rules cannot tell it from a real delete (see the in-app backup,
// undo and safety copy for the recovery path).
const EVERYTHING_TOMBSTONED = {
  ...FRESH,
  deletedCycles: ["c0", "c1"].map((cycleId) => ({ cycleId, deletedAt: "2026-10-15T03:00:00.000Z" })),
};

const ALLOW = "ALLOW";
const DENY = "DENY";

function testCase(id, description, expectation, { auth, path, method, write, existing }) {
  const request = { path, method };
  if (auth != null) request.auth = auth;
  if (write != null) request.resource = { data: write };
  const tc = { expectation, request };
  if (existing != null) tc.resource = { data: existing };
  return { id, description, tc };
}

const without = (data, ...keys) =>
  Object.fromEntries(Object.entries(data).filter(([key]) => !keys.includes(key)));

const CASES = [
  // Every operation the client performs (src/cloudStorage.ts).
  testCase("L1", "Max reads his document (getDoc, onSnapshot, transaction.get)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "get", existing: REAL }),
  testCase("L2", "Max reads his document before it exists (first sign-in)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "get" }),
  testCase("L3", "Max's first upload (transaction.set on a missing document)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "create", write: REAL }),
  testCase("L4", "Max creates it from a fresh device's data", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "create", write: FRESH }),
  testCase("L5", "Max saves (transaction.set over the existing document)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: REAL, existing: REAL }),
  testCase("L6", "Max saves with no current cycle (currentCycle: null)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, currentCycle: null }, existing: REAL }),
  testCase("L7", "Max saves a production-size document", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: PRODUCTION_SIZE, existing: PRODUCTION_SIZE }),
  testCase("L8", "Max saves with fields stripped as undefined", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: without(REAL, "deletedCycles", "deletedFreeTrainingDays", "deletedDateOverrides", "exercises", "exerciseMaxes", "freeTrainingDays"), existing: REAL }),
  testCase("L9", "an April 2026 build saves (four fields, flattened timestamp)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: APRIL_BUILD, existing: REAL }),
  testCase("L10", "Max saves over a document with a field no build writes any more", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: REAL, existing: { ...REAL, oldField: 1 } }),
  testCase("L11", "Max deletes cycles in the app (tombstones in the save)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, history: [], deletedCycles: [...REAL.deletedCycles, { cycleId: "c0", deletedAt: "2026-10-16T00:00:00.000Z" }] }, existing: REAL }),
  testCase("R1", "residual: the owner's session tombstones everything (indistinguishable from L11)", ALLOW, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: EVERYTHING_TOMBSTONED, existing: REAL }),
  // Outsiders.
  testCase("X1", "unauthenticated read of Max's document", DENY, { path: appDataPath(MAX), method: "get", existing: REAL }),
  testCase("X2", "unauthenticated create of Max's document", DENY, { path: appDataPath(MAX), method: "create", write: FRESH }),
  testCase("X3", "unauthenticated overwrite of Max's document", DENY, { path: appDataPath(MAX), method: "update", write: FRESH, existing: REAL }),
  testCase("X4", "another Google account reads Max's document", DENY, { auth: AS_STRANGER, path: appDataPath(MAX), method: "get", existing: REAL }),
  testCase("X5", "another Google account overwrites Max's document", DENY, { auth: AS_STRANGER, path: appDataPath(MAX), method: "update", write: FRESH, existing: REAL }),
  testCase("X6", "another Google account deletes Max's document", DENY, { auth: AS_STRANGER, path: appDataPath(MAX), method: "delete", existing: REAL }),
  testCase("X7", "another Google account lists Max's data", DENY, { auth: AS_STRANGER, path: appDataPath(MAX), method: "list" }),
  testCase("X8", "another Google account creates its own appData (not the owner)", DENY, { auth: AS_STRANGER, path: appDataPath(EVIL), method: "create", write: FRESH }),
  testCase("X9", "another Google account writes junk under its own uid", DENY, { auth: AS_STRANGER, path: `${DB}/users/${EVIL}/junk/j1`, method: "create", write: { blob: "x" } }),
  testCase("X10", "another Google account writes a root collection", DENY, { auth: AS_STRANGER, path: `${DB}/junk/j1`, method: "create", write: { blob: "x" } }),
  testCase("X11", "Max's email in a token for another uid, on Max's path", DENY, { auth: token(EVIL, MAX_EMAIL), path: appDataPath(MAX), method: "get", existing: REAL }),
  testCase("X12", "Max's email in another case", DENY, { auth: token(EVIL, "MaxiRedigonda@gmail.com"), path: appDataPath(EVIL), method: "create", write: FRESH }),
  testCase("X13", "anonymous session reads Max's document", DENY, { auth: AS_ANONYMOUS, path: appDataPath(MAX), method: "get", existing: REAL }),
  testCase("X14", "anonymous session creates its own document", DENY, { auth: AS_ANONYMOUS, path: appDataPath("anonUid"), method: "create", write: FRESH }),
  // The owner's email without a verified Google identity.
  testCase("V1", "Max's email with email_verified=false creates its own doc", DENY, { auth: token(EVIL, MAX_EMAIL, { verified: false }), path: appDataPath(EVIL), method: "create", write: FRESH }),
  testCase("V2", "Max's email with email_verified=false reads its own doc", DENY, { auth: token(EVIL, MAX_EMAIL, { verified: false }), path: appDataPath(EVIL), method: "get", existing: FRESH }),
  testCase("V3", "Max's email without an email_verified claim", DENY, { auth: token(EVIL, MAX_EMAIL, { omitVerified: true }), path: appDataPath(EVIL), method: "create", write: FRESH }),
  testCase("V4", "Max's verified email from the password provider", DENY, { auth: token(EVIL, MAX_EMAIL, { provider: "password" }), path: appDataPath(EVIL), method: "create", write: FRESH }),
  testCase("V5", "Max's own uid and email, but from another provider", DENY, { auth: token(MAX, MAX_EMAIL, { provider: "password" }), path: appDataPath(MAX), method: "get", existing: REAL }),
  // What the owner's own session (a stolen one, or a buggy build) must not do.
  testCase("O1", "Max deletes his document (the client never deletes)", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "delete", existing: REAL }),
  testCase("O2", "Max lists users/{uid}/data (the client never lists)", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "list" }),
  testCase("O3", "Max lists users/{uid}", DENY, { auth: AS_MAX, path: `${DB}/users/${MAX}`, method: "list" }),
  testCase("O4", "Max writes a second document in data/", DENY, { auth: AS_MAX, path: `${DB}/users/${MAX}/data/other`, method: "create", write: FRESH }),
  testCase("O5", "Max writes the parent users/{uid} document", DENY, { auth: AS_MAX, path: `${DB}/users/${MAX}`, method: "create", write: { a: 1 } }),
  testCase("O6", "Max writes a document nested under appData", DENY, { auth: AS_MAX, path: `${DB}/users/${MAX}/data/appData/x/y`, method: "create", write: { a: 1 } }),
  testCase("O7", "Max writes a root collection", DENY, { auth: AS_MAX, path: `${DB}/junk/j1`, method: "create", write: { a: 1 } }),
  testCase("O8", "appData with history as a string", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, history: "garbage" }, existing: REAL }),
  testCase("O9", "appData with currentCycle as a string", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, currentCycle: "garbage" }, existing: REAL }),
  testCase("O10", "appData with profile as a list", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, profile: [1] }, existing: REAL }),
  testCase("O11", "appData with exercises as a number", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, exercises: 7 }, existing: REAL }),
  testCase("O12", "appData with a tombstone list as a map", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, deletedCycles: { a: 1 } }, existing: REAL }),
  testCase("O13", "appData with exerciseMaxes as a string", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, exerciseMaxes: "x" }, existing: REAL }),
  testCase("O14", "appData with freeTrainingDays as a map", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, freeTrainingDays: { a: 1 } }, existing: REAL }),
  testCase("O15", "appData with an unknown extra field (update)", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...REAL, junk: "x".repeat(1000) }, existing: REAL }),
  testCase("O16", "appData with an unknown extra field (create)", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "create", write: { ...FRESH, junk: "x" } }),
  testCase("O17", "appData with 26 junk fields", DENY, { auth: AS_MAX, path: appDataPath(MAX), method: "update", write: { ...FRESH, ...Object.fromEntries("abcdefghijklmnopqrstuvwxyz".split("").map((k) => [k, 1])) }, existing: REAL }),
];

/** Firestore's storage-size estimate of a value (the 1 MiB limit is in these units). */
function firestoreSize(value) {
  if (value == null || typeof value === "boolean") return 1;
  if (typeof value === "number") return 8;
  if (typeof value === "string") return Buffer.byteLength(value) + 1;
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + firestoreSize(item), 0);
  return Object.entries(value).reduce((sum, [key, item]) => sum + Buffer.byteLength(key) + 1 + firestoreSize(item), 0);
}

async function main() {
  const rules = readFileSync(RULES_PATH, "utf8");
  const payload = {
    source: { files: [{ name: "firestore.rules", content: rules }] },
    testSuite: { testCases: CASES.map((c) => c.tc) },
  };
  if (PAYLOAD_OUT != null) writeFileSync(PAYLOAD_OUT, JSON.stringify(payload, null, 1));

  const accessToken = execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();
  const response = await fetch(`https://firebaserules.googleapis.com/v1/projects/${PROJECT}:test`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "x-goog-user-project": PROJECT,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok) {
    console.error(`Rules API ${response.status}:`, JSON.stringify(body, null, 1).slice(0, 4000));
    process.exit(1);
  }
  if (body.issues != null && body.issues.length > 0) {
    console.error("The rules do not compile:", JSON.stringify(body.issues, null, 1));
    process.exit(1);
  }

  const results = body.testResults ?? [];
  let passed = 0;
  CASES.forEach((c, index) => {
    const state = results[index]?.state ?? "MISSING";
    if (state === "SUCCESS") passed += 1;
    const detail =
      state === "SUCCESS" ? "" : ` | ${(results[index]?.debugMessages ?? []).join("; ")}`;
    console.log(`${state === "SUCCESS" ? "ok  " : "FAIL"} ${c.id.padEnd(4)} ${c.tc.expectation.padEnd(5)} ${c.description}${detail}`);
  });
  console.log(
    `${passed}/${CASES.length} as expected (${RULES_PATH}; production-size case ≈ ${Math.round(firestoreSize(PRODUCTION_SIZE) / 1024)} KB)`,
  );
  if (passed !== CASES.length || results.length !== CASES.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
