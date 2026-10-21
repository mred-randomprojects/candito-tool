import type { AppData } from "./types";
import type { SafetyCopy } from "./storage";
import { detectDataLoss } from "./dataLoss";
import { restoreFromBackup } from "./backup";

/**
 * The safety copy to keep after a cloud merge turned `before` into `after`,
 * or null when the merge took nothing away (keep whatever copy there is).
 *
 * A copy already kept is never dropped for a newer one: the new copy holds
 * both, `before` plus whatever only the old copy has (put together the way a
 * restore does it, so it only adds). Keeping just the first copy lost
 * anything logged after it and removed by a second merge before the lifter
 * dealt with the first banner.
 */
export function safetyCopyAfterMerge(
  existing: SafetyCopy | null,
  before: AppData,
  after: AppData,
  now: string,
): SafetyCopy | null {
  if (detectDataLoss(before, after) == null) return null;
  if (existing == null) return { savedAt: now, data: before };
  return { savedAt: now, data: restoreFromBackup(before, existing.data, { now }).data };
}
