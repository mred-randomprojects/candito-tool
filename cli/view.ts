/** The connector's answers: short Spanish text, with the app's own words and numbers. */
import { format, parseISO, addDays } from "date-fns";
import { es } from "date-fns/locale";
import { normalizeName } from "../src/trainingText";
import { sessionLines } from "../src/gym/gymEdit";
import { GYM_PLANS, movementOf, slotById, WEEKLY_TARGET } from "../src/gym/gymPlan";
import { exerciseProgress, setsSummary } from "../src/gym/gymProgress";
import {
  createGymDay,
  gymDaysInARowBefore,
  gymLogOf,
  gymSessions,
  nextLetter,
  openGymDay,
  sessionsThisWeek,
  setsForSlot,
  slotOutcome,
  slotsInDoneOrder,
  targetText,
} from "../src/gym/gymSession";
import { stalledLifts } from "../src/gym/gymStall";
import { lightWeekChoice, lightWeekText, mondayOf, planWeeks } from "../src/gym/lightWeek";
import { localDateString } from "../src/trainingDate";
import type { AppData, FreeTrainingDay } from "../src/types";

const dayName = (date: string) => format(parseISO(date), "EEE d MMM", { locale: es });
const inWeek = (days: FreeTrainingDay[], monday: string) => {
  const sunday = format(addDays(parseISO(monday), 6), "yyyy-MM-dd");
  return days.filter((day) => day.date >= monday && day.date <= sunday);
};

export function renderSession(day: FreeTrainingDay, withNotes = true): string {
  const gym = gymLogOf(day);
  if (gym == null) return `${day.date} (libre)\n${day.text ?? ""}`;
  const state = gym.startedAt == null ? "sin empezar" : gym.finishedAt == null ? "sin terminar" : "terminado";
  const hours = gym.startedAt != null && gym.finishedAt != null && localDateString(parseISO(gym.startedAt)) === day.date
    ? ` ${format(parseISO(gym.startedAt), "HH:mm")} a ${format(parseISO(gym.finishedAt), "HH:mm")}` : "";
  const flags = [`${state}${hours}`, ...(gym.tiredLegs === true ? ["piernas cargadas"] : []), ...(gym.lightWeek === true ? ["semana liviana"] : [])];
  const lines = [`${dayName(day.date)} (${day.date}) · ${gym.letter} ${GYM_PLANS[gym.letter].title} · ${flags.join(", ")}`];
  const bySlot = new Map(sessionLines(day).map((line) => [line.slotId, line]));
  for (const slotId of gym.startedAt == null ? [] : slotsInDoneOrder(day)) {
    const line = bySlot.get(slotId);
    const slot = slotById(gym.letter, slotId);
    if (line == null || slot == null) continue;
    const sets = setsForSlot(day, slotId);
    const target = gym.slots[slotId].target;
    const did = sets.length > 0 ? setsSummary(sets) : line.status === "skipped" ? "salteado" : "pendiente";
    const short = slotOutcome(day, slotId) === "under" ? ` (meta ${targetText(target, movementOf(slot, gym.slots[slotId]))})` : "";
    const notes = line.notes.length === 0 ? "" : withNotes ? ` — ${line.notes.join("; ")}` : " (con notas)";
    lines.push(`  ${slotId} ${line.name}: ${did}${short}${notes}`);
  }
  if (gym.note != null && gym.note !== "") lines.push(`  Nota: ${gym.note}`);
  return lines.join("\n");
}

function renderWeek(days: FreeTrainingDay[], date: string, today: string, withNotes: boolean): string {
  const monday = mondayOf(date);
  const week = planWeeks(days, today).find((candidate) => candidate.monday === monday);
  const sessions = inWeek(days, monday)
    .filter((day) => (gymLogOf(day) != null ? gymLogOf(day)?.startedAt != null : day.exerciseLogs.length > 0 || day.text != null))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const title = week != null ? `Semana ${week.number}` : "Semana";
  const head = `${title} (desde ${dayName(monday)}): ${sessionsThisWeek(days, date)} de ${WEEKLY_TARGET}`;
  return [head, ...(sessions.length === 0 ? ["  sin entrenamientos"] : sessions.map((day) => renderSession(day, withNotes)))].join("\n");
}

function renderNext(data: AppData, today: string): string {
  const days = data.freeTrainingDays;
  const open = openGymDay(days, today);
  const trainedToday = gymSessions(days).some((day) => day.date === today);
  const date = trainedToday && open == null ? format(addDays(parseISO(today), 1), "yyyy-MM-dd") : today;
  const now = new Date().toISOString();
  const day = open ?? createGymDay(nextLetter(days), days, data.exercises, date, now, "preview", lightWeekChoice(days, date)).day;
  const gym = gymLogOf(day);
  if (gym == null) return "";
  const what = open == null ? `si es ${date === today ? "hoy" : "mañana"}` : gym.startedAt == null ? "abierto hoy, sin empezar" : "en curso hoy";
  const row = gymDaysInARowBefore(days, date);
  const lines = [`Próximo: ${gym.letter} ${GYM_PLANS[gym.letter].title} (${what}${row > 0 ? `; ${row} ${row === 1 ? "día seguido" : "días seguidos"} antes` : ""})`];
  for (const slot of GYM_PLANS[gym.letter].slots) {
    const log = gym.slots[slot.id];
    if (log == null) continue;
    const movement = movementOf(slot, log);
    const sets = setsForSlot(day, slot.id);
    lines.push(`  ${slot.id} ${movement.name}: ${targetText(log.target, movement)}. ${log.target.reason}${sets.length > 0 ? ` Hecho: ${setsSummary(sets)}.` : ""}`);
  }
  return lines.join("\n");
}

export function renderHistory(data: AppData, query: string, limit: number): string {
  const wanted = normalizeName(query).split(" ").filter((word) => word.length > 2);
  const all = exerciseProgress(data.freeTrainingDays);
  const slotIds = query.trim().toUpperCase();
  const found = all.filter((exercise) => {
    const words = normalizeName(`${exercise.name} ${data.exercises[exercise.exerciseId]?.name ?? ""}`).split(" ");
    return wanted.length > 0 && wanted.every((word) => words.some((candidate) => candidate.startsWith(word)));
  });
  const bySlot = Object.values(GYM_PLANS).flatMap((plan) => plan.slots).find((slot) => slot.id === slotIds);
  const matches = bySlot != null ? all.filter((exercise) => [bySlot.primary.label, bySlot.alternative?.label].includes(exercise.name)) : found;
  if (matches.length === 0) return `Sin historial de «${query}» en A/B. Hay: ${all.map((exercise) => exercise.name).join(", ")}.`;
  return matches
    .map((exercise) => {
      const sessions = exercise.weeks.flatMap((week) => week.sessions).reverse();
      const shown = sessions.slice(0, limit).map((session) => `  ${dayName(session.date)}: ${setsSummary(session.sets)}`);
      const rest = sessions.length > limit ? [`  y ${sessions.length - limit} más`] : [];
      return [`${exercise.name}, ${sessions.length} ${sessions.length === 1 ? "vez" : "veces"}:`, ...shown, ...rest].join("\n");
    })
    .join("\n");
}

export interface StatusQuery {
  /** Any date of the week to show; null: this week. */
  date: string | null;
  exercises: string[];
  limit: number;
}

export function renderStatus(data: AppData, query: StatusQuery, today: string): string {
  const days = data.freeTrainingDays;
  const parts = [renderWeek(days, query.date ?? today, today, query.date != null)];
  if (query.date == null) {
    const light = lightWeekText(days, today);
    parts.push(renderNext(data, today));
    parts.push([...(light != null ? [light] : []), ...stalledLifts(days).map((stall) => stall.text)].join(". "));
  }
  for (const exercise of query.exercises) parts.push(renderHistory(data, exercise, query.limit));
  return parts.filter((part) => part !== "").join("\n");
}
