/**
 * Candito as an MCP server (stdio), so Claude can read and log the A/B gym in
 * one call each. The rules (targets, progression, order, marks, weeks) are the
 * app's own (src/gym/); this file only checks arguments and speaks the
 * protocol: newline-delimited JSON-RPC 2.0, stdout for nothing else.
 *
 *   scripts/mcp.sh                                  the server
 *   scripts/mcp.sh call candito_status '{"exercises":["banca"]}'   one call from a terminal
 */
import { rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { isPlainObject } from "../src/appDataShape";
import { GymEditError, type ExerciseEdit, type SessionEdit, type SetInput } from "../src/gym/gymEdit";
import { WEEKLY_TARGET } from "../src/gym/gymPlan";
import { gymSessions, nextLetter, sessionsThisWeek } from "../src/gym/gymSession";
import { localDateString } from "../src/trainingDate";
import type { GymLetter } from "../src/types";
import { deleteSession, readAppData, restoreSession, saveSession } from "./ops";
import { renderSession, renderStatus } from "./view";

const INSTRUCTIONS = `Max's gym log (candito-tool, plan A/B, kg). One call to ask, one call to write.
- candito_status answers the week, the next session with its targets and why, and the history of any exercises, all in one call. Use it for questions, and before a correction only if you don't know what was logged.
- candito_save_session logs or corrects a training: no need to read first. Send everything Max said in one call. It lands whole or not at all: after an error nothing was written; fix it and send it all again.
- Exercises go by name as Max says it ("banca", "laterales") or slot id ("A2"). Something the plan doesn't name: its name plus slot, the exercise it replaced.
- fix_sets corrects single sets ("la tercera fueron 6"), no need to read first; sets replaces every set of that exercise; add_sets adds. "El resto lo salteé": skip_rest: true. weight is per hand for dumbbells; leave it out for body weight.
- Without date it is today; without letter, that day's session or the letter due. A training Max already ended today: finish: true. During the training, leave finish out.
- Never invent weights, reps or times: ask for what is missing.
- The app on the phone shows it when it is opened. If Max changed the same training on the phone without signal, the phone's version wins: check with candito_status if Max says something is missing.`;

const LETTER = { type: "string", enum: ["A", "B"] };
const DATE = { type: "string", description: "YYYY-MM-DD, default today." };
const SETS = {
  type: "array",
  items: {
    type: "object",
    properties: {
      weight: { type: "number", description: "kg; omit for body weight." },
      reps: { type: "integer" },
      note: { type: "string", description: "Note on this set; \"\" removes it." },
    },
    required: ["reps"],
    additionalProperties: false,
  },
};

const TOOLS = [
  {
    name: "candito_status",
    description:
      "Max's gym in one call: this week's trainings with their sets, the next session (letter, target weight and reps per exercise and why), weeks towards the light one, stalled lifts, and the history of the exercises asked for. With date: only that week, with Max's notes.",
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Any day (YYYY-MM-DD) of the week to show; omit for this week plus the next session." },
        exercises: { type: "array", items: { type: "string" }, description: "Names or slot ids to list the history of, e.g. [\"sentadilla\", \"A2\"]." },
        limit: { type: "integer", description: "Sessions per exercise, newest first (default 8)." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "candito_save_session",
    description:
      "Logs a gym training or corrects one, in one write: sets with weight and reps, exercises swapped or skipped, notes. Follows the app's rules and answers with how the session was left.",
    inputSchema: {
      type: "object",
      properties: {
        date: DATE,
        letter: LETTER,
        exercises: {
          type: "array",
          description: "In the order they were done; only the ones that change.",
          items: {
            type: "object",
            properties: {
              exercise: { type: "string", description: "Name or slot id (A1…A6, B1…B6)." },
              slot: { type: "string", description: "Slot id it replaced, when the plan does not name the exercise." },
              sets: { ...SETS, description: "All the sets, replacing the logged ones; [] removes them." },
              fix_sets: {
                type: "array",
                description: "To correct single sets: only what changes, e.g. [{\"set\": 3, \"reps\": 6}].",
                items: {
                  type: "object",
                  properties: { set: { type: "integer", description: "From 1." }, weight: { type: "number" }, reps: { type: "integer" }, note: { type: "string" } },
                  required: ["set"],
                  additionalProperties: false,
                },
              },
              add_sets: { ...SETS, description: "Sets to add to the logged ones." },
              move_sets: { type: "boolean", description: "When the slot's exercise changes: false leaves the sets already logged under the old one (both were done). Default true: they were of this one." },
              skipped: { type: "boolean" },
              note: { type: "string", description: "Note on the exercise; \"\" removes it." },
            },
            required: ["exercise"],
            additionalProperties: false,
          },
        },
        note: { type: "string", description: "Note on the whole session; \"\" removes it." },
        skip_rest: { type: "boolean", description: "The exercises not named were skipped." },
        finish: { type: "boolean", description: "true: the training ended. Default: only when it is of an earlier day or nothing is left." },
        minimum: { type: "boolean", description: "Minimum session: exercises 1 and 2, the rest skipped. Only when it starts." },
        tired_legs: { type: "boolean", description: "Tired legs or football close: lighter leg targets. Only when it starts." },
        light_week: { type: "boolean", description: "false turns down a light week that was earned. Only when it starts." },
        started_at: { type: "string", description: "HH:MM local, only if known." },
        finished_at: { type: "string", description: "HH:MM local, only if known." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "candito_trash",
    description: "Deletes a training (it stays 30 days in the app's trash) or brings it back. Delete only when Max asks for it.",
    inputSchema: {
      type: "object",
      properties: { action: { type: "string", enum: ["delete", "restore"] }, date: { type: "string", description: "YYYY-MM-DD" }, letter: LETTER },
      required: ["action", "date"],
      additionalProperties: false,
    },
  },
];

// ----------------------------------------------------------- arguments

type Args = Record<string, unknown>;

/** A key it does not know is an error: a typo must not pass for "nothing to change". */
function onlyKeys(args: Args, allowed: string[]): void {
  const unknown = Object.keys(args).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) throw new GymEditError(`No conozco ${unknown.join(", ")}. Valen: ${allowed.join(", ")}.`);
}

function wrong(key: string, what: string): never {
  throw new GymEditError(`${key}: tiene que ser ${what}.`);
}
function text(args: Args, key: string): string | undefined {
  const value = args[key];
  if (value == null) return undefined;
  return typeof value === "string" ? value : wrong(key, "texto");
}
function required(args: Args, key: string): string {
  const value = text(args, key)?.trim();
  return value == null || value === "" ? wrong(key, "un texto, y falta") : value;
}
function flag(args: Args, key: string): boolean | undefined {
  const value = args[key];
  if (value == null) return undefined;
  return typeof value === "boolean" ? value : wrong(key, "true o false");
}
function num(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value == null) return undefined;
  return typeof value === "number" && Number.isFinite(value) ? value : wrong(key, "un número");
}
function objects(args: Args, key: string): Args[] | undefined {
  const value = args[key];
  if (value == null) return undefined;
  return Array.isArray(value) && value.every(isPlainObject) ? value : wrong(key, "una lista de objetos");
}
function dateArg(args: Args): string | undefined {
  const value = text(args, "date");
  if (value == null) return undefined;
  const parsed = new Date(`${value}T12:00:00`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && localDateString(parsed) === value
    ? value
    : wrong("date", "una fecha AAAA-MM-DD");
}
function letterArg(args: Args): GymLetter | undefined {
  const value = text(args, "letter");
  if (value == null) return undefined;
  return value === "A" || value === "B" ? value : wrong("letter", "A o B");
}
function timeArg(args: Args, key: string, date: string): string | undefined {
  const value = text(args, key);
  if (value == null) return undefined;
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(value)) return wrong(key, "una hora HH:MM");
  return new Date(`${date}T${value.padStart(5, "0")}:00`).toISOString();
}
function setList(args: Args, key: string): SetInput[] | undefined {
  return objects(args, key)?.map((set) => {
    onlyKeys(set, ["weight", "reps", "note"]);
    return { weight: num(set, "weight"), reps: num(set, "reps") ?? wrong("reps", "un número, y falta"), note: text(set, "note") };
  });
}

function exerciseEdit(args: Args): ExerciseEdit {
  onlyKeys(args, ["exercise", "slot", "sets", "fix_sets", "add_sets", "move_sets", "skipped", "note"]);
  return {
    exercise: required(args, "exercise"),
    slot: text(args, "slot"),
    sets: setList(args, "sets"),
    fixSets: objects(args, "fix_sets")?.map((fix) => {
      onlyKeys(fix, ["set", "weight", "reps", "note"]);
      return { set: num(fix, "set") ?? wrong("set", "un número, y falta"), weight: num(fix, "weight"), reps: num(fix, "reps"), note: text(fix, "note") };
    }),
    addSets: setList(args, "add_sets"),
    moveSets: flag(args, "move_sets"),
    skipped: flag(args, "skipped"),
    note: text(args, "note"),
  };
}

function sessionEdit(args: Args, today: string): SessionEdit {
  onlyKeys(args, ["date", "letter", "exercises", "note", "skip_rest", "finish", "minimum", "tired_legs", "light_week", "started_at", "finished_at"]);
  const date = dateArg(args) ?? today;
  const edit: SessionEdit = {
    date,
    letter: letterArg(args),
    exercises: (objects(args, "exercises") ?? []).map(exerciseEdit),
    note: text(args, "note"),
    skipRest: flag(args, "skip_rest"),
    finish: flag(args, "finish"),
    minimum: flag(args, "minimum"),
    tiredLegs: flag(args, "tired_legs"),
    lightWeek: flag(args, "light_week"),
    startedAt: timeArg(args, "started_at", date),
    finishedAt: timeArg(args, "finished_at", date),
  };
  if (edit.exercises.length === 0 && edit.note == null && edit.finish == null && edit.minimum == null && edit.skipRest == null) {
    throw new GymEditError("No hay nada para anotar: faltan exercises, note, skip_rest o finish.");
  }
  return edit;
}

// --------------------------------------------------------------- tools

async function callTool(name: string, args: Args): Promise<string> {
  const today = localDateString();
  switch (name) {
    case "candito_status": {
      onlyKeys(args, ["date", "exercises", "limit"]);
      const exercises = args.exercises ?? [];
      if (!Array.isArray(exercises) || !exercises.every((item) => typeof item === "string")) return wrong("exercises", "una lista de nombres");
      const query = { date: dateArg(args) ?? null, exercises, limit: Math.max(1, num(args, "limit") ?? 8) };
      return renderStatus(await readAppData(), query, today);
    }
    case "candito_save_session": {
      const saved = await saveSession(sessionEdit(args, today), today);
      const days = saved.data.freeTrainingDays;
      const next = gymSessions(days)[0]?.id === saved.day.id ? ` Próximo: ${nextLetter(days)}.` : "";
      return [
        `${saved.before == null || gymSessions([saved.before]).length === 0 ? "Anotado" : "Corregido"} y comprobado en la nube.`,
        renderSession(saved.day),
        ...(saved.before != null && gymSessions([saved.before]).length > 0 ? [`Antes estaba:\n${renderSession(saved.before)}`] : []),
        `Semana: ${sessionsThisWeek(days, saved.day.date)} de ${WEEKLY_TARGET}.${next} Respaldo: ${saved.backup}`,
      ].join("\n");
    }
    case "candito_trash": {
      onlyKeys(args, ["action", "date", "letter"]);
      const date = dateArg(args) ?? wrong("date", "una fecha, y falta");
      const action = required(args, "action");
      if (action === "delete") {
        const { day, backup } = await deleteSession(date, letterArg(args));
        return `Borrado; queda 30 días en la papelera.\n${renderSession(day)}\nRespaldo: ${backup}`;
      }
      if (action !== "restore") return wrong("action", "delete o restore");
      const { day, backup } = await restoreSession(date, letterArg(args));
      return `Recuperado.\n${renderSession(day)}\nRespaldo: ${backup}`;
    }
    default:
      throw new GymEditError(`No existe ${name}.`);
  }
}

// ------------------------------------------------------------ protocol

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

function send(message: object): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function answer(method: string, params: Args): Promise<object | null> {
  switch (method) {
    case "initialize": {
      const asked = params.protocolVersion;
      return {
        protocolVersion: typeof asked === "string" && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "candito", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      };
    }
    case "ping":
      return {};
    case "tools/list":
      return { tools: TOOLS };
    case "tools/call":
      try {
        const args = params.arguments ?? {};
        if (typeof params.name !== "string" || !isPlainObject(args)) throw new GymEditError("Falta el nombre o los argumentos.");
        return { content: [{ type: "text", text: await callTool(params.name, args) }] };
      } catch (error) {
        return { content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true };
      }
    default:
      return null;
  }
}

function serve(): void {
  const inFlight = new Set<Promise<void>>();
  // One at a time: two corrections sent together must not race for the same document.
  let queue: Promise<void> = Promise.resolve();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    let request: unknown;
    try {
      request = JSON.parse(line);
    } catch {
      return;
    }
    if (!isPlainObject(request) || typeof request.method !== "string" || request.id == null) return;
    const { id, method, params } = request;
    const job = queue.then(async () => {
      const result = await answer(method, isPlainObject(params) ? params : {});
      send(result != null ? { jsonrpc: "2.0", id, result } : { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
    });
    queue = job.catch((error: unknown) => console.error("[candito]", error));
    inFlight.add(queue);
  });
  // Closing stdin ends the server, never in the middle of a write.
  lines.on("close", () => void Promise.allSettled([...inFlight]).then(() => process.exit(0)));
}

// scripts/mcp.sh builds one bundle per process: loaded already, it is not needed.
if (process.env.CANDITO_BUNDLE != null) rmSync(process.env.CANDITO_BUNDLE, { force: true });

const [mode, tool, json] = process.argv.slice(2);
if (mode === "call") {
  const args: unknown = JSON.parse(json ?? "{}");
  callTool(tool ?? "", isPlainObject(args) ? args : {}).then(
    (out) => console.log(out),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
} else {
  serve();
}
