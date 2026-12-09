/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type JSX } from "react";
import { abortPendingPasskeyRequest, type AuthSessionResult } from "@band-auth/js";
import { Badge, Button } from "@idp/ui/atoms";
import { KeyRound } from "lucide-react";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { outlineButtonStyle } from "../styles.js";

export interface PasskeyButtonProps {
  disabled?: boolean;
  onSuccess?: (result: AuthSessionResult) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * Passkey 通行密钥一键登录按钮组件。
 */
export function PasskeyButton({
  disabled,
  onSuccess,
  onError,
  className,
  classNames,
}: PasskeyButtonProps): JSX.Element | null {
  const { client, lastLoginMethod, localization, classNames: providerClassNames } = useBandAuth();
  const capabilities = useCapabilities();
  const [busy, setBusy] = useState(false);

  if (!capabilities.passkey) return null;
  const isLastUsed = capabilities.lastLoginMethod && lastLoginMethod === "passkey";

  async function handleClick() {
    if (busy || disabled) return;
    abortPendingPasskeyRequest();
    setBusy(true);
    try {
      const res = await client.signInWithPasskey();
      await onSuccess?.(res);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      disabled={busy || disabled}
      onClick={() => void handleClick()}
      data-band-auth-passkey=""
      className={cn(
        "ba:w-full ba:gap-2",
        resolveSlotClassName("outlineButton", className, providerClassNames, classNames),
        resolveSlotClassName("button", undefined, providerClassNames, classNames),
      )}
      style={outlineButtonStyle}
    >
      <KeyRound className="ba:size-4" aria-hidden="true" />
      <span>{busy ? localization.signIn.sending : localization.signIn.passkeyButton}</span>
      {isLastUsed && (
        <Badge
          variant="secondary"
          className={resolveSlotClassName("badge", "ba:ml-1 ba:text-[10px]", providerClassNames, classNames)}
        >
          {localization.signIn.lastUsedBadge}
        </Badge>
      )}
    </Button>
  );
}
