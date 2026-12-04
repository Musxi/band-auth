import { useState, type FormEvent } from "react";
import type { IdpClient, UserPasskeyItem } from "@idp/js";
import { inputStyle, outlineButtonStyle, primaryButtonStyle } from "./styles.js";

export interface UserProfileSecurityProps {
  client: IdpClient;
  twoFactorEnabled: boolean;
  passkeys: UserPasskeyItem[];
  onReload: () => Promise<void>;
  onStatus: (status: { type: "success" | "error"; text: string } | null) => void;
}

/**
 * 个人中心安全子面板：改密、TOTP 双因素认证与 Passkey 管理。
 */
export function UserProfileSecurity({
  client,
  twoFactorEnabled,
  passkeys,
  onReload,
  onStatus,
}: UserProfileSecurityProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauthUri: string;
    backupCodes: string[];
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);

  const [passkeyName, setPasskeyName] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onStatus(null);
    if (newPassword.length < 12 || newPassword.length > 128) {
      onStatus({ type: "error", text: "新密码长度必须为 12–128 位" });
      return;
    }
    if (newPassword !== confirmPassword) {
      onStatus({ type: "error", text: "两次输入的新密码不一致" });
      return;
    }
    setPasswordBusy(true);
    try {
      await client.changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onStatus({ type: "success", text: "密码修改成功，其他设备会话已自动失效" });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : "修改密码失败" });
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleSetupTwoFactor() {
    onStatus(null);
    setTwoFactorBusy(true);
    try {
      const setup = await client.setupAccountTwoFactor();
      setTotpSetup(setup);
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : "初始化 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleVerifyTwoFactor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onStatus(null);
    setTwoFactorBusy(true);
    try {
      await client.verifyAccountTwoFactor({ code: totpCode });
      setTotpSetup(null);
      setTotpCode("");
      onStatus({ type: "success", text: "已开启 TOTP 双因素认证" });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : "激活 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleDisableTwoFactor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onStatus(null);
    setTwoFactorBusy(true);
    try {
      await client.disableTwoFactor({ code: disableCode });
      setDisableCode("");
      onStatus({ type: "success", text: "已关闭 TOTP 双因素认证" });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : "关闭 2FA 失败" });
    } finally {
      setTwoFactorBusy(false);
    }
  }

  async function handleRegisterPasskey() {
    onStatus(null);
    setPasskeyBusy(true);
    try {
      await client.registerPasskey({ name: passkeyName.trim() || undefined });
      setPasskeyName("");
      onStatus({ type: "success", text: "Passkey 注册成功" });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : "注册 Passkey 失败" });
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function handleDeletePasskey(id: string) {
    onStatus(null);
    setPasskeyBusy(true);
    try {
      await client.deletePasskey({ id });
      onStatus({ type: "success", text: "已删除该 Passkey" });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : "删除 Passkey 失败" });
    } finally {
      setPasskeyBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <form
        onSubmit={handlePasswordSubmit}
        style={{
          display: "grid",
          gap: "0.625rem",
          padding: "1rem",
          border: "1px solid var(--idp-border, #e2e8f0)",
          borderRadius: "var(--idp-radius, 0.5rem)",
        }}
      >
        <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>修改密码</h3>
        <input
          type="password"
          required
          placeholder="当前密码"
          value={currentPassword}
          disabled={passwordBusy}
          onChange={(e) => setCurrentPassword(e.target.value)}
          style={inputStyle}
        />
        <input
          type="password"
          required
          minLength={12}
          maxLength={128}
          placeholder="新密码（12–128 位）"
          value={newPassword}
          disabled={passwordBusy}
          onChange={(e) => setNewPassword(e.target.value)}
          style={inputStyle}
        />
        <input
          type="password"
          required
          minLength={12}
          maxLength={128}
          placeholder="确认新密码"
          value={confirmPassword}
          disabled={passwordBusy}
          onChange={(e) => setConfirmPassword(e.target.value)}
          style={inputStyle}
        />
        <button type="submit" disabled={passwordBusy} style={primaryButtonStyle}>
          {passwordBusy ? "更新中…" : "更新密码"}
        </button>
      </form>

      <div
        style={{
          display: "grid",
          gap: "0.625rem",
          padding: "1rem",
          border: "1px solid var(--idp-border, #e2e8f0)",
          borderRadius: "var(--idp-radius, 0.5rem)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>双因素认证（TOTP 2FA）</h3>
          <span style={{ fontSize: "0.75rem", color: "var(--idp-muted)" }}>
            {twoFactorEnabled ? "已启用" : "未启用"}
          </span>
        </div>

        {!twoFactorEnabled ? (
          !totpSetup ? (
            <button
              type="button"
              disabled={twoFactorBusy}
              onClick={() => void handleSetupTwoFactor()}
              style={outlineButtonStyle}
            >
              {twoFactorBusy ? "正在生成…" : "启用 TOTP 2FA"}
            </button>
          ) : (
            <form onSubmit={handleVerifyTwoFactor} style={{ display: "grid", gap: "0.5rem" }}>
              <div style={{ fontSize: "0.75rem", wordBreak: "break-all", fontFamily: "monospace" }}>
                密钥：{totpSetup.secret}
              </div>
              <input
                type="text"
                required
                inputMode="numeric"
                maxLength={6}
                placeholder="输入 6 位动态验证码激活"
                value={totpCode}
                disabled={twoFactorBusy}
                onChange={(e) => setTotpCode(e.target.value)}
                style={inputStyle}
              />
              <button type="submit" disabled={twoFactorBusy} style={primaryButtonStyle}>
                {twoFactorBusy ? "激活中…" : "确认激活 2FA"}
              </button>
            </form>
          )
        ) : (
          <form onSubmit={handleDisableTwoFactor} style={{ display: "flex", gap: "0.5rem" }}>
            <input
              type="text"
              required
              inputMode="numeric"
              maxLength={6}
              placeholder="输入当前 6 位 TOTP 码关闭"
              value={disableCode}
              disabled={twoFactorBusy}
              onChange={(e) => setDisableCode(e.target.value)}
              style={inputStyle}
            />
            <button
              type="submit"
              disabled={twoFactorBusy}
              style={{ ...outlineButtonStyle, width: "auto", whiteSpace: "nowrap" }}
            >
              关闭 2FA
            </button>
          </form>
        )}
      </div>

      <div
        style={{
          display: "grid",
          gap: "0.625rem",
          padding: "1rem",
          border: "1px solid var(--idp-border, #e2e8f0)",
          borderRadius: "var(--idp-radius, 0.5rem)",
        }}
      >
        <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          Passkey 通行密钥（{passkeys.length}）
        </h3>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <input
            type="text"
            placeholder="设备名称（可选）"
            value={passkeyName}
            disabled={passkeyBusy}
            onChange={(e) => setPasskeyName(e.target.value)}
            style={inputStyle}
          />
          <button
            type="button"
            disabled={passkeyBusy}
            onClick={() => void handleRegisterPasskey()}
            style={{ ...outlineButtonStyle, width: "auto", whiteSpace: "nowrap" }}
          >
            {passkeyBusy ? "绑定中…" : "添加 Passkey"}
          </button>
        </div>
        {passkeys.map((pk) => (
          <div
            key={pk.id}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: "0.8125rem",
              padding: "0.5rem",
              border: "1px solid var(--idp-border, #e2e8f0)",
              borderRadius: "var(--idp-radius, 0.5rem)",
            }}
          >
            <span>{pk.name || pk.deviceType || "Passkey"}</span>
            <button
              type="button"
              disabled={passkeyBusy}
              onClick={() => void handleDeletePasskey(pk.id)}
              style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.6rem" }}
            >
              删除
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
