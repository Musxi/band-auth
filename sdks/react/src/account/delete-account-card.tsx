/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type FormEvent, type JSX } from "react";
import type { AccountProfileResponse } from "@band-auth/js";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@idp/ui/atoms";
import { useBandAuth } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage, resolveLocalizedError } from "../i18n.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  inputStyle,
  outlineButtonStyle,
  panelBodyStyle,
  panelCardStyle,
  panelHeaderStyle,
} from "../styles.js";

export interface DeleteAccountCardProps {
  deletionRequest?: AccountProfileResponse["deletionRequest"] | null;
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

function computeRemainingDays(scheduledDeleteAt: string): number {
  const diff = new Date(scheduledDeleteAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86_400_000));
}

/**
 * 账号注销卡片：支持提交注销申请、显示冷静期倒计时天数与一键撤销注销。
 */
export function DeleteAccountCard({
  deletionRequest,
  onUpdate,
  onError,
  className,
  classNames,
}: DeleteAccountCardProps): JSX.Element {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const t = localization.account;

  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.requestAccountDeletion({
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(password ? { password } : {}),
        ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
      });
      setReason("");
      setPassword("");
      setTotpCode("");
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.cancelAccountDeletion();
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  const isPendingDeletion = Boolean(
    deletionRequest &&
      (deletionRequest.status === "cooling_down" ||
        deletionRequest.status === "pending" ||
        deletionRequest.status === "scheduled"),
  );

  return (
    <Card data-band-auth-delete-account-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600, color: "var(--status-danger, #BE123C)" }}>
          {t.deleteAccountTitle}
        </CardTitle>
        <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
          {t.deleteAccountWarning}
        </CardDescription>
      </CardHeader>
      <CardContent className={slot("content")} style={{ ...panelBodyStyle, display: "grid", gap: "0.625rem" }}>
        {error && (
          <div role="alert" className={slot("error")} style={alertErrorStyle}>
            {error}
          </div>
        )}
        {isPendingDeletion && deletionRequest ? (
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <div role="status" className={slot("notice")} style={alertInfoStyle}>
              {formatMessage(t.coolingOffNotice, {
                date: deletionRequest.scheduledDeleteAt,
                days: computeRemainingDays(deletionRequest.scheduledDeleteAt),
              })}
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void handleCancel()}
              className={cn(slot("outlineButton"), slot("button"))}
              style={outlineButtonStyle}
            >
              {t.cancelDeleteButton}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleRequest} style={{ display: "grid", gap: "0.5rem" }}>
            <Input
              type="text"
              placeholder={t.deleteReasonPlaceholder}
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
              className={slot("input")}
              style={inputStyle}
            />
            <Input
              type="password"
              placeholder={t.deletePasswordPlaceholder}
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
              className={slot("input")}
              style={inputStyle}
            />
            <Input
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder={t.deleteTotpPlaceholder}
              value={totpCode}
              disabled={busy}
              onChange={(e) => setTotpCode(e.target.value)}
              className={slot("input")}
              style={inputStyle}
            />
            <Button
              type="submit"
              variant="destructive"
              disabled={busy}
              className={cn(slot("destructiveButton"), slot("button"))}
              style={{
                ...outlineButtonStyle,
                borderColor: "color-mix(in srgb, var(--status-danger, #BE123C) 35%, transparent)",
                color: "var(--status-danger, #BE123C)",
              }}
            >
              {t.requestDeleteButton}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
