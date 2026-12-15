/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useRef, useState, type JSX } from "react";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, type BandAuthClassNames } from "../class-names.js";
import {
  getTurnstileApi,
  loadTurnstileScript,
  resetTurnstileScriptLoader,
  type TurnstileRenderOptions,
  type TurnstileWindowApi,
} from "./turnstile-script.js";

const LOAD_TIMEOUT_MS = 12000;

const TURNSTILE_LANGUAGE_MAP: Record<string, string> = { "zh-CN": "zh-cn", "en-US": "en" };

export type TurnstileStatus = "idle" | "loading" | "ready" | "failed" | "unsupported";

export type TurnstileFailure =
  | { kind: "script"; message?: string }
  | { kind: "timeout"; code?: string }
  | { kind: "challenge"; code?: string; message?: string }
  | { kind: "unsupported" }
  | { kind: "reset"; message?: string };

export interface TurnstileSlotProps {
  onToken: (token: string) => void;
  onExpire?: () => void;
  resetSignal?: number;
  action?: string;
  theme?: "light" | "dark" | "auto";
  language?: string;
  onError?: (failure: TurnstileFailure) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

export function resolveTurnstileLanguage(locale: string | undefined): string {
  return (locale && TURNSTILE_LANGUAGE_MAP[locale]) || "auto";
}

function errorDetail(err: unknown): { message?: string } {
  return err instanceof Error && err.message ? { message: err.message } : {};
}

function codeDetail(code: unknown): { code?: string } {
  return typeof code === "string" ? { code } : {};
}

/**
 * Cloudflare Turnstile 人机验证插槽：当池启用 captcha 且下发 siteKey 时自动挂载。
 * 区分脚本、超时、挑战与不支持错误；挑战级错误保留 widget 以允许 Cloudflare 自动恢复，绝不绕过验证。
 */
export function TurnstileSlot({
  onToken,
  onExpire,
  resetSignal,
  action,
  theme,
  language,
  onError,
  className,
}: TurnstileSlotProps): JSX.Element | null {
  const { localization, locale, isDarkTheme } = useBandAuth();
  const capabilities = useCapabilities();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onExpireRef = useRef(onExpire);
  const onErrorRef = useRef(onError);
  onTokenRef.current = onToken;
  onExpireRef.current = onExpire;
  onErrorRef.current = onError;
  const failRef = useRef<(failure: TurnstileFailure) => void>(() => {});
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<TurnstileFailure | null>(null);
  const [attempt, setAttempt] = useState(0);

  const siteKey = capabilities.captcha ? capabilities.turnstileSiteKey : null;
  const effectiveTheme = theme ?? (isDarkTheme ? "dark" : "light");
  const effectiveLanguage = language ?? resolveTurnstileLanguage(locale);
  const showLoading = () => {
    setFailure(null);
    setLoading(true);
  };

  useEffect(() => {
    if (!siteKey || typeof window === "undefined") return;
    let active = true;
    let loadTimer: ReturnType<typeof setTimeout> | null = null;

    const clearLoadTimer = () => {
      if (loadTimer !== null) {
        clearTimeout(loadTimer);
        loadTimer = null;
      }
    };

    const reportFailure = (next: TurnstileFailure) => {
      if (!active) return;
      clearLoadTimer();
      setFailure(next);
      setLoading(false);
      onExpireRef.current?.();
      onErrorRef.current?.(next);
    };
    failRef.current = reportFailure;

    const mountWidget = (api: TurnstileWindowApi) => {
      if (!active || widgetIdRef.current || !containerRef.current) return;
      const options: TurnstileRenderOptions = {
        sitekey: siteKey,
        size: "flexible",
        theme: effectiveTheme,
        language: effectiveLanguage,
        callback: (token) => {
          if (!active) return;
          clearLoadTimer();
          setFailure(null);
          setLoading(false);
          onTokenRef.current(token);
        },
        "error-callback": (code) => {
          reportFailure({ kind: "challenge", ...codeDetail(code) });
        },
        "expired-callback": () => {
          if (!active) return;
          onExpireRef.current?.();
        },
        "timeout-callback": (code) => {
          reportFailure({ kind: "timeout", ...codeDetail(code) });
        },
        "unsupported-callback": () => {
          reportFailure({ kind: "unsupported" });
        },
        retry: "auto",
        "retry-interval": 8000,
        "refresh-expired": "auto",
        "refresh-timeout": "auto",
        ...(action ? { action } : {}),
      };
      try {
        const widgetId = api.render(containerRef.current, options);
        widgetIdRef.current = widgetId;
        clearLoadTimer();
      } catch (err) {
        reportFailure({ kind: "challenge", ...errorDetail(err) });
      }
    };

    showLoading();
    loadTimer = setTimeout(() => {
      resetTurnstileScriptLoader();
      reportFailure({ kind: "timeout" });
      active = false;
    }, LOAD_TIMEOUT_MS);

    void loadTurnstileScript().then(
      (api) => {
        if (!active) return;
        mountWidget(api);
      },
      () => {
        if (!active) return;
        reportFailure({ kind: "script" });
      },
    );

    return () => {
      active = false;
      clearLoadTimer();
      const widgetId = widgetIdRef.current;
      if (widgetId) {
        widgetIdRef.current = null;
        const api = getTurnstileApi();
        api?.remove?.(widgetId);
      }
    };
  }, [
    siteKey,
    attempt,
    action,
    effectiveTheme,
    effectiveLanguage,
  ]);

  const resetWidget = (widgetId: string): boolean => {
    const api = getTurnstileApi();
    if (!api?.reset) return false;
    try {
      api.reset(widgetId);
      showLoading();
    } catch (err) {
      failRef.current({ kind: "reset", ...errorDetail(err) });
    }
    return true;
  };

  useEffect(() => {
    if (resetSignal === undefined || !siteKey || typeof window === "undefined") return;
    const widgetId = widgetIdRef.current;
    if (widgetId) resetWidget(widgetId);
  }, [resetSignal, siteKey]);

  const handleRetry = () => {
    const widgetId = widgetIdRef.current;
    if (widgetId && (failure?.kind === "challenge" || failure?.kind === "timeout") && resetWidget(widgetId)) {
      return;
    }
    setAttempt((n) => n + 1);
  };

  if (!siteKey) return null;

  const status: TurnstileStatus = failure
    ? failure.kind === "unsupported" ? "unsupported" : "failed"
    : loading ? "loading" : "ready";
  const failureMessage = failure
    ? failure.kind === "timeout"
      ? localization.auth.turnstileTimeout
      : failure.kind === "unsupported"
        ? localization.auth.turnstileUnsupported
        : localization.auth.turnstileFailed
    : "";
  const hideWidget =
    failure?.kind === "script" ||
    failure?.kind === "unsupported" ||
    (failure?.kind === "challenge" && !widgetIdRef.current);

  return (
    <div
      data-band-auth-turnstile=""
      data-turnstile-status={status}
      role="region"
      aria-label={localization.auth.turnstileLabel}
      tabIndex={-1}
      className={cn("ba:my-1 ba-turnstile", className)}
    >
      {loading && (
        <span role="status" className="ba-sr">{localization.auth.turnstileLoading}</span>
      )}
      <div className="ba-turnstile-slot">
        <div ref={containerRef} hidden={hideWidget} />
      </div>
      {failure && (
        <div role="alert" className="ba-alert-stack">
          <span>{failureMessage}</span>
          {failure.kind !== "unsupported" && (
            <button type="button" onClick={handleRetry} className="ba-muted-link ba-link-reset">
              {localization.common.retry}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
