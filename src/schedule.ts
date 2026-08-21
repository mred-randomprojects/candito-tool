import type { CycleData, DateOverride, Program, WorkoutDay } from "./types";
import { localDateString } from "./trainingDate";

/**
 * Calendar helpers for the training schedule.
 *
 * Every workout day has a *base* date (cycle start + the day's offset) and an
 * *effective* date, which a per-day `dateOverride` can move. Date maths runs on
 * plain `yyyy-MM-dd` strings in UTC so a DST boundary can never shift a day.
 */

export function logKeyFor(weekIndex: number, dayIndex: number): string {
  return `w${weekIndex}-d${dayIndex}`;
}

const MS_PER_DAY = 86_400_000;

function utcTime(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function addDaysToDate(date: string, days: number): string {
  return new Date(utcTime(date) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcTime(to) - utcTime(from)) / MS_PER_DAY);
}

/** Where the day falls with no reschedule applied. */
export function baseDateForDay(startDate: string, dayOffset: number): string {
  return addDaysToDate(startDate, dayOffset);
}

export function effectiveDateForDay(
  cycle: CycleData,
  weekIndex: number,
  dayIndex: number,
  dayOffset: number,
): string {
  const override = cycle.dateOverrides?.[logKeyFor(weekIndex, dayIndex)];
  return override?.date ?? baseDateForDay(cycle.inputs.startDate, dayOffset);
}

export interface ScheduleEntry {
  weekIndex: number;
  dayIndex: number;
  weekNumber: number;
  key: string;
  day: WorkoutDay;
  /** Effective date — the override when set, otherwise the base date. */
  date: string;
  baseDate: string;
  completed: boolean;
}

/** Every workout day in program order (the order training happens in). */
export function buildSchedule(program: Program, cycle: CycleData): ScheduleEntry[] {
  const entries: ScheduleEntry[] = [];
  program.weeks.forEach((week, weekIndex) => {
    week.workoutDays.forEach((day, dayIndex) => {
      const key = logKeyFor(weekIndex, dayIndex);
      const baseDate = baseDateForDay(cycle.inputs.startDate, day.dayOffset);
      entries.push({
        weekIndex,
        dayIndex,
        weekNumber: week.weekNumber,
        key,
        day,
        baseDate,
        date: cycle.dateOverrides?.[key]?.date ?? baseDate,
        completed: cycle.workoutLogs[key]?.completed === true,
      });
    });
  });
  return entries;
}

export type ScheduleTargetKind = "today" | "next" | "last";

export interface ScheduleTarget {
  weekIndex: number;
  dayIndex: number;
  key: string;
  kind: ScheduleTargetKind;
}

/**
 * The day the lifter most likely wants when they open the cycle: one scheduled
 * for today, else the first one they still owe, else the final day of a
 * finished cycle.
 */
export function findTodayTarget(
  entries: ReadonlyArray<ScheduleEntry>,
  today: string = localDateString(),
): ScheduleTarget | null {
  if (entries.length === 0) return null;

  // A day already finished today is behind the lifter; look forward instead.
  const target = entries.find(
    (entry) => entry.date === today && !entry.completed,
  );
  if (target != null) {
    return {
      weekIndex: target.weekIndex,
      dayIndex: target.dayIndex,
      key: target.key,
      kind: "today",
    };
  }

  const firstOwed = entries.find((entry) => !entry.completed);
  if (firstOwed != null) {
    return {
      weekIndex: firstOwed.weekIndex,
      dayIndex: firstOwed.dayIndex,
      key: firstOwed.key,
      kind: "next",
    };
  }

  const last = entries[entries.length - 1];
  return {
    weekIndex: last.weekIndex,
    dayIndex: last.dayIndex,
    key: last.key,
    kind: "last",
  };
}

/** How many later days a cascading reschedule would move. */
export function countLaterUnfinishedDays(
  program: Program,
  cycle: CycleData,
  weekIndex: number,
  dayIndex: number,
): number {
  const entries = buildSchedule(program, cycle);
  const targetIndex = entries.findIndex(
    (entry) => entry.weekIndex === weekIndex && entry.dayIndex === dayIndex,
  );
  if (targetIndex < 0) return 0;
  return entries
    .slice(targetIndex + 1)
    .filter((entry) => !entry.completed).length;
}

function shiftReason(deltaDays: number, movedLabel: string): string {
  const signed = deltaDays > 0 ? `+${deltaDays}` : String(deltaDays);
  return `Shifted ${signed}d with ${movedLabel}`;
}

function labelForEntry(entry: ScheduleEntry, weekTitle: string): string {
  const dayName =
    entry.day.label ?? (entry.day.type === "lower" ? "Lower" : "Upper");
  return `${weekTitle} ${dayName}`;
}

/**
 * A reschedule as a set of override writes keyed by log key. `null` means
 * "clear the override" — used when a day lands back on its original date, so
 * moving a workout out and back leaves no stale reschedule markers behind.
 *
 * With `cascade`, every later unfinished day moves by the same number of days,
 * keeping the rest of the week's spacing intact (move Monday to Wednesday and
 * Tuesday's session becomes Thursday). Completed days keep the date they
 * actually happened on.
 */
export function planReschedule(
  program: Program,
  cycle: CycleData,
  weekIndex: number,
  dayIndex: number,
  newDate: string,
  reason: string,
  cascade: boolean,
): Record<string, DateOverride | null> {
  const entries = buildSchedule(program, cycle);
  const targetIndex = entries.findIndex(
    (entry) => entry.weekIndex === weekIndex && entry.dayIndex === dayIndex,
  );
  const key = logKeyFor(weekIndex, dayIndex);
  if (targetIndex < 0) {
    return { [key]: { date: newDate, reason } };
  }

  const target = entries[targetIndex];
  const deltaDays = daysBetween(target.date, newDate);
  const plan: Record<string, DateOverride | null> = {
    [key]:
      newDate === target.baseDate ? null : { date: newDate, reason },
  };

  if (!cascade || deltaDays === 0) return plan;

  const movedLabel = labelForEntry(
    target,
    program.weeks[weekIndex]?.title ?? `Week ${target.weekNumber}`,
  );
  for (const entry of entries.slice(targetIndex + 1)) {
    if (entry.completed) continue;
    const shiftedDate = addDaysToDate(entry.date, deltaDays);
    if (shiftedDate === entry.baseDate) {
      plan[entry.key] = null;
      continue;
    }
    // An existing override carries the lifter's own note; only days with no
    // reason of their own get the generated one.
    const existingReason = cycle.dateOverrides?.[entry.key]?.reason;
    plan[entry.key] = {
      date: shiftedDate,
      reason:
        existingReason != null && existingReason.trim().length > 0
          ? existingReason
          : shiftReason(deltaDays, movedLabel),
    };
  }

  return plan;
}
