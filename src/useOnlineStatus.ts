import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * Whether the browser thinks it has a connection.
 *
 * `navigator.onLine` only reports whether a network interface is up, so it can
 * read true on gym wi-fi that goes nowhere. It is a cheap way to skip doomed
 * requests, never a guarantee — the sync engine still has to handle a save
 * failing while "online".
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
