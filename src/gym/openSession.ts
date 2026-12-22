import type { FreeTrainingDay } from "../types";
import { openGymDay } from "./gymSession";

/**
 * Which session was on screen, so the app opens back on it. iPhone closes
 * home-screen apps in the background whenever it needs the memory, and always
 * reopens them at the start page.
 */
export const OPEN_SESSION_KEY = "candito-open-session";

export function rememberOpenSession(dayId: string | null): void {
  try {
    if (dayId == null) localStorage.removeItem(OPEN_SESSION_KEY);
    else localStorage.setItem(OPEN_SESSION_KEY, dayId);
  } catch {
    // Only a convenience: without it the app opens on the Gym screen.
  }
}

/** Where the app opens: today's unfinished session if it was on screen when the app closed, or the Gym screen. */
export function launchPath(days: FreeTrainingDay[], today: string): string {
  let remembered: string | null = null;
  try {
    remembered = localStorage.getItem(OPEN_SESSION_KEY);
  } catch {
    // Storage blocked: open on the Gym screen.
  }
  const open = openGymDay(days, today);
  return open != null && open.id === remembered ? `/gym/${open.id}` : "/gym";
}
