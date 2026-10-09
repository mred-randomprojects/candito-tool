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
import { mergeForCloudSave } from "./cloudMerge";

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

export async function saveCloudData(uid: string, data: AppData): Promise<AppData> {
  const ref = userDocRef(uid);

  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    const cloudData = snap.exists() ? appDataFromRaw(snap.data()) : null;
    const merged = mergeForCloudSave(data, cloudData);
    transaction.set(ref, payloadFromAppData(merged));
    return merged;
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
