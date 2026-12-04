/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useMemo, useState, type JSX } from "react";
import { Badge, Button } from "@idp/ui";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage } from "../i18n.js";
import { navigateSafely } from "../safe-url.js";
import { outlineButtonStyle } from "../styles.js";

export interface ProviderButtonsProps {
  callbackURL?: string;
  disabled?: boolean;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

function resolveDefaultCallbackUrl(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof window !== "undefined") return window.location.href;
  return "/";
}

/**
 * 第三方社交登录与微信扫码登录按钮集合，支持展示“上次使用”角标。
 */
export function ProviderButtons({
  callbackURL,
  disabled,
  onError,
  className,
  classNames,
}: ProviderButtonsProps): JSX.Element | null {
  const {
    client,
    loginMethods,
    lastLoginMethod,
    localization,
    classNames: providerClassNames,
  } = useBandAuth();
  const capabilities = useCapabilities();
  const [busyProvider, setBusyProvider] = useState<string | null>(null);

  const socialProviders = useMemo(
    () => (loginMethods?.socialProviders ?? []).filter((item) => item.enabled),
    [loginMethods],
  );
  const wechatEnabled = capabilities.wechatQr;

  if ((!capabilities.socialProviders || socialProviders.length === 0) && !wechatEnabled) {
    return null;
  }

  async function handleProviderClick(providerId: string) {
    if (busyProvider || disabled) return;
    setBusyProvider(providerId);
    try {
      const url = await client.getSocialSignInUrl({
        provider: providerId,
        callbackURL: resolveDefaultCallbackUrl(callbackURL),
      });
      if (typeof window !== "undefined") {
        if (!navigateSafely(url, undefined, { allowExternalHttp: true })) {
          throw new Error("Blocked unsafe OAuth redirect URL");
        }
      }
    } catch (err) {
      setBusyProvider(null);
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  const slotButtonClass = cn(
    "ba:w-full ba:justify-center ba:gap-2",
    resolveSlotClassName("outlineButton", undefined, providerClassNames, classNames),
    resolveSlotClassName("button", undefined, providerClassNames, classNames),
  );

  return (
    <div
      data-band-auth-providers=""
      className={cn("ba:grid ba:gap-2", className)}
      style={{ display: "grid", gap: "0.5rem" }}
    >
      {wechatEnabled && (
        <Button
          type="button"
          variant="outline"
          disabled={Boolean(busyProvider) || disabled}
          onClick={() => void handleProviderClick("wechat")}
          className={slotButtonClass}
          style={outlineButtonStyle}
        >
          <span>{localization.signIn.wechatButton}</span>
          {capabilities.lastLoginMethod && lastLoginMethod === "wechat" && (
            <Badge
              variant="secondary"
              className={resolveSlotClassName("badge", "ba:ml-1 ba:text-[10px]", providerClassNames, classNames)}
            >
              {localization.signIn.lastUsedBadge}
            </Badge>
          )}
        </Button>
      )}
      {capabilities.socialProviders &&
        socialProviders.map((btn) => {
          const isLastUsed =
            capabilities.lastLoginMethod &&
            (lastLoginMethod === btn.id || lastLoginMethod === btn.methodKey);
          return (
            <Button
              key={btn.id}
              type="button"
              variant="outline"
              disabled={Boolean(busyProvider) || disabled}
              onClick={() => void handleProviderClick(btn.id)}
              className={slotButtonClass}
              style={outlineButtonStyle}
            >
              <span>{formatMessage(localization.signIn.socialButton, { provider: btn.label })}</span>
              {isLastUsed && (
                <Badge
                  variant="secondary"
                  className={resolveSlotClassName("badge", "ba:ml-1 ba:text-[10px]", providerClassNames, classNames)}
                >
                  {localization.signIn.lastUsedBadge}
                </Badge>
              )}
            </Button>
          );
        })}
    </div>
  );
}
