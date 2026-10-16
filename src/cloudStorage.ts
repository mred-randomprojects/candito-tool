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
import {
  CloudDocumentTooLargeError,
  FIRESTORE_DOC_LIMIT_BYTES,
  firestoreDocumentBytes,
} from "./cloudDocSize";

function userDocPath(uid: string): [string, string, string, string] {
  return ["users", uid, "data", "appData"];
}

function userDocRef(uid: string) {
  return doc(db, ...userDocPath(uid));
}

export interface CloudSaveResult {
  /** What the cloud holds after the save. */
  data: AppData;
  /** Its approximate stored size (Firestore's limit is 1 MiB). */
  bytes: number;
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
 * document version, which wakes the listener on every device. A document
 * over Firestore's size limit is refused here (CloudDocumentTooLargeError)
 * rather than sent to be rejected.
 */
export async function saveCloudData(uid: string, data: AppData): Promise<CloudSaveResult> {
  const ref = userDocRef(uid);

  return runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    const cloudData = snap.exists() ? appDataFromRaw(snap.data()) : null;
    const plan = planCloudSave(data, cloudData);
    const payload = payloadFromAppData(plan.merged);
    const bytes = firestoreDocumentBytes(payload, userDocPath(uid));
    if (plan.write) {
      if (bytes > FIRESTORE_DOC_LIMIT_BYTES) throw new CloudDocumentTooLargeError(bytes);
      transaction.set(ref, payload);
    }
    return { data: plan.merged, bytes };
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
