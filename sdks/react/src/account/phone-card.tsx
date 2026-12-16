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

export interface PhoneCardProps {
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 手机号绑定与短信验证卡片（受池能力 `phoneNumber` 控制显隐）。
 */
export function PhoneCard({
  onUpdate,
  onError,
  className,
  classNames,
}: PhoneCardProps): JSX.Element | null {
  const { client, refreshSession, localization, classNames: providerClassNames } = useBandAuth();
  const { user } = useSession();
  const capabilities = useCapabilities();
  const t = localization.account;

  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber ?? "");
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  if (!capabilities.phoneNumber) return null;

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !phoneNumber.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      if (!otpSent) {
        await client.sendPhoneOtp({ phoneNumber: phoneNumber.trim() });
        setOtpSent(true);
        setStatus({ type: "success", text: localization.signIn.phoneOtpSent });
        return;
      }
      await client.verifyPhoneOtp({
        phoneNumber: phoneNumber.trim(),
        code: code.trim(),
        updatePhoneNumber: true,
      });
      setOtpSent(false);
      setCode("");
      setStatus({ type: "success", text: t.phoneVerifiedBadge });
      await Promise.all([refreshSession(), onUpdate?.()]);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, localization.common.unknownError) });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-phone-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
            {t.phoneTitle}
          </CardTitle>
          {user?.phoneNumber && user?.phoneNumberVerified && (
            <Badge variant="secondary" className={slot("badge")}>
              {t.phoneVerifiedBadge}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className={slot("content")} style={{ ...panelBodyStyle, display: "grid", gap: "0.625rem" }}>
        <div style={{ fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
          {user?.phoneNumber || t.phoneUnbound}
        </div>
        {status && (
          <div
            role={status.type === "error" ? "alert" : "status"}
            className={slot(status.type === "error" ? "error" : "notice")}
            style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
          >
            {status.text}
          </div>
        )}
        <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.5rem" }}>
          <Input
            type="tel"
            required
            placeholder={localization.signIn.phonePlaceholder}
            value={phoneNumber}
            disabled={busy}
            onChange={(e) => setPhoneNumber(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          {otpSent && (
            <Input
              type="text"
              required
              inputMode="numeric"
              maxLength={6}
              placeholder={localization.signIn.otpPlaceholder}
              value={code}
              disabled={busy}
              onChange={(e) => setCode(e.target.value)}
              className={slot("input")}
              style={inputStyle}
            />
          )}
          <Button
            type="submit"
            disabled={busy}
            className={cn(otpSent ? slot("primaryButton") : slot("outlineButton"), slot("button"))}
            style={otpSent ? primaryButtonStyle : outlineButtonStyle}
          >
            {busy
              ? localization.signIn.sending
              : otpSent
                ? t.bindPhoneButton
                : localization.signIn.sendCode}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
