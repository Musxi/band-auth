/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type FormEvent, type JSX } from "react";
import { resolveLocalizedError } from "../i18n.js";
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@idp/ui/atoms";
import { useBandAuth } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  inputStyle,
  panelBodyStyle,
  panelCardStyle,
  panelHeaderStyle,
  primaryButtonStyle,
} from "../styles.js";

export interface PasswordCardProps {
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 密码修改卡片：提交当前密码与 8–128 位新密码，自动下线其他设备会话。
 */
export function PasswordCard({
  onUpdate,
  onError,
  className,
  classNames,
}: PasswordCardProps): JSX.Element {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const t = localization.userProfile;

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setStatus(null);
    if (newPassword.length < 8 || newPassword.length > 128) {
      setStatus({ type: "error", text: t.passwordLengthError });
      return;
    }
    if (newPassword !== confirmPassword) {
      setStatus({ type: "error", text: t.passwordMismatchError });
      return;
    }
    setBusy(true);
    try {
      await client.changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setStatus({ type: "success", text: t.passwordUpdated });
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, t.passwordUpdateFailed) });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-password-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {t.changePasswordTitle}
        </CardTitle>
      </CardHeader>
      <CardContent className={slot("content")} style={panelBodyStyle}>
        <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.625rem" }}>
          {status && (
            <div
              role={status.type === "error" ? "alert" : "status"}
              className={slot(status.type === "error" ? "error" : "notice")}
              style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
            >
              {status.text}
            </div>
          )}
          <Input
            type="password"
            required
            placeholder={t.currentPasswordPlaceholder}
            value={currentPassword}
            disabled={busy}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          <Input
            type="password"
            required
            minLength={8}
            maxLength={128}
            placeholder={t.newPasswordPlaceholder}
            value={newPassword}
            disabled={busy}
            onChange={(e) => setNewPassword(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          <Input
            type="password"
            required
            minLength={8}
            maxLength={128}
            placeholder={t.confirmPasswordPlaceholder}
            value={confirmPassword}
            disabled={busy}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          <Button
            type="submit"
            disabled={busy}
            className={cn(slot("primaryButton"), slot("button"))}
            style={primaryButtonStyle}
          >
            {busy ? t.updatingPassword : t.updatePassword}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
