/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useRef, type JSX } from "react";
import type { AuthSessionResult } from "@band-auth/js";
import { useBandAuth, useCapabilities } from "../auth-context.js";

interface GoogleAccountsApi {
  id?: {
    initialize: (config: {
      client_id: string;
      callback: (response: { credential?: string }) => void;
    }) => void;
    prompt: () => void;
  };
}

export interface OneTapProps {
  callbackURL?: string;
  onSuccess?: (result: AuthSessionResult) => void | Promise<void>;
  onError?: (error: Error) => void;
}

/**
 * Google One Tap 一键登录挂载组件（仅在池开启 oneTap 且下发 oneTapClientId 时启用）。
 */
export function OneTap({ callbackURL, onSuccess, onError }: OneTapProps): JSX.Element | null {
  const { client, localization } = useBandAuth();
  const capabilities = useCapabilities();
  const initializedRef = useRef(false);

  useEffect(() => {
    if (!capabilities.oneTap || !capabilities.oneTapClientId || typeof window === "undefined") {
      return;
    }
    if (initializedRef.current) return;

    const clientId = capabilities.oneTapClientId;
    const win = window as unknown as { google?: { accounts?: GoogleAccountsApi } };

    const initGooglePrompt = () => {
      const api = win.google?.accounts?.id;
      if (!api || initializedRef.current) return;
      initializedRef.current = true;
      api.initialize({
        client_id: clientId,
        callback: async (response) => {
          if (!response.credential) return;
          try {
            const res = await client.signInWithOneTap({
              idToken: response.credential,
              ...(callbackURL ? { callbackURL } : {}),
            });
            await onSuccess?.(res);
          } catch (err) {
            onError?.(err instanceof Error ? err : new Error(String(err)));
          }
        },
      });
      api.prompt();
    };

    if (win.google?.accounts?.id) {
      initGooglePrompt();
      return;
    }

    const scriptId = "band-auth-google-gsi";
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", initGooglePrompt);
    return () => {
      script?.removeEventListener("load", initGooglePrompt);
    };
  }, [capabilities.oneTap, capabilities.oneTapClientId, client, callbackURL, onSuccess, onError]);

  if (!capabilities.oneTap || !capabilities.oneTapClientId) return null;

  return (
    <div
      data-band-auth-one-tap=""
      aria-label={localization.auth.oneTapHint}
      className="ba:sr-only"
    />
  );
}
