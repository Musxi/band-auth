import { useEffect, useRef, useState } from "react";

export type SignInModalMotion =
  | "fade-scale"
  | "slide-up"
  | "spring-scale"
  | "fade"
  | "auto"
  | "none";

export type ResolvedModalMotion = "fade-scale" | "slide-up" | "spring-scale" | "fade" | "none";

export type ModalPresenceState = "open" | "closed";

const MODAL_EXIT_MS: Record<Exclude<ResolvedModalMotion, "none">, number> = {
  "fade-scale": 260,
  "slide-up": 280,
  "spring-scale": 260,
  fade: 260,
};

function matchMedia(query: string): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia(query);
}

export function resolveModalMotionPreset(motion: SignInModalMotion, narrowViewport: boolean): ResolvedModalMotion {
  if (motion === "auto") return narrowViewport ? "slide-up" : "fade-scale";
  return motion;
}

export function resolveModalExitFallbackMs(motion: SignInModalMotion, narrowViewport: boolean): number {
  const preset = resolveModalMotionPreset(motion, narrowViewport);
  return preset === "none" ? 0 : MODAL_EXIT_MS[preset];
}

export function isNarrowModalViewport(): boolean {
  const mql = matchMedia("(max-width: 640px)");
  if (mql) return mql.matches;
  return typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth <= 640;
}

export function usePrefersReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => matchMedia(query)?.matches ?? false);

  useEffect(() => {
    const mql = matchMedia(query);
    if (!mql) return;
    const onChange = () => setReduced(mql.matches);
    onChange();
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, []);

  return reduced;
}

export interface UseModalPresenceOptions {
  open: boolean;
  reducedMotion: boolean;
  exitFallbackMs: number;
}

export interface ModalPresenceResult {
  present: boolean;
  state: ModalPresenceState;
  finishExit: () => void;
}

export function useModalPresence({
  open,
  reducedMotion,
  exitFallbackMs,
}: UseModalPresenceOptions): ModalPresenceResult {
  const [present, setPresent] = useState(open);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTimer = () => {
    clearTimeout(timerRef.current ?? undefined);
    timerRef.current = null;
  };
  const finishExit = () => {
    stopTimer();
    setPresent(false);
  };

  useEffect(() => {
    if (open) {
      stopTimer();
      setPresent(true);
    } else if (present) {
      if (reducedMotion || exitFallbackMs <= 0) finishExit();
      else timerRef.current = setTimeout(() => setPresent(false), exitFallbackMs);
    }
    return stopTimer;
  }, [open, reducedMotion, exitFallbackMs, present]);

  return { present, state: open ? "open" : "closed", finishExit };
}
