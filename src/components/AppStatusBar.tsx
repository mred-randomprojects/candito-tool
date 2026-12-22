import { CloudOff, CloudUpload, Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

interface AppStatusBarProps {
  offline: boolean;
  /** Local changes that have not reached the cloud yet. */
  cloudPending: boolean;
  cloudSyncing: boolean;
  updateReady: boolean;
  onApplyUpdate: () => void;
  /** Keep clear of the bar at the bottom: the tabs, or a gym session's «Deshacer». */
  aboveBar: boolean;
}

// The status only informs, so taps go through it; the update button takes them.
const pillClass =
  "flex items-center gap-1.5 rounded-full border bg-card/95 px-3 py-1.5 text-xs shadow-lg backdrop-blur-sm";

/**
 * Quiet, bottom-of-screen status. It stays out of the way during a normal
 * session and only speaks up for the two things worth knowing mid-workout:
 * that training logged without a connection is safe, and that a new build is
 * ready when the lifter wants it.
 */
export function AppStatusBar({
  offline,
  cloudPending,
  cloudSyncing,
  updateReady,
  onApplyUpdate,
  aboveBar,
}: AppStatusBarProps) {
  const status = offline
    ? {
        icon: <CloudOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
        text: "Offline — saved on this device",
      }
    : cloudPending && cloudSyncing
      ? {
          icon: <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />,
          text: "Syncing your session…",
        }
      : cloudPending
        ? {
            icon: <CloudUpload className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            text: "Waiting to sync",
          }
        : null;

  if (status == null && !updateReady) return null;

  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 z-40 flex flex-col items-center gap-2 px-4",
        aboveBar
          ? "bottom-[calc(env(safe-area-inset-bottom)+4.25rem)]"
          : "bottom-[calc(env(safe-area-inset-bottom)+0.75rem)]",
      )}
    >
      {updateReady && (
        <button
          type="button"
          onClick={onApplyUpdate}
          className={cn(pillClass, "pointer-events-auto border-primary/40 bg-primary/15 text-primary")}
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" />
          <span>New version ready — tap to update</span>
        </button>
      )}
      {status != null && (
        <div className={cn(pillClass, "text-muted-foreground")}>
          {status.icon}
          <span>{status.text}</span>
        </div>
      )}
    </div>
  );
}
