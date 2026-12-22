import { useEffect, useRef } from "react";

/**
 * Runs `flush` when the app goes to the background or closes: the last moment
 * a phone reliably gives a page to save what is still being typed.
 */
export function useFlushOnHide(flush: () => void): void {
  const latest = useRef(flush);
  useEffect(() => {
    latest.current = flush;
  });
  useEffect(() => {
    const run = () => latest.current();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") run();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", run);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", run);
    };
  }, []);
}
