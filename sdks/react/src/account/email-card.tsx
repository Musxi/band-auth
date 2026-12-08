/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useState, type FormEvent, type JSX } from "react";
import type { AccountProfileResponse } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@idp/ui/atoms";
import { useBandAuth, useSession } from "../auth-context.js";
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
  const { client, locale, refreshSession, localization, classNames: providerClassNames } =
    useBandAuth();
  const { user } = useSession();
  const t = localization.account;
  const isEn = locale === "en-US";

  const [newEmail, setNewEmail] = useState("");
  const [token, setToken] = useState("");
  const [requiresMerge, setRequiresMerge] = useState(
    Boolean(profile?.pendingEmailChange?.requiresMergeConfirmation),
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    setRequiresMerge(Boolean(profile?.pendingEmailChange?.requiresMergeConfirmation));
  }, [profile?.pendingEmailChange?.requiresMergeConfirmation]);

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  const displayEmail = profile?.user?.email ?? user?.email ?? null;
  const emailVerified = profile?.user?.emailVerified ?? Boolean(user?.emailVerified);
  const isSynthetic = Boolean(profile?.user?.isSyntheticEmail);
  const pendingChange = profile?.pendingEmailChange;

  function isEmailConflictError(err: unknown): boolean {
    if (!err || typeof err !== "object") return false;
    const record = err as { status?: number; code?: string; error?: string };
    return (
      record.code === "email_conflict_requires_confirmation" ||
      record.error === "email_conflict_requires_confirmation" ||
      (record.status === 409 &&
        (record.code?.includes("conflict") || record.error?.includes("conflict") || false))
    );
  }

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
      if (isEmailConflictError(err)) {
        setRequiresMerge(true);
        setStatus({
          type: "error",
          text:
            errObj.message ||
            (isEn
              ? "Target email belongs to another account. Enter the confirmation token sent to that email below to merge or cancel."
              : "目标邮箱已被其他账号使用。请查收发送至目标邮箱的确认令牌，并在下方输入后确认合并或取消。"),
        });
        await onUpdate?.();
      } else {
        setStatus({ type: "error", text: errObj.message || localization.common.unknownError });
      }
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
      const errObj = err instanceof Error ? err : new Error(String(err));
      if (isEmailConflictError(err)) {
        setRequiresMerge(true);
        await onUpdate?.();
      }
      setStatus({ type: "error", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleMerge(confirmMerge: boolean) {
    if (busy) return;
    const trimmedToken = token.trim();
    if (confirmMerge && !trimmedToken) {
      setStatus({
        type: "error",
        text: isEn
          ? "Please enter the merge confirmation token from the target email in the token field above before confirming."
          : "请先从目标邮箱收到的确认邮件中复制合并令牌，填入上方「确认令牌」输入框后再点击确认合并。",
      });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const res = await client.confirmEmailMerge({
        ...(trimmedToken ? { token: trimmedToken } : {}),
        confirmMerge,
      });
      setStatus({
        type: "success",
        text: confirmMerge
          ? res.email || t.confirmMergeButton
          : isEn
            ? "Pending email merge cancelled."
            : "已取消待合并的邮箱变更请求。",
      });
      setRequiresMerge(false);
      setToken("");
      await Promise.all([refreshSession(), onUpdate?.()]);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      const fallbackMissingToken =
        !trimmedToken && !confirmMerge
          ? isEn
            ? "Enter the confirmation token from your email to cancel this merge request, or wait for it to expire."
            : "当前页面缺少合并令牌（刷新后需重新输入）：请填入邮件中的确认令牌后再取消合并，或等待请求自动过期。"
          : errObj.message || localization.common.unknownError;
      setStatus({ type: "error", text: fallbackMissingToken });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-email-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
            {t.emailTitle}
          </CardTitle>
          <Badge variant={emailVerified ? "secondary" : "outline"} className={slot("badge")}>
            {emailVerified ? t.emailVerifiedBadge : t.emailUnverifiedBadge}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className={slot("content")} style={{ ...panelBodyStyle, display: "grid", gap: "0.75rem" }}>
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

        <form onSubmit={handleRequestChange} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <Input
            type="email"
            required
            placeholder={t.newEmailPlaceholder}
            value={newEmail}
            disabled={busy}
            onChange={(e) => setNewEmail(e.target.value)}
            className={slot("input")}
            style={{ ...inputStyle, flex: 1, minWidth: 0 }}
          />
          <Button
            type="submit"
            disabled={busy}
            className={cn(slot("primaryButton"), slot("button"))}
            style={{
              ...primaryButtonStyle,
              width: "auto",
              minWidth: "120px",
              flexShrink: 0,
              justifyContent: "center",
              whiteSpace: "nowrap",
            }}
          >
            {t.requestEmailChange}
          </Button>
        </form>

        <form onSubmit={handleConfirmChange} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <Input
            type="text"
            required
            placeholder={t.emailChangeTokenPlaceholder}
            value={token}
            disabled={busy}
            onChange={(e) => setToken(e.target.value)}
            className={slot("input")}
            style={{ ...inputStyle, flex: 1, minWidth: 0 }}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={busy}
            className={cn(slot("outlineButton"), slot("button"))}
            style={{
              ...outlineButtonStyle,
              width: "auto",
              minWidth: "120px",
              flexShrink: 0,
              justifyContent: "center",
              whiteSpace: "nowrap",
            }}
          >
            {t.confirmEmailChange}
          </Button>
        </form>

        {(requiresMerge || pendingChange?.requiresMergeConfirmation) && (
          <div role="alert" style={{ ...alertInfoStyle, display: "grid", gap: "0.5rem" }}>
            <div style={{ fontWeight: 600 }}>{t.mergeConflictTitle}</div>
            <div style={{ fontSize: "0.75rem", color: "var(--muted-foreground, #5B677A)" }}>{t.mergeConflictHint}</div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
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
