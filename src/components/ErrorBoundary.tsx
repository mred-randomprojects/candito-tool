import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { canditoRawData } from "../rawData";

interface Props {
  children: ReactNode;
  /** Optional custom screen; `reset` remounts the children. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
}
interface State {
  error: Error | null;
}

/** Keeps a render crash from blanking the whole app. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[error-boundary]", error, info.componentStack);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.reset);
    return (
      <div role="alert" style={{ padding: 24 }}>
        <p>Something went wrong.</p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

type CopyState = "idle" | "copied" | "failed";

/**
 * The installed app's way out of a crash that repeats on every launch: reload,
 * or take a copy of everything it has saved on this device before anything
 * else is tried. Plain elements only, so it renders even if a shared UI
 * component is what broke.
 */
export function CrashScreen({ error }: { error: Error }) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const [rawJson, setRawJson] = useState<string | null>(null);

  async function copyRawData() {
    const json = JSON.stringify(canditoRawData(), null, 2);
    try {
      await navigator.clipboard.writeText(json);
      setCopyState("copied");
    } catch {
      // No clipboard access: show the data so it can be selected by hand.
      setCopyState("failed");
      setRawJson(json);
    }
  }

  return (
    <div
      role="alert"
      className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center"
    >
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        The app crashed while drawing this screen. Your training data is still
        saved on this device. Reload to try again, or copy the raw data first
        to keep a copy of it.
      </p>
      <p className="max-w-sm break-words font-mono text-xs text-muted-foreground">
        {error.message}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Reload
        </button>
        <button
          type="button"
          onClick={() => void copyRawData()}
          className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium"
        >
          {copyState === "copied" ? "Copied" : "Copy raw data"}
        </button>
      </div>
      {copyState === "failed" && (
        <p className="text-xs text-muted-foreground">
          Couldn't reach the clipboard. Select the text below and copy it.
        </p>
      )}
      {rawJson !== null && (
        <textarea
          readOnly
          value={rawJson}
          rows={10}
          aria-label="Raw saved data"
          className="w-full max-w-lg rounded-lg border border-input bg-background p-2 font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  );
}
