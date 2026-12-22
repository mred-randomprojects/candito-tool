import { useEffect, useState, useSyncExternalStore } from "react";
import { beepAtTime, cancelBeep, expectBeepAt } from "./restBeep";

/**
 * The rest between sets. It lives outside the screens and in localStorage, not
 * in the session screen's state: going to another screen, or iPhone closing the
 * app in the background, used to lose it. Only on this device, never synced.
 */
export interface Rest {
  dayId: string;
  slotId: string;
  /** Wall-clock time (ms) the rest ends. */
  endsAt: number;
}

export const REST_KEY = "candito-rest";
/** A rest that ended longer ago than this is no longer news when the app opens. */
export const REST_STALE_MS = 10 * 60_000;

export function parseRest(raw: string | null, now: number): Rest | null {
  if (raw == null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  if (!("dayId" in value) || !("slotId" in value) || !("endsAt" in value)) return null;
  const { dayId, slotId, endsAt } = value;
  if (typeof dayId !== "string" || typeof slotId !== "string" || typeof endsAt !== "number") return null;
  return now - endsAt > REST_STALE_MS ? null : { dayId, slotId, endsAt };
}

function load(): Rest | null {
  try {
    return parseRest(localStorage.getItem(REST_KEY), Date.now());
  } catch {
    return null;
  }
}

let rest: Rest | null = load();
if (rest != null) expectBeepAt(rest.endsAt);
const listeners = new Set<() => void>();

function set(next: Rest | null): void {
  rest = next;
  try {
    if (next == null) localStorage.removeItem(REST_KEY);
    else localStorage.setItem(REST_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the timer still runs while the app is open.
  }
  listeners.forEach((listener) => listener());
}

/** Starts the rest after a set. Call it from the tap: that is what lets the beep sound on iPhone. */
export function startRest(dayId: string, slotId: string, seconds: number): void {
  const endsAt = Date.now() + seconds * 1000;
  beepAtTime(endsAt);
  set({ dayId, slotId, endsAt });
}

export function stopRest(): void {
  cancelBeep();
  if (rest != null) set(null);
}

/** Drops the rest of a training that was deleted. */
export function stopRestOf(dayId: string): void {
  if (rest?.dayId === dayId) stopRest();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Seconds left of this exercise's rest; 0 once it is over, null when there is none. */
export function useRestRemaining(dayId: string, slotId: string): number | null {
  const current = useSyncExternalStore(subscribe, () => rest, () => null);
  const endsAt = current != null && current.dayId === dayId && current.slotId === slotId ? current.endsAt : null;
  const [, tick] = useState(0);
  useEffect(() => {
    if (endsAt == null) return;
    const refresh = () => tick((count) => count + 1);
    const id = window.setInterval(() => {
      refresh();
      if (Date.now() >= endsAt) window.clearInterval(id);
    }, 500);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [endsAt]);
  return endsAt == null ? null : Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
}
