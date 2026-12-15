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
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!capabilities.captcha || !capabilities.turnstileSiteKey || typeof window === "undefined") return;
    const siteKey = capabilities.turnstileSiteKey;
    const win = window as unknown as { turnstile?: TurnstileWindowApi };
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let script: HTMLScriptElement | null = null;

    const stop = () => clearTimeout(timer);
    const fail = () => {
      if (!active) return;
      stop();
      setFailed(true);
      onExpireRef.current?.();
      script?.remove();
    };
    const mountWidget = () => {
      if (!active || !containerRef.current || !win.turnstile || widgetIdRef.current) return;
      try {
        widgetIdRef.current = win.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          callback: (token) => {
            if (!active) return;
            stop();
            onTokenRef.current(token);
          },
          "expired-callback": () => onExpireRef.current?.(),
          "error-callback": fail,
        });
        stop();
      } catch {
        fail();
      }
    };

    setFailed(false);
    timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    if (win.turnstile) {
      mountWidget();
    } else {
      script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = SCRIPT_ID;
        script.src = SCRIPT_SRC;
        script.async = script.defer = true;
        script.onerror = fail;
        document.head.appendChild(script);
      }
      script.addEventListener("load", mountWidget);
    }

    return () => {
      active = false;
      stop();
      script?.removeEventListener("load", mountWidget);
      if (widgetIdRef.current && win.turnstile?.remove) {
        win.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [capabilities.captcha, capabilities.turnstileSiteKey, attempt]);

  useEffect(() => {
    if (resetSignal === undefined || !widgetIdRef.current || typeof window === "undefined") return;
    const win = window as unknown as { turnstile?: TurnstileWindowApi };
    try {
      win.turnstile?.reset?.(widgetIdRef.current);
    } catch {
      setFailed(true);
    }
  }, [resetSignal]);

  if (!capabilities.captcha || !capabilities.turnstileSiteKey) return null;

  return (
    <div
      data-band-auth-turnstile=""
      role="region"
      aria-label={localization.auth.turnstileLabel}
      className={cn("ba:my-1", className)}
    >
      <div ref={containerRef} hidden={failed} />
      {failed && (
        <div role="alert" className="ba-alert-stack">
          {localization.common.unknownError}
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="ba-muted-link ba-link-reset">
            {localization.common.retry}
          </button>
        </div>
      )}
    </div>
  );
}
