/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type FormEvent, type JSX } from "react";
import type { AccountProfileResponse } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@idp/ui";
import { useBandAuth, useSession } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  cardStyle,
  inputStyle,
  outlineButtonStyle,
  primaryButtonStyle,
} from "../styles.js";

export interface EmailCardProps {
  profile?: AccountProfileResponse | null;
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 邮箱管理卡片：展示邮箱与验证状态、请求更换邮箱、令牌确认及冲突合并确认。
 */
export function EmailCard({
  profile,
  onUpdate,
  onError,
  className,
  classNames,
}: EmailCardProps): JSX.Element {
  const { client, refreshSession, localization, classNames: providerClassNames } = useBandAuth();
  const { user } = useSession();
  const t = localization.account;

  const [newEmail, setNewEmail] = useState("");
  const [token, setToken] = useState("");
  const [requiresMerge, setRequiresMerge] = useState(
    Boolean(profile?.pendingEmailChange?.requiresMergeConfirmation),
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  const displayEmail = profile?.user?.email ?? user?.email ?? null;
  const emailVerified = profile?.user?.emailVerified ?? Boolean(user?.emailVerified);
  const isSynthetic = Boolean(profile?.user?.isSyntheticEmail);
  const pendingChange = profile?.pendingEmailChange;

  async function handleRequestChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !newEmail.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await client.requestEmailChange({ newEmail: newEmail.trim() });
      setStatus({ type: "success", text: `${t.requestEmailChange} (${res.status})` });
      setNewEmail("");
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !token.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await client.confirmEmailChange({ token: token.trim() });
      setStatus({ type: "success", text: res.email });
      setToken("");
      setRequiresMerge(false);
      await Promise.all([refreshSession(), onUpdate?.()]);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "email_conflict_requires_confirmation") {
        setRequiresMerge(true);
      }
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleMerge(confirmMerge: boolean) {
    if (busy || !token.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await client.confirmEmailMerge({ token: token.trim(), confirmMerge });
      setStatus({ type: "success", text: res.email });
      setRequiresMerge(false);
      setToken("");
      await Promise.all([refreshSession(), onUpdate?.()]);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-email-card="" className={slot("card", className)} style={{ ...cardStyle, maxWidth: "100%" }}>
      <CardHeader className={slot("header")} style={{ marginBottom: "0.75rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
            {t.emailTitle}
          </CardTitle>
          <Badge variant={emailVerified ? "secondary" : "outline"} className={slot("badge")}>
            {emailVerified ? t.emailVerifiedBadge : t.emailUnverifiedBadge}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className={slot("content")} style={{ display: "grid", gap: "0.75rem" }}>
        {displayEmail && <div style={{ fontSize: "0.875rem", fontWeight: 500 }}>{displayEmail}</div>}
        {isSynthetic && (
          <div role="status" className={slot("notice")} style={alertInfoStyle}>
            {t.syntheticEmailHint}
          </div>
        )}
        {pendingChange && (
          <div role="status" className={slot("notice")} style={alertInfoStyle}>
            {pendingChange.currentEmail} → {pendingChange.newEmail} ({pendingChange.status})
          </div>
        )}
        {status && (
          <div
            role={status.type === "error" ? "alert" : "status"}
            className={slot(status.type === "error" ? "error" : "notice")}
            style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
          >
            {status.text}
          </div>
        )}

        <form onSubmit={handleRequestChange} style={{ display: "flex", gap: "0.5rem" }}>
          <Input
            type="email"
            required
            placeholder={t.newEmailPlaceholder}
            value={newEmail}
            disabled={busy}
            onChange={(e) => setNewEmail(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          <Button
            type="submit"
            disabled={busy}
            className={cn(slot("primaryButton"), slot("button"))}
            style={{ ...primaryButtonStyle, width: "auto", whiteSpace: "nowrap" }}
          >
            {t.requestEmailChange}
          </Button>
        </form>

        <form onSubmit={handleConfirmChange} style={{ display: "flex", gap: "0.5rem" }}>
          <Input
            type="text"
            required
            placeholder={t.emailChangeTokenPlaceholder}
            value={token}
            disabled={busy}
            onChange={(e) => setToken(e.target.value)}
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
            {t.confirmEmailChange}
          </Button>
        </form>

        {(requiresMerge || pendingChange?.requiresMergeConfirmation) && (
          <div role="alert" style={{ ...alertInfoStyle, display: "grid", gap: "0.5rem" }}>
            <div style={{ fontWeight: 600 }}>{t.mergeConflictTitle}</div>
            <div style={{ fontSize: "0.75rem", color: "var(--idp-muted)" }}>{t.mergeConflictHint}</div>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void handleMerge(true)}
                style={{ ...primaryButtonStyle, width: "auto" }}
              >
                {t.confirmMergeButton}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void handleMerge(false)}
                style={{ ...outlineButtonStyle, width: "auto" }}
              >
                {t.cancelMergeButton}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
