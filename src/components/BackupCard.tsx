import { useRef, useState, type ChangeEvent } from "react";
import { Download, Upload } from "lucide-react";
import type { AppData } from "../types";
import {
  BackupFormatError,
  backupFileName,
  describeRestore,
  nothingToRestore,
  parseBackup,
  restoreFromBackup,
  serializeBackup,
  type ParsedBackup,
  type RestoreSummary,
} from "../backup";
import { downloadTextFile } from "../download";
import type { SafetyCopy } from "../storage";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

/** Bigger than any real backup by far; a file this size is not one. */
const MAX_BACKUP_BYTES = 20 * 1024 * 1024;

export interface RestoreOutcome {
  restored: RestoreSummary;
  /** False when this device's storage refused the restored data. */
  saved: boolean;
}

interface BackupCardProps {
  appData: AppData;
  safetyCopy: SafetyCopy | null;
  /** Restores `backup` into the app's current data (see restoreFromBackup). */
  onRestore: (backup: AppData) => RestoreOutcome;
}

interface PendingRestore {
  fileName: string;
  backup: ParsedBackup;
  preview: RestoreSummary;
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export function BackupCard({ appData, safetyCopy, onRestore }: BackupCardProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingRestore | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  function downloadBackup() {
    const now = new Date();
    downloadTextFile(backupFileName(now), serializeBackup(appData, now.toISOString()));
    setMessage({ error: false, text: "Backup downloaded. Keep it somewhere other than this device." });
  }

  function downloadSafetyCopy() {
    if (safetyCopy == null) return;
    const savedAt = new Date(safetyCopy.savedAt);
    downloadTextFile(
      backupFileName(Number.isNaN(savedAt.getTime()) ? new Date() : savedAt).replace(
        "candito-backup",
        "candito-safety-copy",
      ),
      serializeBackup(safetyCopy.data, safetyCopy.savedAt),
    );
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file == null) return;
    setPending(null);
    setMessage(null);
    if (file.size > MAX_BACKUP_BYTES) {
      setMessage({ error: true, text: "This file is too big to be a Candito backup." });
      return;
    }
    try {
      const backup = parseBackup(await file.text());
      const { restored } = restoreFromBackup(appData, backup.data, {
        now: new Date().toISOString(),
      });
      setPending({ fileName: file.name, backup, preview: restored });
    } catch (error: unknown) {
      setMessage({
        error: true,
        text:
          error instanceof BackupFormatError
            ? error.message
            : "Could not read this file.",
      });
    }
  }

  function confirmRestore() {
    if (pending == null) return;
    const outcome = onRestore(pending.backup.data);
    setPending(null);
    if (!outcome.saved) {
      setMessage({
        error: true,
        text: "This device's storage is full, so nothing was restored. Free some space and try again.",
      });
      return;
    }
    setMessage({
      error: false,
      text: nothingToRestore(outcome.restored)
        ? "Everything in that file was already here."
        : `Restored ${describeRestore(outcome.restored)}. It syncs to your other devices like any change.`,
    });
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Backup</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Everything in this app as one file. A restore brings back what is
          missing here, deleted cycles included, and never removes anything.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="outline" className="gap-2" onClick={downloadBackup}>
            <Download className="h-4 w-4" />
            Download backup
          </Button>
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => fileInput.current?.click()}
          >
            <Upload className="h-4 w-4" />
            Restore from a file
          </Button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(event) => void readFile(event)}
        />
        {safetyCopy != null && (
          <Button
            variant="ghost"
            size="sm"
            className="h-auto w-full gap-2 whitespace-normal py-2"
            onClick={downloadSafetyCopy}
          >
            <Download className="h-4 w-4 shrink-0" />
            Download the safety copy from {formatWhen(safetyCopy.savedAt)}
          </Button>
        )}
        {pending != null && (
          <div className="space-y-2 rounded-lg border bg-secondary/40 p-3 text-sm">
            <p className="break-words font-medium">
              {pending.fileName}
              {pending.backup.exportedAt != null && (
                <span className="font-normal text-muted-foreground">
                  {" "}· made {formatWhen(pending.backup.exportedAt)}
                </span>
              )}
            </p>
            {nothingToRestore(pending.preview) ? (
              <>
                <p className="text-muted-foreground">Everything in this file is already here.</p>
                <Button size="sm" variant="outline" onClick={() => setPending(null)}>
                  OK
                </Button>
              </>
            ) : (
              <>
                <p className="text-muted-foreground">
                  Restoring brings back {describeRestore(pending.preview)}.
                  Nothing on this device is removed.
                </p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={confirmRestore}>
                    Restore
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setPending(null)}>
                    Cancel
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
        {message != null && (
          <p
            role="status"
            className={message.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
          >
            {message.text}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
