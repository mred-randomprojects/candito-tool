import { useSyncExternalStore } from "react";
import { registerSW } from "virtual:pwa-register";
import { isMidWorkoutHash } from "./midWorkout";

/**
 * Service worker registration.
 *
 * The worker precaches the whole app shell, which is what makes the tracker
 * open at all in a gym with no signal.
 *
 * A new build reloads the page as soon as one is ready, *unless* a workout or
 * a free-training day is open — losing your place mid-set (or mid-sentence in
 * the text log) is the one moment a reload is unwelcome. There the update
 * waits behind a prompt. Leaving it entirely to a prompt was worse: a fix that
 * only lands if you notice a pill is not a fix.
 */

let needRefresh = false;
const listeners = new Set<() => void>();
let applyUpdate: ((reloadPage?: boolean) => Promise<void>) | null = null;

function isMidWorkout(): boolean {
  return isMidWorkoutHash(window.location.hash);
}

function setNeedRefresh(): void {
  if (!isMidWorkout() && applyUpdate != null) {
    void applyUpdate(true);
    return;
  }
  needRefresh = true;
  listeners.forEach((listener) => listener());
}

applyUpdate = registerSW({
  immediate: true,
  onNeedRefresh: setNeedRefresh,
  onRegisteredSW(_swUrl, registration) {
    if (registration == null) return;
    // Phones keep this tab alive for days; look for a new build whenever the
    // app comes back to the foreground or the network returns.
    const checkForUpdate = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      void registration.update();
    };
    document.addEventListener("visibilitychange", checkForUpdate);
    window.addEventListener("online", checkForUpdate);
  },
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppUpdateReady(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => needRefresh,
    () => false,
  );
}

/** Activates the waiting worker and reloads onto the new build. */
export function applyAppUpdate(): void {
  void applyUpdate?.(true);
}
