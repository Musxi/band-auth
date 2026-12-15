/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useRef, useState, type JSX } from "react";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, type BandAuthClassNames } from "../class-names.js";

const SCRIPT_ID = "band-auth-turnstile-script";
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOAD_TIMEOUT_MS = 12000;

interface TurnstileWindowApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  remove?: (widgetId: string) => void;
  reset?: (widgetId: string) => void;
}

type TurnstilePhase = "loading" | "ready" | "timeout" | "error";

export interface TurnstileSlotProps {
  onToken: (token: string) => void;
  onExpire?: () => void;
  resetSignal?: number;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * Cloudflare Turnstile 人机验证插槽：当池启用 captcha 且下发 siteKey 时自动挂载。
 * 脚本加载失败、渲染异常或超时会展示可操作的错误提示与重试入口，绝不绕过验证。
 */
export function TurnstileSlot({ onToken, onExpire, resetSignal, className }: TurnstileSlotProps): JSX.Element | null {
  const { localization } = useBandAuth();
  const capabilities = useCapabilities();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onExpireRef = useRef(onExpire);
  onTokenRef.current = onToken;
  onExpireRef.current = onExpire;
  const [phase, setPhase] = useState<TurnstilePhase>("loading");
  const [retryNonce, setRetryNonce] = useState(0);
  const resetSignalRef = useRef(resetSignal);

  useEffect(() => {
    if (!capabilities.captcha || !capabilities.turnstileSiteKey || typeof window === "undefined") return;
    const siteKey = capabilities.turnstileSiteKey;
    const win = window as unknown as { turnstile?: TurnstileWindowApi };
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let script: HTMLScriptElement | null = null;

    const stop = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const fail = (reason: "timeout" | "error") => {
      if (!active) return;
      stop();
      setPhase(reason);
      onExpireRef.current?.();
      if (!win.turnstile && script) {
        script.dataset.bandAuthFailed = "1";
        script.remove();
      }
    };
    const mountWidget = () => {
      if (!active || !containerRef.current || !win.turnstile || widgetIdRef.current) return;
      try {
        widgetIdRef.current = win.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          callback: (token) => {
            if (!active) return;
            stop();
            setPhase("ready");
            onTokenRef.current(token);
          },
          "expired-callback": () => {
            if (active) onExpireRef.current?.();
          },
          "error-callback": () => {
            if (active) fail("error");
          },
        });
        stop();
        setPhase("ready");
      } catch {
        fail("error");
      }
    };

    setPhase("loading");
    timer = setTimeout(() => fail("timeout"), LOAD_TIMEOUT_MS);
    if (win.turnstile) {
      mountWidget();
    } else {
      script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
      if (script?.dataset.bandAuthFailed === "1") {
        script.remove();
        script = null;
      }
      if (!script) {
        script = document.createElement("script");
        script.id = SCRIPT_ID;
        script.src = SCRIPT_SRC;
        script.async = script.defer = true;
        script.onerror = () => fail("error");
        document.head.appendChild(script);
      }
      script.addEventListener("load", mountWidget);
    }

    return () => {
      active = false;
      stop();
      script?.removeEventListener("load", mountWidget);
      if (script) script.onerror = null;
      if (widgetIdRef.current && win.turnstile?.remove) {
        win.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [capabilities.captcha, capabilities.turnstileSiteKey, retryNonce]);

  useEffect(() => {
    if (resetSignal === undefined || resetSignal === resetSignalRef.current) return;
    resetSignalRef.current = resetSignal;
    if (!widgetIdRef.current || typeof window === "undefined") return;
    const win = window as unknown as { turnstile?: TurnstileWindowApi };
    try {
      win.turnstile?.reset?.(widgetIdRef.current);
    } catch {
      setPhase("error");
    }
  }, [resetSignal]);

  if (!capabilities.captcha || !capabilities.turnstileSiteKey) return null;

  const failed = phase !== "loading" && phase !== "ready";
  const retry = () => {
    setPhase("loading");
    setRetryNonce((n) => n + 1);
  };

  return (
    <div
      data-band-auth-turnstile=""
      data-turnstile-status={failed ? "error" : phase}
      role="region"
      aria-label={localization.auth.turnstileLabel}
      className={cn("ba:my-1", className)}
    >
      <div ref={containerRef} hidden={failed} />
      {failed && (
        <div role="alert" data-band-auth-turnstile-error="" className="ba-alert-stack">
          <span>
            {phase === "timeout" ? localization.auth.turnstileTimeout : localization.auth.turnstileLoadFailed}
          </span>
          <button type="button" onClick={retry} className="ba-muted-link ba-link-reset">
            {localization.common.retry}
          </button>
        </div>
      )}
    </div>
  );
}
