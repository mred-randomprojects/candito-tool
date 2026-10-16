import type { AppData } from "./types";
import { canonicalJson } from "./canonicalJson";
import { mergeForCloudSave } from "./cloudMerge";
import { mergeAppData } from "./mergeAppData";

/*
 * The sync engine's decisions, kept pure so they can be tested.
 *
 * Every cloud save writes `updatedAt: serverTimestamp()`, so every write is a
 * new document version and fires the realtime listener on every open device.
 * A save must therefore only happen when it carries something the cloud does
 * not have yet; otherwise each snapshot answers itself with another save and
 * the devices write to Firestore in a loop for as long as they stay open.
 *
 * "Something new" is decided on content, not on `JSON.stringify` text:
 * Firestore returns map keys in no fixed order, so the same data read twice
 * can serialize differently. And the comparison is against the cloud copy put
 * through the same merge, so a normalization the merge applies on its own
 * (default exercises, sorting) never counts as news.
 */

export interface CloudSavePlan {
  /** What the cloud holds after this save. */
  merged: AppData;
  /** False when the cloud already holds `merged`: nothing is written. */
  write: boolean;
}

/** Runs inside the save transaction, with `cloud` as just read (null: no document yet). */
export function planCloudSave(local: AppData, cloud: AppData | null): CloudSavePlan {
  const merged = mergeForCloudSave(local, cloud);
  if (cloud == null) return { merged, write: true };
  const cloudAsMerged = mergeForCloudSave(cloud, cloud);
  return { merged, write: canonicalJson(merged) !== canonicalJson(cloudAsMerged) };
}

/**
 * The cloud document as this device would hold it after a merge, as
 * canonical JSON: data equal to it has nothing to upload.
 */
export function cloudContentJson(cloud: AppData): string {
  return canonicalJson(mergeAppData(cloud, cloud, "cloud"));
}

export interface CloudSnapshotPlan {
  /** This device's data with the snapshot merged in (the cloud wins ties). */
  merged: AppData;
  /** The merge changed this device's data, so it must be saved and shown. */
  applyLocally: boolean;
  /** This device holds something the cloud lacks, so it must be uploaded. */
  upload: boolean;
  /** `cloudContentJson(cloud)`. */
  cloudJson: string;
}

/** What to do with a realtime snapshot of the cloud document. */
export function planCloudSnapshot(local: AppData, cloud: AppData): CloudSnapshotPlan {
  const merged = mergeAppData(local, cloud, "cloud");
  const mergedJson = canonicalJson(merged);
  const cloudJson = cloudContentJson(cloud);
  return {
    merged,
    applyLocally: mergedJson !== canonicalJson(local),
    upload: mergedJson !== cloudJson,
    cloudJson,
  };
}
