import { useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertTriangle,
  CheckCircle2,
  Fingerprint,
  Globe,
  KeyRound,
  Laptop,
  Link2,
  LogOut,
  Mail,
  ShieldCheck,
  Trash2,
  User,
} from "lucide-react";
import { APP_HOST, APP_NAME } from "@/lib/app-config";
import {
  AccountApiError,
  SYNTHETIC_EMAIL_DOMAIN,
  accountApi,
  deletePasskeyCredential,
  getAuthBaseUrl,
  isReservedSyntheticEmail,
  listUserPasskeys,
  registerPasskeyCredential,
  type AccountProfileResponse,
  type UserPasskeyItem,
} from "@/lib/auth-api";
import { safeNavigate } from "@/lib/safe-navigate";

type AccountTab = "profile" | "security" | "methods" | "devices" | "deletion";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return iso;
  }
}

export default function AccountPage() {
  const [profile, setProfile] = useState<AccountProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [activeTab, setActiveTab] = useState<AccountTab>("profile");
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // 1. 资料与改邮箱
  const [displayName, setDisplayName] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  const [newEmail, setNewEmail] = useState("");
  const [emailToken, setEmailToken] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    return p.get("email_change_token") || p.get("merge_token") || "";
  });
  const [isMergeMode, setIsMergeMode] = useState(() =>
    new URLSearchParams(window.location.search).has("merge_token"),
  );
  const [confirmMergeChecked, setConfirmMergeChecked] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);

  // 2. 改密与 2FA
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauthUri: string;
    backupCodes: string[];
  } | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState("");
  const [disableTotpCode, setDisableTotpCode] = useState("");
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);

  // 3. 登录方式 / 设备 / 站点操作态与 Passkey
  const [busyKey, setBusyKey] = useState("");
  const [passkeys, setPasskeys] = useState<UserPasskeyItem[]>([]);
  const [passkeyName, setPasskeyName] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);

  // 4. 注销冷静期
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirmChecked, setDeleteConfirmChecked] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    document.title = `账号自助中心 · ${APP_NAME}`;
    if (window.location.hash === "#deletion") {
      setActiveTab("deletion");
    }
  }, []);

  async function loadProfile() {
    setLoading(true);
    setLoadError("");
    try {
      // 先通过 /get-session 检查登录态（未登录返回 200 null，避免浏览器控制台产生 401 噪音）
      const sessRes = await fetch(`${getAuthBaseUrl()}/get-session`, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const sessPayload = (await sessRes.json().catch(() => null)) as { user?: { id?: string } } | null;
      if (!sessPayload?.user?.id) {
        safeNavigate(`/login?return_to=${encodeURIComponent("/account")}`);
        return;
      }

      const [data, pkList] = await Promise.all([
        accountApi.getProfile(),
        listUserPasskeys().catch(() => []),
      ]);
      setProfile(data);
      setPasskeys(pkList);
      setDisplayName(data.user.name);
      if (data.pendingEmailChange?.requiresMergeConfirmation) {
        setIsMergeMode(true);
      }
    } catch (err) {
      if (err instanceof AccountApiError && err.status === 401) {
        safeNavigate(`/login?return_to=${encodeURIComponent("/account")}`);
        return;
      }
      setLoadError(err instanceof Error ? err.message : "加载账号信息失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProfile();
  }, []);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    setSavingProfile(true);
    try {
      await accountApi.updateProfile(displayName.trim());
      setBanner({ type: "success", text: "个人资料已更新" });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "保存资料失败" });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleRequestEmailChange(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    const trimmed = newEmail.trim();
    if (isReservedSyntheticEmail(trimmed)) {
      setBanner({
        type: "error",
        text: `禁止使用平台保留合成邮箱域（${SYNTHETIC_EMAIL_DOMAIN}）`,
      });
      return;
    }
    setEmailBusy(true);
    try {
      await accountApi.requestEmailChange(trimmed);
      setIsMergeMode(false);
      setBanner({
        type: "success",
        text: `已向 ${trimmed} 发送更改邮箱验证邮件，请在下方输入邮件中的确认令牌完成变更。`,
      });
      await loadProfile();
    } catch (err) {
      if (err instanceof AccountApiError && err.code === "email_conflict_requires_confirmation") {
        setIsMergeMode(true);
        setBanner({
          type: "error",
          text: "目标邮箱已被其他账号占用（未做静默覆盖）。已发送本人确认合并口令，请在下方勾选并输入令牌确认合并。",
        });
        await loadProfile();
      } else {
        setBanner({ type: "error", text: err instanceof Error ? err.message : "改邮箱申请失败" });
      }
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleConfirmEmail(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    const tok = emailToken.trim();
    if (!tok) {
      setBanner({ type: "error", text: "请输入邮件中的确认令牌" });
      return;
    }
    setEmailBusy(true);
    try {
      if (isMergeMode) {
        if (!confirmMergeChecked) {
          setBanner({ type: "error", text: "请先勾选确认两个账号均归属本人且同意合并" });
          setEmailBusy(false);
          return;
        }
        const res = await accountApi.confirmEmailMerge(tok, true);
        setBanner({ type: "success", text: `已完成本人确认合并，当前邮箱已更新为 ${res.email}` });
      } else {
        const res = await accountApi.confirmEmailChange(tok);
        setBanner({ type: "success", text: `邮箱已更新并验证为 ${res.email}` });
      }
      setNewEmail("");
      setEmailToken("");
      setConfirmMergeChecked(false);
      setIsMergeMode(false);
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "邮箱确认失败" });
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    if (newPassword.length < 12 || newPassword.length > 128) {
      setBanner({ type: "error", text: "新密码长度必须为 12–128 位" });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setBanner({ type: "error", text: "两次输入的新密码不一致" });
      return;
    }
    setPasswordBusy(true);
    try {
      const res = await accountApi.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setBanner({
        type: "success",
        text: `密码修改成功，已使 ${res.revokedOtherSessions} 个其他设备会话失效并通知已授权站点。`,
      });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "修改密码失败" });
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleSetup2fa() {
    setBanner(null);
    setTwoFactorBusy(true);
    try {
      const res = await accountApi.setup2fa();
      setTotpSetup(res);
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "初始化 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleVerify2fa(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    setTwoFactorBusy(true);
    try {
      await accountApi.verify2fa(totpVerifyCode.trim());
      setTotpSetup(null);
      setTotpVerifyCode("");
      setBanner({ type: "success", text: "已启用 TOTP 双因素认证（2FA）" });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "激活 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleDisable2fa(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    setTwoFactorBusy(true);
    try {
      await accountApi.disable2fa(disableTotpCode.trim());
      setDisableTotpCode("");
      setBanner({ type: "success", text: "已关闭 TOTP 双因素认证" });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "关闭 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleUnlinkMethod(accountId: string) {
    setBanner(null);
    setBusyKey(`unlink:${accountId}`);
    try {
      await accountApi.unlinkMethod(accountId);
      setBanner({ type: "success", text: "已解绑该登录方式" });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "解绑失败" });
    } finally {
      setBusyKey("");
    }
  }

  async function handleRevokeSession(sessionId: string) {
    setBanner(null);
    setBusyKey(`session:${sessionId}`);
    try {
      await accountApi.revokeSession(sessionId);
      setBanner({ type: "success", text: "已强制下线该设备会话并广播撤销事件" });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "踢下线失败" });
    } finally {
      setBusyKey("");
    }
  }

  async function handleRevokeGrant(siteId: string, siteName: string) {
    setBanner(null);
    setBusyKey(`grant:${siteId}`);
    try {
      await accountApi.revokeGrant(siteId);
      setBanner({ type: "success", text: `已撤销站点「${siteName}」的访问授权` });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "撤销授权失败" });
    } finally {
      setBusyKey("");
    }
  }

  async function handleRequestDeletion(e: FormEvent) {
    e.preventDefault();
    setBanner(null);
    if (!deleteConfirmChecked) {
      setBanner({ type: "error", text: "请先勾选确认了解 7 天冷静期与 365 天墓碑保护期规则" });
      return;
    }
    setDeleteBusy(true);
    try {
      const res = await accountApi.requestDeletion(deleteReason.trim());
      setDeleteReason("");
      setDeleteConfirmChecked(false);
      setBanner({
        type: "success",
        text: `已进入 ${res.coolingOffDays} 天注销冷静期（预计删除时间：${formatDateTime(res.scheduledDeleteAt)}），期间可随时撤销。`,
      });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "申请注销失败" });
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleCancelDeletion() {
    setBanner(null);
    setDeleteBusy(true);
    try {
      await accountApi.cancelDeletion();
      setBanner({ type: "success", text: "已成功撤销账号注销申请，账号恢复正常状态" });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "撤销注销失败" });
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleSignOut() {
    await fetch(`${getAuthBaseUrl()}/sign-out`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    safeNavigate("/login");
  }

  const tabs: Array<{ id: AccountTab; label: string; icon: typeof User }> = [
    { id: "profile", label: "资料与邮箱", icon: User },
    { id: "security", label: "密码与 2FA", icon: KeyRound },
    { id: "methods", label: "登录方式", icon: Link2 },
    { id: "devices", label: "设备与授权", icon: Laptop },
    { id: "deletion", label: "注销账号", icon: Trash2 },
  ];

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-6 sm:py-8">
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <ShieldCheck className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight">账号自助中心</h1>
              <p className="truncate text-xs text-muted-foreground">
                {profile?.user.name || `${APP_NAME} 统一身份`} ·{" "}
                {profile?.user.isSyntheticEmail
                  ? "合成占位邮箱（零发信）"
                  : profile?.user.email || APP_HOST}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => safeNavigate("/")}>
              返回首页
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleSignOut()}>
              <LogOut className="mr-1.5 size-3.5" aria-hidden="true" />
              退出登录
            </Button>
          </div>
        </header>

        {banner && (
          <div
            role={banner.type === "error" ? "alert" : "status"}
            aria-live="polite"
            className={`flex items-start gap-2 rounded-md border px-3.5 py-2.5 text-xs ${
              banner.type === "error"
                ? "border-destructive/40 bg-destructive/10 text-destructive"
                : "border-border bg-card text-foreground"
            }`}
          >
            {banner.type === "error" ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        {profile?.deletionRequest && (
          <div
            data-testid="deletion-cooling-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              <span>
                你的账号已进入注销冷静期，预计删除时间：
                <strong>{formatDateTime(profile.deletionRequest.scheduledDeleteAt)}</strong>
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={deleteBusy}
              onClick={() => void handleCancelDeletion()}
            >
              {deleteBusy ? "处理中…" : "立即撤销注销"}
            </Button>
          </div>
        )}

        {loading && !profile ? (
          <Card>
            <CardContent className="py-8 text-center text-xs text-muted-foreground">
              正在加载个人账号安全信息…
            </CardContent>
          </Card>
        ) : loadError ? (
          <Card>
            <CardContent className="space-y-3 py-6 text-center text-xs text-destructive">
              <p>{loadError}</p>
              <Button size="sm" variant="outline" onClick={() => void loadProfile()}>
                重试加载
              </Button>
            </CardContent>
          </Card>
        ) : profile ? (
          <>
            {/* 响应式标签导航（换行适配移动端，零横向溢出） */}
            <nav
              aria-label="自助中心功能导航"
              className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-card p-1.5"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setBanner(null);
                    }}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Tab 1: 个人资料与邮箱 */}
            {activeTab === "profile" && (
              <div className="space-y-4">
                <Card>
                  <CardHeader className="pb-2">
                    <div className="text-sm font-medium">基本资料</div>
                    <p className="text-xs text-muted-foreground">
                      管理你的平台显示名称与租户成员关系状态
                    </p>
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
                              <Badge variant={m.status === "active" ? "default" : "secondary"}>
                                {m.status}
                              </Badge>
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
                      <Badge variant={profile.user.isSyntheticEmail ? "secondary" : "outline"}>
                        {profile.user.isSyntheticEmail
                          ? "合成占位邮箱"
                          : profile.user.emailVerified
                            ? "已验证真实邮箱"
                            : "待验证"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      更改邮箱需验证新邮箱所有权；若目标邮箱已被占用，平台绝不静默覆盖，将引导本人确认合并。
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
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
                      <form
                        className="space-y-3 border-t border-border pt-3"
                        onSubmit={handleConfirmEmail}
                      >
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
                            <span>
                              我确认两个账号均归属本人，同意将冲突账号的登录方式合并至当前账号。
                            </span>
                          </label>
                        )}
                        <Button type="submit" size="sm" disabled={emailBusy}>
                          {emailBusy
                            ? "验证中…"
                            : isMergeMode
                              ? "本人确认合并邮箱"
                              : "确认更换邮箱"}
                        </Button>
                      </form>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Tab 2: 密码、2FA 与 Passkey 入口 */}
            {activeTab === "security" && (
              <div className="space-y-4">
                <Card>
                  <CardHeader className="pb-2">
                    <div className="text-sm font-medium">修改登录密码</div>
                    <p className="text-xs text-muted-foreground">
                      修改密码后，其他设备上的活跃会话将立即失效并向已授权站点发送安全登出事件。
                    </p>
                  </CardHeader>
                  <CardContent>
                    <form className="space-y-3" onSubmit={handleChangePassword}>
                      <div className="space-y-1.5">
                        <Label htmlFor="account-current-password">当前密码</Label>
                        <Input
                          id="account-current-password"
                          type="password"
                          autoComplete="current-password"
                          required
                          value={currentPassword}
                          disabled={passwordBusy}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="account-new-password">新密码（12–128 位）</Label>
                        <Input
                          id="account-new-password"
                          type="password"
                          autoComplete="new-password"
                          minLength={12}
                          maxLength={128}
                          required
                          value={newPassword}
                          disabled={passwordBusy}
                          onChange={(e) => setNewPassword(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="account-confirm-password">确认新密码</Label>
                        <Input
                          id="account-confirm-password"
                          type="password"
                          autoComplete="new-password"
                          minLength={12}
                          maxLength={128}
                          required
                          value={confirmNewPassword}
                          disabled={passwordBusy}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                        />
                      </div>
                      <Button type="submit" size="sm" disabled={passwordBusy}>
                        {passwordBusy ? "更新中…" : "更新密码并踢出其他设备"}
                      </Button>
                    </form>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-medium">双因素认证（TOTP 2FA）</div>
                      <Badge variant={profile.user.twoFactorEnabled ? "default" : "secondary"}>
                        {profile.user.twoFactorEnabled ? "已启用" : "未启用"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      使用身份验证器 App 生成 6 位动态验证码，显著提升账号安全等级。
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {!profile.user.twoFactorEnabled ? (
                      <>
                        {!totpSetup ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={twoFactorBusy}
                            onClick={() => void handleSetup2fa()}
                          >
                            {twoFactorBusy ? "正在生成…" : "启用 TOTP 2FA"}
                          </Button>
                        ) : (
                          <form className="space-y-3" onSubmit={handleVerify2fa}>
                            <div className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-xs">
                              <div className="font-medium">TOTP 密钥（请添加到验证器）</div>
                              <div
                                data-testid="account-totp-secret"
                                className="select-all break-all font-mono text-foreground"
                              >
                                {totpSetup.secret}
                              </div>
                            </div>
                            <div className="space-y-1.5">
                              <Label htmlFor="account-totp-verify">输入 6 位 TOTP 动态码</Label>
                              <Input
                                id="account-totp-verify"
                                inputMode="numeric"
                                maxLength={6}
                                placeholder="000000"
                                required
                                value={totpVerifyCode}
                                onChange={(e) =>
                                  setTotpVerifyCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))
                                }
                              />
                            </div>
                            <Button type="submit" size="sm" disabled={twoFactorBusy}>
                              {twoFactorBusy ? "激活中…" : "确认激活 2FA"}
                            </Button>
                          </form>
                        )}
                      </>
                    ) : (
                      <form className="flex flex-wrap items-end gap-2" onSubmit={handleDisable2fa}>
                        <div className="min-w-[180px] flex-1 space-y-1">
                          <Label htmlFor="account-disable-totp" className="text-xs">
                            输入当前 6 位 TOTP 码关闭 2FA
                          </Label>
                          <Input
                            id="account-disable-totp"
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="000000"
                            value={disableTotpCode}
                            onChange={(e) =>
                              setDisableTotpCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))
                            }
                          />
                        </div>
                        <Button type="submit" size="sm" variant="outline" disabled={twoFactorBusy}>
                          关闭 2FA
                        </Button>
                      </form>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-sm font-medium">
                        <Fingerprint className="size-4" aria-hidden="true" />
                        <span>Passkey 通行密钥</span>
                        <span className="text-xs text-muted-foreground">({passkeys.length})</span>
                      </div>
                      <Badge variant={profile.passkey.enabled ? "default" : "outline"}>
                        {profile.passkey.enabled ? "已开放" : "平台策略未开启"}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    {!profile.passkey.enabled ? (
                      <p className="text-muted-foreground">{profile.passkey.stageHint}</p>
                    ) : (
                      <>
                        <p className="text-muted-foreground">
                          支持硬件密钥或生物识别无密码登录；若您不再使用 Passkey，可通过已绑定的邮箱密码 + 2FA 恢复账号访问。
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            aria-label="Passkey 名称"
                            placeholder="例如：MacBook Touch ID"
                            className="h-8 max-w-xs"
                            value={passkeyName}
                            disabled={passkeyBusy}
                            onChange={(e) => setPasskeyName(e.target.value)}
                          />
                          <Button
                            type="button"
                            size="sm"
                            disabled={passkeyBusy}
                            onClick={async () => {
                              setBanner(null);
                              setPasskeyBusy(true);
                              const res = await registerPasskeyCredential(passkeyName.trim() || undefined);
                              setPasskeyBusy(false);
                              if (!res.ok) {
                                setBanner({ type: "error", text: res.message });
                                return;
                              }
                              setPasskeyName("");
                              setBanner({ type: "success", text: "已成功添加 Passkey 通行密钥" });
                              await loadProfile();
                            }}
                          >
                            {passkeyBusy ? "注册中…" : "添加 Passkey"}
                          </Button>
                        </div>
                        {passkeys.length === 0 ? (
                          <p className="text-muted-foreground">当前账号尚未绑定 Passkey。</p>
                        ) : (
                          <div className="space-y-2">
                            {passkeys.map((pk) => (
                              <div
                                key={pk.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="font-medium text-foreground">
                                    {pk.name || "未命名 Passkey"}
                                  </div>
                                  <div className="truncate text-[11px] text-muted-foreground">
                                    类型：{pk.deviceType} {pk.backedUp ? "· 已同步" : ""}
                                    {pk.createdAt ? ` · 创建于 ${formatDateTime(pk.createdAt)}` : ""}
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={passkeyBusy}
                                  onClick={async () => {
                                    setBanner(null);
                                    setPasskeyBusy(true);
                                    const res = await deletePasskeyCredential(pk.id);
                                    setPasskeyBusy(false);
                                    if (!res.ok) {
                                      setBanner({ type: "error", text: res.message });
                                      return;
                                    }
                                    setBanner({ type: "success", text: "已删除该 Passkey（仍可通过邮箱与 2FA 登录恢复）" });
                                    await loadProfile();
                                  }}
                                >
                                  删除
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Tab 3: 登录方式管理（防锁死） */}
            {activeTab === "methods" && (
              <Card>
                <CardHeader className="pb-2">
                  <div className="text-sm font-medium">已绑定的登录方式</div>
                  <p className="text-xs text-muted-foreground">
                    防锁死保护：账号至少需保留一种可用登录方式，系统会拒绝解绑最后一种登录方式。
                  </p>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {profile.methods.length === 0 ? (
                    <p className="text-xs text-muted-foreground">暂无已绑定的登录方式记录。</p>
                  ) : (
                    profile.methods.map((method) => (
                      <div
                        key={method.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 font-medium text-foreground">
                            <span>{method.label}</span>
                            {!method.canUnlink && (
                              <Badge variant="secondary" className="text-[10px]">
                                唯一登录方式（防锁死保护）
                              </Badge>
                            )}
                          </div>
                          <div className="truncate text-muted-foreground">
                            标识：{method.accountId} · 绑定于 {formatDateTime(method.createdAt)}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyKey === `unlink:${method.id}`}
                          onClick={() => void handleUnlinkMethod(method.id)}
                        >
                          {busyKey === `unlink:${method.id}` ? "解绑中…" : "解绑"}
                        </Button>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            )}

            {/* Tab 4: 活跃设备与已授权站点 */}
            {activeTab === "devices" && (
              <div className="space-y-4">
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-1.5 text-sm font-medium">
                      <Laptop className="size-4" aria-hidden="true" />
                      活跃设备会话（{profile.sessions.length}）
                    </div>
                    <p className="text-xs text-muted-foreground">
                      会话状态以服务端 D1 为准，踢下线后立即失效并向关联站点发送单会话撤销通知。
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {profile.sessions.map((s) => (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 font-medium">
                            <span className="font-mono text-[11px]">{s.id.slice(0, 14)}…</span>
                            {s.isCurrent && <Badge variant="default">当前设备</Badge>}
                          </div>
                          <div className="truncate text-muted-foreground">
                            IP：{s.ipAddress || "未知"} · 登录于 {formatDateTime(s.createdAt)}
                          </div>
                        </div>
                        {!s.isCurrent && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyKey === `session:${s.id}`}
                            onClick={() => void handleRevokeSession(s.id)}
                          >
                            {busyKey === `session:${s.id}` ? "下线中…" : "踢下线"}
                          </Button>
                        )}
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-1.5 text-sm font-medium">
                      <Globe className="size-4" aria-hidden="true" />
                      已授权站点（{profile.authorizedSites.length}）
                    </div>
                    <p className="text-xs text-muted-foreground">
                      撤销授权后，该站点的访问令牌将立即失效并收到安全登出通知。
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {profile.authorizedSites.length === 0 ? (
                      <p className="text-xs text-muted-foreground">当前没有已授权的第三方站点。</p>
                    ) : (
                      profile.authorizedSites.map((site) => (
                        <div
                          key={site.siteId}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-medium text-foreground">{site.displayName}</div>
                            <div className="truncate text-muted-foreground">
                              {site.tenantName ? `${site.tenantName} · ` : ""}
                              {site.domain || site.clientId} · 授权于 {formatDateTime(site.grantedAt)}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyKey === `grant:${site.siteId}`}
                            onClick={() => void handleRevokeGrant(site.siteId, site.displayName)}
                          >
                            {busyKey === `grant:${site.siteId}` ? "撤销中…" : "撤销授权"}
                          </Button>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Tab 5: 注销冷静期与撤销 */}
            {activeTab === "deletion" && (
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-destructive">
                    <Trash2 className="size-4" aria-hidden="true" />
                    注销账号（冷静期与防复活墓碑）
                  </div>
                  <p className="text-xs text-muted-foreground">
                    提交注销申请后将进入 7 天冷静期；冷静期内可随时撤销。到期后账号将被永久删除，且邮箱/手机号/微信标识将写入 365 天 HMAC 墓碑，防止被他人抢注复活。
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  {profile.deletionRequest ? (
                    <div className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-xs">
                      <div className="font-medium text-destructive">注销冷静期生效中</div>
                      <p className="text-muted-foreground">
                        申请时间：{formatDateTime(profile.deletionRequest.requestedAt)}
                        <br />
                        预计永久删除时间：
                        <strong className="text-foreground">
                          {formatDateTime(profile.deletionRequest.scheduledDeleteAt)}
                        </strong>
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={deleteBusy}
                        onClick={() => void handleCancelDeletion()}
                      >
                        {deleteBusy ? "正在撤销…" : "撤销注销申请"}
                      </Button>
                    </div>
                  ) : (
                    <form className="space-y-3" onSubmit={handleRequestDeletion}>
                      <div className="space-y-1.5">
                        <Label htmlFor="deletion-reason">注销原因（可选）</Label>
                        <Input
                          id="deletion-reason"
                          placeholder="例如：不再使用该平台服务"
                          maxLength={200}
                          value={deleteReason}
                          disabled={deleteBusy}
                          onChange={(e) => setDeleteReason(e.target.value)}
                        />
                      </div>
                      <label className="flex items-start gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={deleteConfirmChecked}
                          onChange={(e) => setDeleteConfirmChecked(e.target.checked)}
                        />
                        <span>
                          我已知晓：冷静期届满后账号将永久删除且 365 天内原标识符不可重新注册。
                        </span>
                      </label>
                      <Button
                        type="submit"
                        size="sm"
                        variant="destructive"
                        disabled={deleteBusy}
                      >
                        {deleteBusy ? "提交中…" : "申请注销账号（进入冷静期）"}
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
