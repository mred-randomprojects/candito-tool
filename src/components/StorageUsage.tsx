import {
  ORIGIN_QUOTA_BYTES,
  formatBytes,
  isCanditoKey,
  storageSpaceMessage,
  storageUsage,
} from "../storage";
import { Progress } from "./ui/progress";

/**
 * localStorage is one ~5 MB pool for every app on mred-randomprojects.github.io,
 * so the meter shows Candito's share next to everybody else's.
 */
export function StorageUsage() {
  const usage = storageUsage(isCanditoKey);
  const total = usage.mine + usage.others;
  const percentage = Math.min((total / ORIGIN_QUOTA_BYTES) * 100, 100);
  const isNearFull = percentage > 80;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Local storage (shared by this site)</span>
        <span>
          {formatBytes(total)} / {formatBytes(ORIGIN_QUOTA_BYTES)}
        </span>
      </div>
      <Progress
        value={percentage}
        className={isNearFull ? "[&>div]:bg-destructive" : ""}
      />
      <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span>Candito: {formatBytes(usage.mine)}</span>
        <span>Other apps on this site: {formatBytes(usage.others)}</span>
      </div>
      {isNearFull && (
        <p className="text-[10px] text-destructive">
          {storageSpaceMessage("almost-full", usage)}
        </p>
      )}
    </div>
  );
}
