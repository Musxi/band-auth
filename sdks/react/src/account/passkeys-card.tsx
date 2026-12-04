/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type JSX } from "react";
import type { UserPasskeyItem } from "@band-auth/js";
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@idp/ui";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage } from "../i18n.js";
import { alertErrorStyle, alertInfoStyle, cardStyle, inputStyle, outlineButtonStyle } from "../styles.js";

export interface PasskeysCardProps {
  passkeys: UserPasskeyItem[];
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * Passkey 通行密钥管理卡片（受池能力 `passkey` 控制显隐）。
 */
export function PasskeysCard({
  passkeys,
  onUpdate,
  onError,
  className,
  classNames,
}: PasskeysCardProps): JSX.Element | null {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const capabilities = useCapabilities();
  const t = localization.userProfile;

  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  if (!capabilities.passkey) return null;

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleRegister() {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await client.registerPasskey({ name: name.trim() || undefined });
      setName("");
      setStatus({ type: "success", text: t.passkeyAdded });
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || t.passkeyAddFailed });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await client.deletePasskey({ id });
      setStatus({ type: "success", text: t.passkeyDeleted });
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || t.passkeyDeleteFailed });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-passkeys-card="" className={slot("card", className)} style={{ ...cardStyle, maxWidth: "100%" }}>
      <CardHeader className={slot("header")} style={{ marginBottom: "0.75rem" }}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {formatMessage(t.passkeyTitle, { count: passkeys.length })}
        </CardTitle>
      </CardHeader>
      <CardContent className={slot("content")} style={{ display: "grid", gap: "0.625rem" }}>
        {status && (
          <div
            role={status.type === "error" ? "alert" : "status"}
            className={slot(status.type === "error" ? "error" : "notice")}
            style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
          >
            {status.text}
          </div>
        )}
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <Input
            type="text"
            placeholder={t.deviceNamePlaceholder}
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void handleRegister()}
            className={cn(slot("outlineButton"), slot("button"))}
            style={{ ...outlineButtonStyle, width: "auto", whiteSpace: "nowrap" }}
          >
            {busy ? t.binding : t.addPasskey}
          </Button>
        </div>
        {passkeys.map((pk) => (
          <div
            key={pk.id}
            className={slot("row")}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: "0.8125rem",
              padding: "0.5rem",
              border: "1px solid var(--idp-border, #e2e8f0)",
              borderRadius: "var(--idp-radius, 0.5rem)",
            }}
          >
            <span>{pk.name || pk.deviceType || "Passkey"}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleDelete(pk.id)}
              className={cn(slot("outlineButton"), slot("button"))}
              style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.6rem" }}
            >
              {t.deletePasskey}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
