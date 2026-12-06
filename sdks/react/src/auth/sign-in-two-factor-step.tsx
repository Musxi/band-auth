/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import type { FormEvent, JSX } from "react";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from "@idp/ui";
import { cn, type BandAuthClassNameSlot } from "../class-names.js";
import type { BandAuthLocalization } from "../i18n.js";
import { alertErrorStyle, cardStyle, inputStyle, primaryButtonStyle } from "../styles.js";

export interface SignInTwoFactorStepProps {
  t: BandAuthLocalization["signIn"];
  twoFactorMode: "totp" | "backup";
  twoFactorCode: string;
  busy: boolean;
  error: string;
  className?: string;
  slot: (name: BandAuthClassNameSlot, base?: string) => string | undefined;
  onCodeChange: (value: string) => void;
  onToggleMode: () => void;
  onBack: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

/**
 * 登录二次验证（TOTP / 恢复备份码）步骤卡片。
 */
export function SignInTwoFactorStep({
  t,
  twoFactorMode,
  twoFactorCode,
  busy,
  error,
  className,
  slot,
  onCodeChange,
  onToggleMode,
  onBack,
  onSubmit,
}: SignInTwoFactorStepProps): JSX.Element {
  return (
    <Card data-idp-signin="" data-step="two-factor" className={slot("card", className)} style={cardStyle}>
      <CardHeader className={slot("header")}>
        <CardTitle className={slot("title")} style={{ margin: "0 0 0.25rem", fontSize: "1.125rem", fontWeight: 600 }}>
          {t.twoFactorTitle}
        </CardTitle>
        <CardDescription className={slot("description")} style={{ margin: "0 0 1rem", fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
          {twoFactorMode === "totp" ? t.twoFactorTotpHint : t.twoFactorBackupHint}
        </CardDescription>
      </CardHeader>
      <CardContent className={slot("content")}>
        <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.75rem" }}>
          <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
            <span>{twoFactorMode === "totp" ? t.twoFactorTotpLabel : t.twoFactorBackupLabel}</span>
            <Input
              type="text"
              required
              autoComplete="one-time-code"
              inputMode={twoFactorMode === "totp" ? "numeric" : "text"}
              placeholder={twoFactorMode === "totp" ? "000000" : "XXXXX-XXXXX"}
              value={twoFactorCode}
              disabled={busy}
              onChange={(e) => onCodeChange(e.target.value)}
              className={slot("input")}
              style={inputStyle}
            />
          </Label>
          {error && (
            <div role="alert" className={slot("error")} style={alertErrorStyle}>
              {error}
            </div>
          )}
          <Button
            type="submit"
            disabled={busy}
            className={cn(slot("primaryButton"), slot("button"))}
            style={primaryButtonStyle}
          >
            {busy ? t.verifying : t.verifyAndContinue}
          </Button>
          <div
            className={slot("footer")}
            style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", color: "var(--muted-foreground, #5B677A)" }}
          >
            <button
              type="button"
              onClick={onToggleMode}
              style={{ border: "none", background: "none", cursor: "pointer", color: "inherit" }}
            >
              {twoFactorMode === "totp" ? t.useBackupCode : t.useTotpCode}
            </button>
            <button
              type="button"
              onClick={onBack}
              style={{ border: "none", background: "none", cursor: "pointer", color: "inherit" }}
            >
              {t.backToSignIn}
            </button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
