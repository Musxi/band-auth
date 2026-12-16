/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type FormEvent, type JSX } from "react";
import { resolveLocalizedError } from "../i18n.js";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@idp/ui/atoms";
import { useBandAuth, useCapabilities, useSession } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  inputStyle,
  outlineButtonStyle,
  panelBodyStyle,
  panelCardStyle,
  panelHeaderStyle,
  primaryButtonStyle,
} from "../styles.js";
import { BackupCodesDialog } from "./backup-codes-dialog.js";

export interface TwoFactorCardProps {
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * TOTP 双因素认证卡片：开启、验证激活、关闭与查看/重新生成备份码。
 */
export function TwoFactorCard({
  onUpdate,
  onError,
  className,
  classNames,
}: TwoFactorCardProps): JSX.Element | null {
  const { client, refreshSession, localization, classNames: providerClassNames } = useBandAuth();
  const { user } = useSession();
  const capabilities = useCapabilities();
  const t = localization.userProfile;

  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauthUri: string;
    backupCodes: string[];
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [backupOpen, setBackupOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  if (!capabilities.twoFactor) return null;

  const twoFactorEnabled = Boolean(user?.twoFactorEnabled);
  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleSetup() {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const setup = await client.setupAccountTwoFactor();
      setTotpSetup(setup);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, t.twoFactorSetupFailed) });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await client.verifyAccountTwoFactor({ code: totpCode });
      setTotpCode("");
      setStatus({ type: "success", text: t.twoFactorEnabledNotice });
      if (totpSetup?.backupCodes?.length) {
        setBackupOpen(true);
      } else {
        setTotpSetup(null);
      }
      await Promise.all([refreshSession(), onUpdate?.()]);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, t.twoFactorActivateFailed) });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await client.disableTwoFactor({ code: disableCode });
      setDisableCode("");
      setTotpSetup(null);
      setStatus({ type: "success", text: t.twoFactorDisabledNotice });
      await Promise.all([refreshSession(), onUpdate?.()]);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, t.twoFactorDisableFailed) });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-two-factor-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
            {t.twoFactorTitle}
          </CardTitle>
          <Badge variant={twoFactorEnabled ? "secondary" : "outline"} className={slot("badge")}>
            {twoFactorEnabled ? t.enabled : t.disabled}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className={slot("content")} style={{ ...panelBodyStyle, display: "grid", gap: "0.625rem" }}>
        {status && (
          <div
            role={status.type === "error" ? "alert" : "status"}
            className={slot(status.type === "error" ? "error" : "notice")}
            style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
          >
            {status.text}
          </div>
        )}

        {!twoFactorEnabled ? (
          !totpSetup ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void handleSetup()}
              className={cn(slot("outlineButton"), slot("button"))}
              style={outlineButtonStyle}
            >
              {busy ? t.generating : t.enableTwoFactor}
            </Button>
          ) : (
            <form onSubmit={handleVerify} style={{ display: "grid", gap: "0.5rem" }}>
              <div style={{ fontSize: "0.75rem", wordBreak: "break-all", fontFamily: "monospace" }}>
                {t.secretPrefix}
                {totpSetup.secret}
              </div>
              <Input
                type="text"
                required
                inputMode="numeric"
                maxLength={6}
                placeholder={t.totpCodePlaceholder}
                value={totpCode}
                disabled={busy}
                onChange={(e) => setTotpCode(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
              <Button
                type="submit"
                disabled={busy}
                className={cn(slot("primaryButton"), slot("button"))}
                style={primaryButtonStyle}
              >
                {busy ? t.activating : t.activateTwoFactor}
              </Button>
            </form>
          )
        ) : (
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <form onSubmit={handleDisable} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <Input
                type="text"
                required
                inputMode="numeric"
                maxLength={6}
                placeholder={t.disablePlaceholder}
                value={disableCode}
                disabled={busy}
                onChange={(e) => setDisableCode(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
              <Button
                type="submit"
                variant="outline"
                disabled={busy}
                className={cn(slot("outlineButton"), slot("button"))}
                style={{ ...outlineButtonStyle, width: "auto", whiteSpace: "nowrap" }}
              >
                {t.disableTwoFactor}
              </Button>
            </form>
            <Button
              type="button"
              variant="outline"
              onClick={() => setBackupOpen(true)}
              className={cn(slot("outlineButton"), slot("button"))}
              style={outlineButtonStyle}
            >
              {localization.account.backupCodesTitle}
            </Button>
          </div>
        )}
      </CardContent>
      <BackupCodesDialog
        open={backupOpen}
        initialCodes={totpSetup?.backupCodes ?? []}
        onClose={() => {
          setBackupOpen(false);
          setTotpSetup(null);
        }}
      />
    </Card>
  );
}
