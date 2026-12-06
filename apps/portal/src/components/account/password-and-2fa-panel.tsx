import { useState, type FormEvent } from "react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Label,
  MetadataRow,
  StatusText,
} from "@idp/ui";
import { Fingerprint } from "lucide-react";
import {
  accountApi,
  deletePasskeyCredential,
  registerPasskeyCredential,
  type AccountProfileResponse,
  type UserPasskeyItem,
} from "@/lib/auth-api";
import { formatDateTime, type AccountBanner } from "./types.ts";

export interface PasswordAnd2faPanelProps {
  profile: AccountProfileResponse;
  passkeys: UserPasskeyItem[];
  onBanner: (banner: AccountBanner | null) => void;
  onReload: () => Promise<void>;
}

export function PasswordAnd2faPanel({
  profile,
  passkeys,
  onBanner,
  onReload,
}: PasswordAnd2faPanelProps) {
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

  const [passkeyName, setPasskeyName] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    onBanner(null);
    if (newPassword.length < 8 || newPassword.length > 128) {
      onBanner({ type: "error", text: "新密码长度必须为 8–128 位" });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      onBanner({ type: "error", text: "两次输入的新密码不一致" });
      return;
    }
    setPasswordBusy(true);
    try {
      const res = await accountApi.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      onBanner({
        type: "success",
        text: `密码修改成功，已使 ${res.revokedOtherSessions} 个其他设备会话失效并通知已授权站点。`,
      });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "修改密码失败" });
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleSetup2fa() {
    onBanner(null);
    setTwoFactorBusy(true);
    try {
      const res = await accountApi.setup2fa();
      setTotpSetup(res);
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "初始化 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleVerify2fa(e: FormEvent) {
    e.preventDefault();
    onBanner(null);
    setTwoFactorBusy(true);
    try {
      await accountApi.verify2fa(totpVerifyCode.trim());
      setTotpSetup(null);
      setTotpVerifyCode("");
      onBanner({ type: "success", text: "已启用 TOTP 双因素认证（2FA）" });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "激活 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleDisable2fa(e: FormEvent) {
    e.preventDefault();
    onBanner(null);
    setTwoFactorBusy(true);
    try {
      await accountApi.disable2fa(disableTotpCode.trim());
      setDisableTotpCode("");
      onBanner({ type: "success", text: "已关闭 TOTP 双因素认证" });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "关闭 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  return (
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
              <Label htmlFor="account-new-password">新密码（8–128 位）</Label>
              <Input
                id="account-new-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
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
                minLength={8}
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
            <StatusText
              tone={profile.user.twoFactorEnabled ? "nominal" : "neutral"}
              label={profile.user.twoFactorEnabled ? "已启用" : "未启用"}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            使用身份验证器 App 生成 6 位动态验证码，显著提升账号安全等级。
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {!profile.user.twoFactorEnabled ? (
            !totpSetup ? (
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
                <div className="space-y-1 rounded-md border border-border bg-[var(--surface-header)] p-3 text-xs">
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
                    className="font-mono tabular-nums"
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
            )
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
                  className="font-mono tabular-nums"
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
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                ({passkeys.length})
              </span>
            </div>
            <StatusText
              tone={profile.passkey.enabled ? "nominal" : "neutral"}
              label={profile.passkey.enabled ? "已开放" : "平台策略未开启"}
            />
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
                    onBanner(null);
                    setPasskeyBusy(true);
                    const res = await registerPasskeyCredential(passkeyName.trim() || undefined);
                    setPasskeyBusy(false);
                    if (!res.ok) {
                      onBanner({ type: "error", text: res.message });
                      return;
                    }
                    setPasskeyName("");
                    onBanner({ type: "success", text: "已成功添加 Passkey 通行密钥" });
                    await onReload();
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
                      <div className="min-w-0 space-y-1">
                        <div className="font-medium text-foreground">{pk.name || "未命名 Passkey"}</div>
                        <MetadataRow
                          items={[
                            { label: "类型", value: pk.deviceType },
                            ...(pk.backedUp ? [{ label: "同步", value: "已同步" }] : []),
                            ...(pk.createdAt
                              ? [{ label: "创建于", value: formatDateTime(pk.createdAt), mono: true }]
                              : []),
                          ]}
                        />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={passkeyBusy}
                        onClick={async () => {
                          onBanner(null);
                          setPasskeyBusy(true);
                          const res = await deletePasskeyCredential(pk.id);
                          setPasskeyBusy(false);
                          if (!res.ok) {
                            onBanner({ type: "error", text: res.message });
                            return;
                          }
                          onBanner({
                            type: "success",
                            text: "已删除该 Passkey（仍可通过邮箱与 2FA 登录恢复）",
                          });
                          await onReload();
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
  );
}
