import { useId, useState, type JSX, type Ref } from "react";
import { Label } from "@idp/ui/atoms";
import { cn } from "../class-names.js";

export interface OtpCodeInputProps {
  id?: string;
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  hideLabel?: boolean;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  invalid?: boolean;
  labelClassName?: string;
  className?: string;
  inputClassName?: string;
}

const SLOTS = [0, 1, 2, 3, 4, 5] as const;

/** 底层单 `<input autoComplete="one-time-code">` 驱动的 6 格高对比视觉槽 OTP 输入框 */
export function OtpCodeInput({
  id, inputRef, label, hideLabel = false, value, onChange, placeholder = "000000",
  disabled = false, required = true, autoFocus = false, invalid = false,
  labelClassName, className, inputClassName,
}: OtpCodeInputProps): JSX.Element {
  const genId = useId();
  const inputId = id ?? `band-auth-otp-${genId}`;
  const [focused, setFocused] = useState(false);
  const normalized = value.slice(0, 6);
  const activeIdx = Math.min(normalized.length, 5);

  return (
    <div className="ba-field-group">
      {!hideLabel && (
        <Label htmlFor={inputId} className={cn("ba-field-label", labelClassName)}>
          <span>{label}</span>
        </Label>
      )}
      <div data-band-auth-otp-input="" className={cn("ba-otp-wrap", className)}>
        <div aria-hidden="true" className="ba-otp-grid">
          {SLOTS.map((i) => {
            const ch = normalized[i] ?? "";
            const active = focused && !disabled && activeIdx === i;
            return (
              <div
                key={i}
                data-empty={!ch ? "true" : undefined}
                data-active={active ? "true" : undefined}
                data-invalid={invalid ? "true" : undefined}
                className="ba-otp-slot"
              >
                {ch || (active ? "|" : "")}
              </div>
            );
          })}
        </div>
        <input
          ref={inputRef}
          id={inputId} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
          placeholder={placeholder} required={required} disabled={disabled} autoFocus={autoFocus}
          aria-invalid={invalid ? "true" : undefined} aria-label={hideLabel ? label : undefined}
          value={normalized} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          className={cn("ba-otp-native", inputClassName)}
        />
      </div>
    </div>
  );
}
