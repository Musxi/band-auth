import type { JSX, Ref } from "react";
import { Button, Label } from "@idp/ui/atoms";
import { cn, type BandAuthClassNameSlot } from "../class-names.js";
import { formatMessage, type BandAuthResolvedLocalization } from "../i18n.js";
import { outlineButtonStyle } from "../styles.js";
import { OtpCodeInput } from "./otp-code-input.js";

export interface SignInOtpSectionProps {
  inputId: string;
  otpInputRef?: Ref<HTMLInputElement>;
  otpLabel: string;
  otpCode: string;
  onOtpCodeChange: (next: string) => void;
  cooldownRemaining: number;
  sendingCode: boolean;
  busy: boolean;
  canSend: boolean;
  otpSent: boolean;
  invalid?: boolean;
  onSendCode: () => void;
  t: BandAuthResolvedLocalization["signIn"];
  slot: (name: BandAuthClassNameSlot, base?: string) => string | undefined;
}

/** 同屏 OTP 验证码区域：6 格视觉槽 + 同行等高倒计时按钮 */
export function SignInOtpSection({
  inputId, otpInputRef, otpLabel, otpCode, onOtpCodeChange, cooldownRemaining, sendingCode,
  busy, canSend, otpSent, invalid = false, onSendCode, t, slot,
}: SignInOtpSectionProps): JSX.Element {
  const disabled = busy || sendingCode || cooldownRemaining > 0 || !canSend;
  const label = sendingCode ? t.sending : cooldownRemaining > 0 ? formatMessage(t.resendInSeconds, { seconds: cooldownRemaining }) : otpSent ? t.resendCode : t.getCode;

  return (
    <div data-band-auth-otp-section="" className="ba-field-group">
      <Label htmlFor={inputId} className={cn("ba-field-label", slot("label"))}>{otpLabel}</Label>
      <div className="ba-otp-row">
        <div className="ba-flex-1">
          <OtpCodeInput id={inputId} inputRef={otpInputRef} label={otpLabel} hideLabel value={otpCode} onChange={onOtpCodeChange} placeholder={t.otpPlaceholder} disabled={busy} required={false} invalid={invalid} labelClassName={slot("label")} inputClassName={slot("input")} />
        </div>
        <Button type="button" variant="outline" disabled={disabled} onClick={onSendCode} className={cn("ba-otp-send-btn", slot("button"))} style={outlineButtonStyle}>
          {label}
        </Button>
      </div>
    </div>
  );
}
