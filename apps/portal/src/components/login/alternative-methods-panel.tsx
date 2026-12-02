import { Button } from "@idp/ui";
import { Fingerprint, Mail } from "lucide-react";

export interface SocialButtonItem {
  id: string;
  label: string;
  methodKey: string;
}

export interface AlternativeMethodsPanelProps {
  passkeyEnabled: boolean;
  socialButtons: SocialButtonItem[];
  anonymousEnabled: boolean;
  submitting: boolean;
  onPasskeySignIn: () => void;
  onSocialClick: (providerId: string, methodKey: string) => void;
  onAnonymousSignIn: () => void;
}

export function AlternativeMethodsPanel({
  passkeyEnabled,
  socialButtons,
  anonymousEnabled,
  submitting,
  onPasskeySignIn,
  onSocialClick,
  onAnonymousSignIn,
}: AlternativeMethodsPanelProps) {
  if (!passkeyEnabled && socialButtons.length === 0 && !anonymousEnabled) {
    return null;
  }

  return (
    <div className="space-y-2 border-t border-border pt-3">
      {passkeyEnabled && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={submitting}
          onClick={onPasskeySignIn}
        >
          <Fingerprint className="mr-2 size-4" aria-hidden="true" />
          使用 Passkey 通行密钥登录
        </Button>
      )}

      {socialButtons.map((btn) => (
        <Button
          key={btn.id}
          type="button"
          variant="outline"
          className="w-full"
          disabled={submitting}
          onClick={() => onSocialClick(btn.id, btn.methodKey)}
        >
          使用 {btn.label} 登录
        </Button>
      ))}

      {anonymousEnabled && (
        <Button
          type="button"
          variant="ghost"
          className="w-full text-xs text-muted-foreground"
          disabled={submitting}
          onClick={onAnonymousSignIn}
        >
          <Mail className="mr-1.5 size-3.5" aria-hidden="true" />
          匿名体验登录
        </Button>
      )}
    </div>
  );
}
