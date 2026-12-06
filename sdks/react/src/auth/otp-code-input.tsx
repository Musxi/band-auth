import { useId, useState, type JSX } from "react";
import { Label } from "@idp/ui";
import { cn } from "../class-names.js";

export interface OtpCodeInputProps {
  id?: string;
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  labelClassName?: string;
  className?: string;
  inputClassName?: string;
}

const SLOT_INDICES = [0, 1, 2, 3, 4, 5] as const;

/**
 * 6 格精密分割槽 OTP 输入组件：
 * 底层采用单个 `<input autoComplete="one-time-code" inputMode="numeric" maxLength={6}>`
 * 以原生支持 iOS/WebOTP 自动填充与整段粘贴，并通过真实 `<label htmlFor>` 绑定。
 */
export function OtpCodeInput({
  id,
  label,
  value,
  onChange,
  placeholder = "000000",
  disabled = false,
  required = true,
  autoFocus = false,
  labelClassName,
  className,
  inputClassName,
}: OtpCodeInputProps): JSX.Element {
  const generatedId = useId();
  const inputId = id ?? `band-auth-otp-${generatedId}`;
  const [focused, setFocused] = useState(false);

  const normalized = value.slice(0, 6);
  const activeIndex = Math.min(normalized.length, 5);

  return (
    <div style={{ display: "grid", gap: "0.375rem" }}>
      <Label
        htmlFor={inputId}
        className={labelClassName}
        style={{ fontSize: "0.8125rem", fontWeight: 500 }}
      >
        <span>{label}</span>
      </Label>
      <div
        data-band-auth-otp-input=""
        className={cn("ba:relative ba:w-full", className)}
        style={{ position: "relative", width: "100%" }}
      >
        <div
          aria-hidden="true"
          className="ba:grid ba:grid-cols-6 ba:gap-1.5 ba:pointer-events-none"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
            gap: "0.375rem",
            pointerEvents: "none",
          }}
        >
          {SLOT_INDICES.map((slotIndex) => {
            const char = normalized[slotIndex] ?? "";
            const isSlotActive = focused && !disabled && activeIndex === slotIndex;
            return (
              <div
                key={slotIndex}
                className="ba:font-mono ba:tabular-nums"
                style={{
                  height: "44px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontFamily:
                    'var(--font-mono, "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace)',
                  fontVariantNumeric: "tabular-nums",
                  fontSize: "1rem",
                  fontWeight: 600,
                  borderRadius: "var(--radius-md, 6px)",
                  border: isSlotActive
                    ? "1.5px solid var(--primary, #0F766E)"
                    : "1px solid var(--input, #8492A6)",
                  backgroundColor: "var(--card, #FFFFFF)",
                  color: char
                    ? "var(--foreground, #0F172A)"
                    : "var(--muted-foreground, #5B677A)",
                  boxShadow: isSlotActive
                    ? "0 0 0 2px var(--primary-soft, rgba(15, 118, 110, 0.14))"
                    : "none",
                  transition: "border-color 160ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 160ms cubic-bezier(0.16, 1, 0.3, 1)",
                }}
              >
                {char || (isSlotActive ? "|" : "")}
              </div>
            );
          })}
        </div>

        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          autoFocus={autoFocus}
          value={normalized}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            const nextDigits = e.target.value.replace(/\D/g, "").slice(0, 6);
            onChange(nextDigits);
          }}
          className={cn(
            "ba:absolute ba:inset-0 ba:h-full ba:w-full ba:cursor-text ba:font-mono ba:tabular-nums",
            inputClassName,
          )}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            border: "none",
            outline: "none",
            backgroundColor: "transparent",
            color: "transparent",
            caretColor: "transparent",
            cursor: disabled ? "not-allowed" : "text",
          }}
        />
      </div>
    </div>
  );
}
