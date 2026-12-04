/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type JSX } from "react";
import type { AccountProfileMethod } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@idp/ui";
import { useBandAuth } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage } from "../i18n.js";
import { navigateSafely } from "../safe-url.js";
import { alertErrorStyle, alertInfoStyle, cardStyle, outlineButtonStyle } from "../styles.js";

export interface ConnectedAccountsCardProps {
  methods: AccountProfileMethod[];
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 已关联登录方式卡片：支持绑定社交登录与解绑，唯一登录方式不可解绑时显式提示防锁死。
 */
export function ConnectedAccountsCard({
  methods,
  onUpdate,
  onError,
  className,
  classNames,
}: ConnectedAccountsCardProps): JSX.Element {
  const { client, loginMethods, localization, classNames: providerClassNames } = useBandAuth();
  const t = localization.account;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  const linkedProviders = new Set(methods.map((m) => m.providerId));
  const availableSocials = (loginMethods?.socialProviders ?? []).filter(
    (item) => item.enabled && !linkedProviders.has(item.id),
  );
  const hasLockedMethod = methods.some((item) => !item.canUnlink);

  async function handleUnlink(item: AccountProfileMethod) {
    if (busyId || !item.canUnlink) return;
    setBusyId(item.id);
    setStatus(null);
    try {
      await client.unlinkAccount({ accountId: item.accountId, providerId: item.providerId });
      await onUpdate?.();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({
        type: "error",
        text: code === "last_login_method_cannot_unlink" ? t.lastMethodLockedHint : errObj.message,
      });
      onError?.(errObj);
    } finally {
      setBusyId(null);
    }
  }

  async function handleLink(providerId: string) {
    if (busyId) return;
    setBusyId(providerId);
    setStatus(null);
    try {
      const callbackURL = typeof window !== "undefined" ? window.location.href : "/";
      const res = await client.linkSocial({ provider: providerId, callbackURL });
      if (res.url && typeof window !== "undefined") {
        if (!navigateSafely(res.url, undefined, { allowExternalHttp: true })) {
          throw new Error("Blocked unsafe social link URL");
        }
        return;
      }
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card data-band-auth-connected-accounts="" className={slot("card", className)} style={{ ...cardStyle, maxWidth: "100%" }}>
      <CardHeader className={slot("header")} style={{ marginBottom: "0.75rem" }}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {t.connectedAccountsTitle}
        </CardTitle>
      </CardHeader>
      <CardContent className={slot("content")} style={{ display: "grid", gap: "0.625rem" }}>
        {hasLockedMethod && (
          <div role="status" className={slot("notice")} style={alertInfoStyle}>
            {t.lastMethodLockedHint}
          </div>
        )}
        {status && (
          <div
            role={status.type === "error" ? "alert" : "status"}
            className={slot(status.type === "error" ? "error" : "notice")}
            style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
          >
            {status.text}
          </div>
        )}
        {methods.map((item) => (
          <div
            key={item.id}
            className={slot("row")}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "0.5rem",
              border: "1px solid var(--idp-border, #e2e8f0)",
              borderRadius: "var(--idp-radius, 0.5rem)",
              fontSize: "0.8125rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <span style={{ fontWeight: 500 }}>{item.label || item.providerId}</span>
              {!item.canUnlink && (
                <Badge variant="outline" className={slot("badge")}>
                  {t.unlinkButton} ×
                </Badge>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!item.canUnlink || busyId === item.id}
              onClick={() => void handleUnlink(item)}
              className={cn(slot("outlineButton"), slot("button"))}
              style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.6rem" }}
            >
              {t.unlinkButton}
            </Button>
          </div>
        ))}

        {availableSocials.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.25rem" }}>
            {availableSocials.map((sp) => (
              <Button
                key={sp.id}
                type="button"
                variant="outline"
                size="sm"
                disabled={busyId === sp.id}
                onClick={() => void handleLink(sp.id)}
                className={cn(slot("outlineButton"), slot("button"))}
                style={{ ...outlineButtonStyle, width: "auto" }}
              >
                {formatMessage(t.linkSocialButton, { provider: sp.label })}
              </Button>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
