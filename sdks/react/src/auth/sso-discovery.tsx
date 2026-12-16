import { useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import type { SsoDiscoverResponse } from "@band-auth/js";
import { Button, Input, Label } from "@idp/ui/atoms";
import { Building2 } from "lucide-react";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage, resolveLocalizedError, resolveProviderLabel } from "../i18n.js";
import { navigateSafely } from "../safe-url.js";
import { alertErrorStyle, alertInfoStyle, inputStyle, outlineButtonStyle } from "../styles.js";
import {
  buildPopupOAuthCallbackUrl,
  closeOAuthPopupSafely,
  navigateAndMonitorOAuthPopup,
  openOAuthPopupWindow,
} from "./oauth-popup.js";

export interface SsoDiscoveryProps {
  defaultEmail?: string;
  callbackURL?: string;
  oauthPopup?: boolean;
  bffBasePath?: string;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 企业 SSO 自动发现组件：输入工作邮箱调用 `/platform/sso/discover`，匹配后引导跳转对应企业 SSO 登录。
 */
export function SsoDiscovery({
  defaultEmail = "",
  callbackURL,
  oauthPopup = false,
  bffBasePath,
  onError,
  className,
  classNames,
}: SsoDiscoveryProps): JSX.Element | null {
  const { client, clientId, localization, classNames: providerClassNames } = useBandAuth();
  const capabilities = useCapabilities();
  const t = localization.auth;

  const [email, setEmail] = useState(defaultEmail);
  const [matched, setMatched] = useState<SsoDiscoverResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const stopMonitorRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopMonitorRef.current?.(), []);

  if (!capabilities.sso) return null;

  const slot = (name: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(name, base, providerClassNames, classNames);

  async function handleDiscover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !email.trim()) return;
    setError("");
    setNotice("");
    setMatched(null);
    let popup: Window | null = null;
    if (oauthPopup) {
      try {
        popup = openOAuthPopupWindow(t.oauthPopupBlocked);
      } catch (err) {
        const errObj = err instanceof Error ? err : new Error(String(err));
        setError(resolveLocalizedError(err, localization));
        onError?.(errObj);
        return;
      }
    }
    setBusy(true);

    try {
      const res = await client.sso.discover({
        email: email.trim(),
        ...(clientId ? { clientId } : {}),
      });
      if (!res.matched || !res.providerId) {
        closeOAuthPopupSafely(popup);
        setNotice(t.ssoNotMatched);
        setBusy(false);
        return;
      }
      setMatched(res);
      const targetCallback = oauthPopup
        ? buildPopupOAuthCallbackUrl({ callbackURL, bffBasePath })
        : callbackURL;
      const signInRes = await client.sso.signIn({
        providerId: res.providerId,
        email: email.trim(),
        ...(targetCallback ? { callbackURL: targetCallback } : {}),
      });
      if (signInRes.url && oauthPopup && popup) {
        stopMonitorRef.current?.();
        stopMonitorRef.current = navigateAndMonitorOAuthPopup(popup, signInRes.url, () => {
          setBusy(false);
        });
        return;
      }
      if (signInRes.url && typeof window !== "undefined") {
        if (!navigateSafely(signInRes.url, undefined, { allowExternalHttp: true })) {
          throw new Error("Blocked unsafe SSO redirect URL");
        }
        return;
      }
      closeOAuthPopupSafely(popup);
      setBusy(false);
    } catch (err) {
      closeOAuthPopupSafely(popup);
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      setBusy(false);
      onError?.(errObj);
    }
  }

  return (
    <form
      onSubmit={handleDiscover}
      data-band-auth-sso=""
      className={cn("ba:grid ba:gap-2", className)}
      style={{ display: "grid", gap: "0.5rem" }}
    >
      <Label className={slot("label", "ba:text-xs")}>
        <span>{t.ssoTitle}</span>
      </Label>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <Input
          type="email"
          required
          placeholder={localization.signIn.emailPlaceholder}
          value={email}
          disabled={busy}
          onChange={(e) => setEmail(e.target.value)}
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
          <Building2 className="ba:size-4 ba:mr-1" aria-hidden="true" />
          <span>{busy ? localization.signIn.sending : t.ssoButton}</span>
        </Button>
      </div>
      {matched?.matched && (
        <div role="status" className={slot("notice")} style={alertInfoStyle}>
          {formatMessage(t.ssoRedirecting, {
            provider: resolveProviderLabel(
              localization,
              matched.providerId ?? "",
              matched.displayName || matched.domain || matched.providerId || "SSO",
            ),
          })}
        </div>
      )}
      {notice && (
        <div role="status" className={slot("notice")} style={alertInfoStyle}>
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className={slot("error")} style={alertErrorStyle}>
          {error}
        </div>
      )}
    </form>
  );
}
