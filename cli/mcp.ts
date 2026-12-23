/**
 * Candito's connector for Claude: the A/B gym read and logged in one call
 * each. The rules (targets, progression, order, marks, weeks) are the app's
 * own (src/gym/); this file only turns arguments into them. Protocol, backup
 * and safe writes: cli/kit.ts, shared by every program's connector.
 *
 *   scripts/mcp.sh call candito_status '{"exercises":["banca"]}'   one call from a terminal
 */
import type { ExerciseEdit, SessionEdit, SetInput } from "../src/gym/gymEdit";
import { WEEKLY_TARGET } from "../src/gym/gymPlan";
import { gymSessions, nextLetter, sessionsThisWeek } from "../src/gym/gymSession";
import { localDateString } from "../src/trainingDate";
import { Args, RequestError, start, type Tool } from "./kit";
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

// ----------------------------------------------------------- arguments

const LETTERS = ["A", "B"] as const;
const SET_KEYS = ["weight", "reps", "note"];

function timeArg(args: Args, key: string, date: string): string | undefined {
  const value = args.text(key);
  if (value == null) return undefined;
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(value)) return args.wrong(key, "a time, HH:MM");
  return new Date(`${date}T${value.padStart(5, "0")}:00`).toISOString();
}

function setList(args: Args, key: string): SetInput[] | undefined {
  return args.items(key, SET_KEYS)?.map((set) => ({ weight: set.number("weight"), reps: set.needNumber("reps"), note: set.text("note") }));
}

function exerciseEdit(args: Args): ExerciseEdit {
  return {
    exercise: args.needText("exercise"),
    slot: args.text("slot"),
    sets: setList(args, "sets"),
    fixSets: args.items("fix_sets", ["set", ...SET_KEYS])?.map((fix) => ({
      set: fix.needNumber("set"),
      weight: fix.number("weight"),
      reps: fix.number("reps"),
      note: fix.text("note"),
    })),
    addSets: setList(args, "add_sets"),
    moveSets: args.flag("move_sets"),
    skipped: args.flag("skipped"),
    note: args.text("note"),
  };
}

function sessionEdit(raw: unknown, today: string): SessionEdit {
  const args = new Args(raw, [
    "date", "letter", "exercises", "note", "skip_rest", "finish", "minimum", "tired_legs", "light_week", "started_at", "finished_at",
  ]);
  const date = args.date("date") ?? today;
  const exercises = args.items("exercises", ["exercise", "slot", "sets", "fix_sets", "add_sets", "move_sets", "skipped", "note"]);
  const edit: SessionEdit = {
    date,
    letter: args.oneOf("letter", LETTERS),
    exercises: (exercises ?? []).map(exerciseEdit),
    note: args.text("note"),
    skipRest: args.flag("skip_rest"),
    finish: args.flag("finish"),
    minimum: args.flag("minimum"),
    tiredLegs: args.flag("tired_legs"),
    lightWeek: args.flag("light_week"),
    startedAt: timeArg(args, "started_at", date),
    finishedAt: timeArg(args, "finished_at", date),
  };
  if (edit.exercises.length === 0 && edit.note == null && edit.finish == null && edit.minimum == null && edit.skipRest == null) {
    throw new RequestError("No hay nada para anotar: faltan exercises, note, skip_rest o finish.");
  }
  return edit;
}

// --------------------------------------------------------------- tools

async function status(raw: unknown): Promise<string> {
  const args = new Args(raw, ["date", "exercises", "limit"]);
  const query = { date: args.date("date") ?? null, exercises: args.texts("exercises") ?? [], limit: Math.max(1, args.number("limit") ?? 8) };
  return renderStatus(await readAppData(), query, localDateString());
}

async function save(raw: unknown): Promise<string> {
  const today = localDateString();
  const saved = await saveSession(sessionEdit(raw, today), today);
  const days = saved.data.freeTrainingDays;
  const corrected = saved.before != null && gymSessions([saved.before]).length > 0;
  const next = gymSessions(days)[0]?.id === saved.day.id ? ` Próximo: ${nextLetter(days)}.` : "";
  return [
    `${corrected ? "Corregido" : "Anotado"} y comprobado en la nube.`,
    renderSession(saved.day),
    ...(corrected && saved.before != null ? [`Antes estaba:\n${renderSession(saved.before)}`] : []),
    `Semana: ${sessionsThisWeek(days, saved.day.date)} de ${WEEKLY_TARGET}.${next} Respaldo: ${saved.backup}`,
  ].join("\n");
}

async function trash(raw: unknown): Promise<string> {
  const args = new Args(raw, ["action", "date", "letter"]);
  const date = args.date("date") ?? args.wrong("date", "a date, and it is missing");
  const action = args.oneOf("action", ["delete", "restore"]) ?? args.wrong("action", "delete or restore");
  const letter = args.oneOf("letter", LETTERS);
  const { day, backup } = await (action === "delete" ? deleteSession(date, letter) : restoreSession(date, letter));
  return `${action === "delete" ? "Borrado; queda 30 días en la papelera." : "Recuperado."}\n${renderSession(day)}\nRespaldo: ${backup}`;
}

const TOOLS: Tool[] = [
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
    run: status,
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
    run: save,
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
    run: trash,
  },
];

start({ name: "candito", version: "2.0.0", instructions: INSTRUCTIONS, tools: TOOLS });
