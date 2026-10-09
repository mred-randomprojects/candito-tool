/** `date` (default: now) as YYYY-MM-DD in local time; `toISOString()` alone is UTC, a day ahead after 21:00 in Argentina. */
export function localDateString(date = new Date()): string {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 10);
}

/**
 * "Aug 3, 2026" for a YYYY-MM-DD calendar date, read as local midnight.
 * `new Date("YYYY-MM-DD")` is UTC midnight: the day before, in Argentina.
 */
export function formatCalendarDate(date: string): string {
  const parsed = new Date(date + "T00:00:00");
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatTrainingDate(date: string): string {
  const parsed = new Date(date + "T00:00:00");
  if (Number.isNaN(parsed.getTime())) return date;
  const day = String(parsed.getDate()).padStart(2, "0");
  const month = parsed.toLocaleString("en-US", { month: "short" });
  return `${day}/${month}/${parsed.getFullYear()}`;
}
