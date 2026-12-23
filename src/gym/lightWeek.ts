import { addDays, format, parseISO, startOfWeek } from "date-fns";
import type { FreeTrainingDay } from "../types";
import { PLAN_START, WEEKLY_TARGET, WEEKS_FOR_LIGHT } from "./gymPlan";
import { gymLogOf, gymSessions } from "./gymSession";

/**
 * The light week is earned (Max, 23 Dec 2026): four weeks in a row (Monday to
 * Sunday) with WEEKLY_TARGET sessions or more, and the next one is light. A
 * week below that sets the count back to zero, and so does a light week. The
 * week in progress never breaks the count; it adds to it once it gets there.
 * A light week turned down is a normal week, the first of the next four.
 */
export interface PlanWeek {
  /** Monday, yyyy-MM-dd. */
  monday: string;
  /** Week 1 is the one of PLAN_START. */
  number: number;
  sessions: number;
  light: boolean;
  /** Earned by the weeks before it, taken or not. */
  offered: boolean;
  /** Weeks in a row, this one included when it counts. */
  streak: number;
}

export function mondayOf(date: string): string {
  return format(startOfWeek(parseISO(date), { weekStartsOn: 1 }), "yyyy-MM-dd");
}

function nextMonday(monday: string): string {
  return format(addDays(parseISO(monday), 7), "yyyy-MM-dd");
}

/** Every week of the plan up to the one of `today`, oldest first. Empty before the plan. */
export function planWeeks(days: FreeTrainingDay[], today: string): PlanWeek[] {
  const byWeek = new Map<string, FreeTrainingDay[]>();
  for (const day of gymSessions(days)) {
    const monday = mondayOf(day.date);
    byWeek.set(monday, [...(byWeek.get(monday) ?? []), day]);
  }
  const current = mondayOf(today);
  const weeks: PlanWeek[] = [];
  let streak = 0;
  for (let monday = PLAN_START; monday <= current; monday = nextMonday(monday)) {
    const choices = (byWeek.get(monday) ?? []).map((day) => gymLogOf(day)?.lightWeek);
    const offered = streak >= WEEKS_FOR_LIGHT;
    const light = choices.includes(true) || (offered && monday === current && !choices.includes(false));
    const before = offered ? 0 : streak;
    if (light) streak = 0;
    else if (choices.length >= WEEKLY_TARGET) streak = before + 1;
    else streak = monday === current ? before : 0;
    weeks.push({ monday, number: weeks.length + 1, sessions: choices.length, light, offered, streak });
  }
  return weeks;
}

/**
 * What a session of `date` starts with: true in a light week, false when it
 * was turned down earlier that week, undefined when the week is not light.
 */
export function lightWeekChoice(days: FreeTrainingDay[], date: string): boolean | undefined {
  const monday = mondayOf(date);
  const week = planWeeks(days, date).find((candidate) => candidate.monday === monday);
  if (week == null || !week.offered) return undefined;
  const lastChoice = gymSessions(days)
    .filter((day) => mondayOf(day.date) === monday && day.date <= date)
    .map((day) => gymLogOf(day)?.lightWeek)
    .find((choice) => choice != null);
  return lastChoice ?? true;
}

/** The line on the Gym screen. */
export function lightWeekText(days: FreeTrainingDay[], today: string): string | null {
  const week = planWeeks(days, today).pop();
  if (week == null) return null;
  if (week.light) return "Semana liviana: 2 series en vez de 3, sin subir";
  if (week.streak >= WEEKS_FOR_LIGHT) return "La semana que viene es liviana";
  return `${week.streak} de ${WEEKS_FOR_LIGHT} semanas para la liviana`;
}
