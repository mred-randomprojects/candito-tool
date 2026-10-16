import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { User } from "firebase/auth";
import type { AppData } from "./types";
import { loadCloudData, saveCloudData, subscribeCloudData } from "./cloudStorage";
import { mergeAppData } from "./mergeAppData";
import { canonicalJson, sameContent } from "./canonicalJson";
import { cloudContentJson, planCloudSnapshot } from "./cloudSyncPlan";
import { documentTooLargeMessage, isDocumentTooLargeError } from "./cloudDocSize";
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
  /** Approximate size of the cloud document after the last save, if any. */
  cloudDocBytes: number | null;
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
  const [cloudDocBytes, setCloudDocBytes] = useState<number | null>(null);
  const cloudSaveInFlight = useRef(false);
  const pendingCloudSave = useRef<AppData | null>(null);
  const cloudPendingRef = useRef(false);
  /**
   * `cloudContentJson` of the cloud document as last read or written, null
   * until the first read (or while there is no document). Data equal to it
   * has nothing to upload, so it is not sent: every write is a new document
   * version, and sending unchanged data is what kept the devices writing in a
   * loop.
   */
  const lastCloudJson = useRef<string | null>(null);

  const alreadyInCloud = useCallback(
    (data: AppData) =>
      lastCloudJson.current != null && canonicalJson(data) === lastCloudJson.current,
    [],
  );

  const setCloudPending = useCallback((value: boolean) => {
    cloudPendingRef.current = value;
    setCloudPendingState(value);
  }, []);

  const flushCloudSave = useCallback(
    (uid: string, dataToSave: AppData) => {
      cloudSaveInFlight.current = true;
      setCloudSyncing(true);
      withTimeout(saveCloudData(uid, dataToSave), SAVE_TIMEOUT_MS)
        .then(({ data: savedData, bytes }) => {
          setCloudError(null);
          setCloudDocBytes(bytes);
          lastCloudJson.current = canonicalJson(savedData);
          // Something newer is already queued; it owns the pending flag.
          if (pendingCloudSave.current != null) return;
          setCloudPending(false);
          if (!sameContent(appDataRef.current, savedData)) {
            saveAndApplyAppData(savedData);
          }
        })
        .catch((err: unknown) => {
          setCloudPending(true);
          if (isDocumentTooLargeError(err)) {
            // Retrying cannot help: it fails the same way until data is removed.
            console.error("[cloud-sync] save refused, document too large:", err);
            setCloudError(documentTooLargeMessage(err));
            return;
          }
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
          if (queued != null && navigator.onLine && !alreadyInCloud(queued)) {
            flushCloudSave(uid, queued);
          } else {
            if (queued != null) setCloudPending(!navigator.onLine);
            cloudSaveInFlight.current = false;
            setCloudSyncing(false);
          }
        });
    },
    [appDataRef, saveAndApplyAppData, setCloudPending, alreadyInCloud],
  );

  /**
   * Sends `dataToSave` unless the cloud already holds it. `force` sends it
   * anyway: "Sync now" is also a way to pull the cloud's latest, and a save
   * that has nothing new to write only reads.
   */
  const queueCloudSave = useCallback(
    (dataToSave: AppData, force = false) => {
      if (user == null) return;
      if (!cloudSavesEnabled || !navigator.onLine) {
        // Hold it locally; the reconnect handler picks it up from appDataRef.
        setCloudPending(true);
        return;
      }
      if (cloudSaveInFlight.current) {
        pendingCloudSave.current = dataToSave;
      } else if (!force && alreadyInCloud(dataToSave)) {
        setCloudPending(false);
      } else {
        flushCloudSave(user.uid, dataToSave);
      }
    },
    [user, cloudSavesEnabled, flushCloudSave, setCloudPending, alreadyInCloud],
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
    const syncStartJson = canonicalJson(appDataRef.current);
    setCloudSynced(false);
    setCloudSavesEnabled(false);
    setCloudSyncing(true);
    setCloudError(null);

    loadCloudData(user.uid)
      .then((cloudData) => {
        if (cancelled) return;
        const local = appDataRef.current;
        const localChangedDuringSync =
          canonicalJson(local) !== syncStartJson;
        lastCloudJson.current =
          cloudData != null ? cloudContentJson(cloudData) : null;
        const merged = cloudData != null
          ? mergeAppData(
              local,
              cloudData,
              localChangedDuringSync ? "local" : "cloud",
            )
          : local;
        if (!sameContent(local, merged)) {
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
        if (applyingCloudUpdate) return;
        if (cloudData == null) {
          // No document (deleted from the console, or not written yet): write
          // it again from this device.
          lastCloudJson.current = null;
          if (cloudSavesEnabled) queueCloudSave(appDataRef.current);
          return;
        }

        const plan = planCloudSnapshot(appDataRef.current, cloudData);
        lastCloudJson.current = plan.cloudJson;

        if (plan.applyLocally) {
          applyingCloudUpdate = true;
          try {
            saveAndApplyAppData(plan.merged);
          } finally {
            applyingCloudUpdate = false;
          }
        }

        // Only what the cloud lacks goes back up. Answering every snapshot
        // with a save made each save's own snapshot trigger the next one.
        if (cloudSavesEnabled && plan.upload) {
          queueCloudSave(plan.merged);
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
    queueCloudSave(appData, true);
  }, [appData, cloudSavesEnabled, queueCloudSave, setCloudPending]);

  const dismissCloudError = useCallback(() => {
    setCloudError(null);
  }, []);

  return {
    cloudError,
    dismissCloudError,
    cloudSyncing,
    cloudPending,
    cloudDocBytes,
    forceCloudSync,
  };
}
