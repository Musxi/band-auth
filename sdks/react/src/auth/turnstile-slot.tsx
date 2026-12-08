/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useRef, type JSX } from "react";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, type BandAuthClassNames } from "../class-names.js";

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
 */
export function TurnstileSlot({
  onToken,
  onExpire,
  resetSignal,
  className,
}: TurnstileSlotProps): JSX.Element | null {
  const { localization } = useBandAuth();
  const capabilities = useCapabilities();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onExpireRef = useRef(onExpire);
  onTokenRef.current = onToken;
  onExpireRef.current = onExpire;

  useEffect(() => {
    if (!capabilities.captcha || !capabilities.turnstileSiteKey || typeof window === "undefined") {
      return;
    }

    const siteKey = capabilities.turnstileSiteKey;
    const win = window as unknown as { turnstile?: TurnstileWindowApi };

    const mountWidget = () => {
      if (!containerRef.current || !win.turnstile || widgetIdRef.current) return;
      widgetIdRef.current = win.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        callback: (token) => onTokenRef.current(token),
        "expired-callback": () => onExpireRef.current?.(),
        "error-callback": () => onExpireRef.current?.(),
      });
    };

    let script: HTMLScriptElement | null = null;
    if (win.turnstile) {
      mountWidget();
    } else {
      const scriptId = "band-auth-turnstile-script";
      script = document.getElementById(scriptId) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = scriptId;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", mountWidget);
    }

    return () => {
      script?.removeEventListener("load", mountWidget);
      if (widgetIdRef.current && win.turnstile?.remove) {
        win.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [capabilities.captcha, capabilities.turnstileSiteKey]);

  useEffect(() => {
    if (resetSignal === undefined || !widgetIdRef.current || typeof window === "undefined") return;
    const win = window as unknown as { turnstile?: TurnstileWindowApi };
    win.turnstile?.reset?.(widgetIdRef.current);
  }, [resetSignal]);

  if (!capabilities.captcha || !capabilities.turnstileSiteKey) return null;

  return (
    <div
      data-band-auth-turnstile=""
      role="region"
      aria-label={localization.auth.turnstileLabel}
      className={cn("ba:my-1", className)}
    >
      <div ref={containerRef} />
    </div>
  );
}
