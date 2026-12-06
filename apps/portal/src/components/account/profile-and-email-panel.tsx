import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, CardContent, CardHeader, Input, Label, StatusText } from "@idp/ui";
import { Mail } from "lucide-react";
import {
  AccountApiError,
  SYNTHETIC_EMAIL_DOMAIN,
  accountApi,
  isReservedSyntheticEmail,
  type AccountProfileResponse,
} from "@/lib/auth-api";
import type { AccountBanner } from "./types.ts";

export interface ProfileAndEmailPanelProps {
  profile: AccountProfileResponse;
  onBanner: (banner: AccountBanner | null) => void;
  onReload: () => Promise<void>;
}

export function ProfileAndEmailPanel({
  profile,
  onBanner,
  onReload,
}: ProfileAndEmailPanelProps) {
  const [displayName, setDisplayName] = useState(profile.user.name);
  const [savingProfile, setSavingProfile] = useState(false);

  const [newEmail, setNewEmail] = useState("");
  const [emailToken, setEmailToken] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    return p.get("email_change_token") || p.get("merge_token") || "";
  });
  const [isMergeMode, setIsMergeMode] = useState(
    () =>
      new URLSearchParams(window.location.search).has("merge_token") ||
      Boolean(profile.pendingEmailChange?.requiresMergeConfirmation),
  );
  const [confirmMergeChecked, setConfirmMergeChecked] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);

  useEffect(() => {
    setDisplayName(profile.user.name);
    if (profile.pendingEmailChange?.requiresMergeConfirmation) {
      setIsMergeMode(true);
    }
  }, [profile.user.name, profile.pendingEmailChange?.requiresMergeConfirmation]);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    onBanner(null);
    setSavingProfile(true);
    try {
      await accountApi.updateProfile(displayName.trim());
      onBanner({ type: "success", text: "个人资料已更新" });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "保存资料失败" });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleRequestEmailChange(e: FormEvent) {
    e.preventDefault();
    onBanner(null);
    const trimmed = newEmail.trim();
    if (isReservedSyntheticEmail(trimmed)) {
      onBanner({
        type: "error",
        text: `禁止使用平台保留合成邮箱域（${SYNTHETIC_EMAIL_DOMAIN}）`,
      });
      return;
    }
    setEmailBusy(true);
    try {
      await accountApi.requestEmailChange(trimmed);
      setIsMergeMode(false);
      onBanner({
        type: "success",
        text: `已向 ${trimmed} 发送更改邮箱验证邮件，请在下方输入邮件中的确认令牌完成变更。`,
      });
      await onReload();
    } catch (err) {
      if (err instanceof AccountApiError && err.code === "email_conflict_requires_confirmation") {
        setIsMergeMode(true);
        onBanner({
          type: "error",
          text: "目标邮箱已被其他账号占用（未做静默覆盖）。已发送本人确认合并口令，请在下方勾选并输入令牌确认合并。",
        });
        await onReload();
      } else {
        onBanner({ type: "error", text: err instanceof Error ? err.message : "改邮箱申请失败" });
      }
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleConfirmEmail(e: FormEvent) {
    e.preventDefault();
    onBanner(null);
    const tok = emailToken.trim();
    if (!tok) {
      onBanner({ type: "error", text: "请输入邮件中的确认令牌" });
      return;
    }
    setEmailBusy(true);
    try {
      if (isMergeMode) {
        if (!confirmMergeChecked) {
          onBanner({ type: "error", text: "请先勾选确认两个账号均归属本人且同意合并" });
          setEmailBusy(false);
          return;
        }
        const res = await accountApi.confirmEmailMerge(tok, true);
        onBanner({ type: "success", text: `已完成本人确认合并，当前邮箱已更新为 ${res.email}` });
      } else {
        const res = await accountApi.confirmEmailChange(tok);
        onBanner({ type: "success", text: `邮箱已更新并验证为 ${res.email}` });
      }
      setNewEmail("");
      setEmailToken("");
      setConfirmMergeChecked(false);
      setIsMergeMode(false);
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "邮箱确认失败" });
    } finally {
      setEmailBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">基本资料</div>
          <p className="text-xs text-muted-foreground">管理你的平台显示名称与租户成员关系状态</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <form className="space-y-3" onSubmit={handleSaveProfile}>
            <div className="space-y-1.5">
              <Label htmlFor="account-display-name">显示名称</Label>
              <Input
                id="account-display-name"
                value={displayName}
                maxLength={80}
                required
                disabled={savingProfile}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm" disabled={savingProfile}>
              {savingProfile ? "保存中…" : "保存资料"}
            </Button>
          </form>

          {profile.memberships.length > 0 && (
            <div className="space-y-2 border-t border-border pt-3">
              <div className="text-xs font-medium">已加入的机构（租户成员关系）</div>
              <div className="space-y-1.5">
                {profile.memberships.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs"
                  >
                    <span className="font-medium">{m.tenantName}</span>
                    <StatusText
                      tone={m.status === "active" ? "nominal" : "warning"}
                      label={m.status}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <Mail className="size-4" aria-hidden="true" />
              邮箱管理与安全变更
            </div>
            <StatusText
              tone={
                profile.user.isSyntheticEmail
                  ? "neutral"
                  : profile.user.emailVerified
                    ? "nominal"
                    : "warning"
              }
              label={
                profile.user.isSyntheticEmail
                  ? "合成占位邮箱"
                  : profile.user.emailVerified
                    ? "已验证真实邮箱"
                    : "待验证"
              }
            />
          </div>
          <p className="text-xs text-muted-foreground">
            更改邮箱需验证新邮箱所有权；若目标邮箱已被占用，平台绝不静默覆盖，将引导本人确认合并。
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md border border-border bg-[var(--surface-header)] px-3 py-2 text-xs">
            当前邮箱：
            <strong className="ml-1 text-foreground">
              {profile.user.isSyntheticEmail
                ? "未绑定真实邮箱（合成邮箱隔离中）"
                : profile.user.email}
            </strong>
          </div>

          <form className="space-y-3" onSubmit={handleRequestEmailChange}>
            <div className="space-y-1.5">
              <Label htmlFor="account-new-email">新邮箱地址</Label>
              <Input
                id="account-new-email"
                type="email"
                placeholder="new-email@example.com"
                required
                value={newEmail}
                disabled={emailBusy}
                onChange={(e) => setNewEmail(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={emailBusy}>
              {emailBusy ? "提交中…" : "发送更改邮箱确认邮件"}
            </Button>
          </form>

          {(profile.pendingEmailChange || emailToken || isMergeMode) && (
            <form className="space-y-3 border-t border-border pt-3" onSubmit={handleConfirmEmail}>
              <div className="text-xs font-medium">
                {isMergeMode ? "本人确认合并（检测到邮箱冲突）" : "输入新邮箱确认令牌"}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="account-email-token">确认令牌</Label>
                <Input
                  id="account-email-token"
                  placeholder="粘贴邮件收到的确认令牌"
                  value={emailToken}
                  disabled={emailBusy}
                  onChange={(e) => setEmailToken(e.target.value)}
                />
              </div>
              {isMergeMode && (
                <label className="flex items-start gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={confirmMergeChecked}
                    onChange={(e) => setConfirmMergeChecked(e.target.checked)}
                  />
                  <span>我确认两个账号均归属本人，同意将冲突账号的登录方式合并至当前账号。</span>
                </label>
              )}
              <Button type="submit" size="sm" disabled={emailBusy}>
                {emailBusy ? "验证中…" : isMergeMode ? "本人确认合并邮箱" : "确认更换邮箱"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
