import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "./firebase";
import type { AppData } from "./types";
import { appDataFromRaw } from "./appDataShape";
import { payloadFromAppData } from "./cloudPayload";
import { planCloudSave } from "./cloudSyncPlan";

function userDocRef(uid: string) {
  return doc(db, "users", uid, "data", "appData");
}

export async function loadCloudData(uid: string): Promise<AppData | null> {
  const snap = await getDoc(userDocRef(uid));
  if (!snap.exists()) return null;
  const raw = snap.data();
  if (raw == null) return null;
  return appDataFromRaw(raw);
}

/**
 * Merges `data` into the cloud document and returns what the cloud then
 * holds. When the merge adds nothing, nothing is written: a write is a new
 * document version, which wakes the listener on every device.
 */
export async function saveCloudData(uid: string, data: AppData): Promise<AppData> {
  const ref = userDocRef(uid);

  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    const cloudData = snap.exists() ? appDataFromRaw(snap.data()) : null;
    const plan = planCloudSave(data, cloudData);
    if (plan.write) {
      transaction.set(ref, payloadFromAppData(plan.merged));
    }
    return plan.merged;
  });
}

export function subscribeCloudData(
  uid: string,
  onData: (data: AppData | null) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    userDocRef(uid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(appDataFromRaw(snap.data()));
    },
    onError,
  );
}
