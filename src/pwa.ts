import { useSyncExternalStore } from "react";
import { registerSW } from "virtual:pwa-register";

/**
 * Service worker registration.
 *
 * The worker precaches the whole app shell, which is what makes the tracker
 * open at all in a gym with no signal. Updates are deliberately *not* applied
 * automatically: a surprise reload mid-set is worse than running yesterday's
 * build for one more session, so a new version waits behind a prompt.
 */

let needRefresh = false;
const listeners = new Set<() => void>();

function setNeedRefresh(): void {
  needRefresh = true;
  listeners.forEach((listener) => listener());
}

const updateServiceWorker = registerSW({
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
  void updateServiceWorker(true);
}
