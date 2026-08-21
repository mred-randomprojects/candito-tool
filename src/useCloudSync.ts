import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { User } from "firebase/auth";
import type { AppData } from "./types";
import { loadCloudData, saveCloudData, subscribeCloudData } from "./cloudStorage";
import { mergeAppData } from "./mergeAppData";
import { useOnlineStatus } from "./useOnlineStatus";

interface UseCloudSyncArgs {
  user: User | null;
  /** The current app data; changes to it are queued for cloud saves. */
  appData: AppData;
  /** Always-fresh reference to the latest app data, for async callbacks. */
  appDataRef: MutableRefObject<AppData>;
  /** Persists and applies merged data locally; false when storage is full. */
  saveAndApplyAppData: (next: AppData) => boolean;
}

export interface CloudSync {
  cloudError: string | null;
  dismissCloudError: () => void;
  cloudSyncing: boolean;
  /** Local changes that have not reached the cloud yet. */
  cloudPending: boolean;
  forceCloudSync: () => void;
}

/**
 * Firestore writes go through a transaction, which needs a live connection —
 * it is never queued the way a plain document write would be. If the save takes
 * this long we stop waiting, mark the data unsynced and retry later; a
 * transaction that lands afterwards is harmless because every save merges.
 */
const SAVE_TIMEOUT_MS = 25_000;

class CloudSaveTimeoutError extends Error {
  constructor() {
    super("Cloud save timed out");
    this.name = "CloudSaveTimeoutError";
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new CloudSaveTimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * The cloud sync engine: initial load-and-merge on sign-in, realtime
 * subscription merging, and debounced-by-in-flight uploads of local changes.
 * Saves stay disabled until the initial merge lands so a half-synced device
 * can never overwrite the cloud with less data than it holds.
 *
 * Losing the network is an ordinary state, not a failure: training keeps being
 * saved to localStorage, unsynced work is remembered, and the whole handshake
 * is retried when the connection comes back or the app returns to the
 * foreground. Nothing here should ever require a manual refresh to recover.
 */
export function useCloudSync({
  user,
  appData,
  appDataRef,
  saveAndApplyAppData,
}: UseCloudSyncArgs): CloudSync {
  const online = useOnlineStatus();
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudSynced, setCloudSynced] = useState(false);
  const [cloudSavesEnabled, setCloudSavesEnabled] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudPending, setCloudPendingState] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const cloudSaveInFlight = useRef(false);
  const pendingCloudSave = useRef<AppData | null>(null);
  const cloudPendingRef = useRef(false);

  const setCloudPending = useCallback((value: boolean) => {
    cloudPendingRef.current = value;
    setCloudPendingState(value);
  }, []);

  const flushCloudSave = useCallback(
    (uid: string, dataToSave: AppData) => {
      cloudSaveInFlight.current = true;
      setCloudSyncing(true);
      withTimeout(saveCloudData(uid, dataToSave), SAVE_TIMEOUT_MS)
        .then((savedData) => {
          setCloudError(null);
          // Something newer is already queued; it owns the pending flag.
          if (pendingCloudSave.current != null) return;
          setCloudPending(false);
          if (JSON.stringify(appDataRef.current) !== JSON.stringify(savedData)) {
            saveAndApplyAppData(savedData);
          }
        })
        .catch((err: unknown) => {
          setCloudPending(true);
          if (!navigator.onLine) {
            // Expected in the gym; local data is intact and the reconnect
            // handler will push it.
            return;
          }
          console.error("[cloud-sync] save failed:", err);
          setCloudError(
            "Cloud sync failed. Your training is saved on this device and will sync when the connection is back.",
          );
        })
        .finally(() => {
          const queued = pendingCloudSave.current;
          pendingCloudSave.current = null;
          if (queued != null && navigator.onLine) {
            flushCloudSave(uid, queued);
          } else {
            if (queued != null) setCloudPending(true);
            cloudSaveInFlight.current = false;
            setCloudSyncing(false);
          }
        });
    },
    [appDataRef, saveAndApplyAppData, setCloudPending],
  );

  const queueCloudSave = useCallback(
    (dataToSave: AppData) => {
      if (user == null) return;
      if (!cloudSavesEnabled || !navigator.onLine) {
        // Hold it locally; the reconnect handler picks it up from appDataRef.
        setCloudPending(true);
        return;
      }
      if (cloudSaveInFlight.current) {
        pendingCloudSave.current = dataToSave;
      } else {
        flushCloudSave(user.uid, dataToSave);
      }
    },
    [user, cloudSavesEnabled, flushCloudSave, setCloudPending],
  );

  useEffect(() => {
    if (user == null) return;

    if (!navigator.onLine) {
      // Don't burn a doomed request; wait for the network to come back.
      setCloudSynced(false);
      setCloudSavesEnabled(false);
      setCloudSyncing(false);
      return;
    }

    let cancelled = false;
    const syncStartJson = JSON.stringify(appDataRef.current);
    setCloudSynced(false);
    setCloudSavesEnabled(false);
    setCloudSyncing(true);
    setCloudError(null);

    loadCloudData(user.uid)
      .then((cloudData) => {
        if (cancelled) return;
        const local = appDataRef.current;
        const localChangedDuringSync =
          JSON.stringify(local) !== syncStartJson;
        const merged = cloudData != null
          ? mergeAppData(
              local,
              cloudData,
              localChangedDuringSync ? "local" : "cloud",
            )
          : local;
        if (JSON.stringify(local) !== JSON.stringify(merged)) {
          const saved = saveAndApplyAppData(merged);
          if (!saved) {
            setCloudSavesEnabled(false);
            setCloudSynced(true);
            return;
          }
        }
        if (!cancelled) {
          setCloudSavesEnabled(true);
          setCloudSynced(true);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Stay unsynced so the reconnect handler retries the whole handshake.
        setCloudSavesEnabled(false);
        setCloudSynced(false);
        if (navigator.onLine) {
          console.error("[cloud-sync] initial sync failed:", err);
          setCloudError(
            "Could not reach the cloud. Showing data saved on this device; syncing will retry automatically.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCloudSyncing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user, retryToken, appDataRef, saveAndApplyAppData]);

  // Redo the handshake if it never landed, otherwise push whatever was logged
  // while the connection was gone.
  const retrySync = useCallback(() => {
    if (!navigator.onLine) return;
    if (!cloudSavesEnabled) {
      setRetryToken((token) => token + 1);
    } else if (cloudPendingRef.current) {
      queueCloudSave(appDataRef.current);
    }
  }, [cloudSavesEnabled, queueCloudSave, appDataRef]);

  // The connection coming back is the main trigger.
  const wasOnline = useRef(online);
  useEffect(() => {
    const reconnected = online && !wasOnline.current;
    wasOnline.current = online;
    if (user == null || !reconnected) return;
    retrySync();
  }, [online, user, retrySync]);

  // `navigator.onLine` can sit at true on a network that goes nowhere, so also
  // retry whenever the app is brought back to the foreground.
  useEffect(() => {
    if (user == null) return;

    function retryOnForeground() {
      if (document.visibilityState !== "visible") return;
      retrySync();
    }

    document.addEventListener("visibilitychange", retryOnForeground);
    return () =>
      document.removeEventListener("visibilitychange", retryOnForeground);
  }, [user, retrySync]);

  useEffect(() => {
    if (user == null || !cloudSynced) return;

    let applyingCloudUpdate = false;
    const unsubscribe = subscribeCloudData(
      user.uid,
      (cloudData) => {
        if (cloudData == null || applyingCloudUpdate) return;

        const local = appDataRef.current;
        const merged = mergeAppData(local, cloudData, "cloud");
        const localJson = JSON.stringify(local);
        const mergedJson = JSON.stringify(merged);
        if (localJson === mergedJson) return;

        applyingCloudUpdate = true;
        try {
          saveAndApplyAppData(merged);
        } finally {
          applyingCloudUpdate = false;
        }

        if (cloudSavesEnabled) {
          queueCloudSave(merged);
        }
      },
      (err: unknown) => {
        if (!navigator.onLine) return;
        console.error("[cloud-sync] realtime sync failed:", err);
        setCloudError("Realtime cloud sync failed. It will retry automatically.");
      },
    );

    return unsubscribe;
  }, [user, cloudSynced, cloudSavesEnabled, queueCloudSave, saveAndApplyAppData, appDataRef]);

  useEffect(() => {
    if (user == null || !cloudSynced || !cloudSavesEnabled) return;
    queueCloudSave(appData);
  }, [user, cloudSynced, cloudSavesEnabled, appData, queueCloudSave]);

  const forceCloudSync = useCallback(() => {
    if (!cloudSavesEnabled) {
      // Never synced (or the handshake failed) — start it over.
      setRetryToken((token) => token + 1);
      setCloudPending(true);
      return;
    }
    queueCloudSave(appData);
  }, [appData, cloudSavesEnabled, queueCloudSave, setCloudPending]);

  const dismissCloudError = useCallback(() => {
    setCloudError(null);
  }, []);

  return {
    cloudError,
    dismissCloudError,
    cloudSyncing,
    cloudPending,
    forceCloudSync,
  };
}
