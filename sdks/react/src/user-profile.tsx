import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { SessionRecord, UserPasskeyItem } from "@idp/js";
import { useIdpAuth, useSession } from "./auth-context.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  cardStyle,
  inputStyle,
  outlineButtonStyle,
  primaryButtonStyle,
} from "./styles.js";
import type { UserProfileProps } from "./types.js";
import { UserProfileSecurity } from "./user-profile-security.js";

/**
 * 嵌入式个人中心组件：改资料、改密、管理设备会话以及 Passkey / TOTP 2FA 管理。
 */
export function UserProfile({ onUpdate, onError, className }: UserProfileProps) {
  const { client, refreshSession } = useIdpAuth();
  const { loaded, isAuthenticated, user } = useSession();

  const [name, setName] = useState(user?.name ?? "");
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [passkeys, setPasskeys] = useState<UserPasskeyItem[]>([]);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [sessionBusyId, setSessionBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (user?.name !== undefined) {
      setName(user.name);
    }
  }, [user?.name]);

  const reloadAccountData = useCallback(async () => {
    try {
      const [sessionList, passkeyList] = await Promise.all([
        client.listSessions().catch(() => []),
        client.listPasskeys().catch(() => []),
      ]);
      setSessions(sessionList);
      setPasskeys(passkeyList);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      onError?.(errObj);
    }
  }, [client, onError]);

  useEffect(() => {
    if (isAuthenticated) {
      void reloadAccountData();
    }
  }, [isAuthenticated, reloadAccountData]);

  async function handleReloadAll() {
    await Promise.all([refreshSession(), reloadAccountData()]);
    await onUpdate?.();
  }

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (profileBusy) return;
    setStatus(null);
    setProfileBusy(true);
    try {
      await client.updateProfile({ name });
      setStatus({ type: "success", text: "个人资料已更新" });
      await handleReloadAll();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || "更新资料失败" });
      onError?.(errObj);
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleRevokeSession(sessionItem: SessionRecord) {
    setStatus(null);
    setSessionBusyId(sessionItem.id);
    try {
      if (sessionItem.token) {
        await client.revokeSession({ token: sessionItem.token });
      } else {
        await client.revokeSession({ sessionId: sessionItem.id });
      }
      setStatus({ type: "success", text: "已撤销该设备会话" });
      await handleReloadAll();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || "撤销会话失败" });
      onError?.(errObj);
    } finally {
      setSessionBusyId(null);
    }
  }

  async function handleRevokeOtherSessions() {
    setStatus(null);
    setSessionBusyId("__others__");
    try {
      await client.revokeOtherSessions();
      setStatus({ type: "success", text: "已下线其他全部设备" });
      await handleReloadAll();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: errObj.message || "下线其他设备失败" });
      onError?.(errObj);
    } finally {
      setSessionBusyId(null);
    }
  }

  if (loaded && !isAuthenticated) {
    return (
      <section
        data-idp-user-profile=""
        data-authenticated="false"
        className={className}
        style={{ ...cardStyle, maxWidth: "42rem" }}
      >
        <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--idp-muted)" }}>
          请先登录后再管理个人资料与账号安全。
        </p>
      </section>
    );
  }

  return (
    <section
      data-idp-user-profile=""
      data-authenticated={isAuthenticated ? "true" : "pending"}
      className={className}
      style={{ ...cardStyle, maxWidth: "42rem", display: "grid", gap: "1rem" }}
    >
      <div>
        <h2 style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>账号与安全中心</h2>
        {user?.email && (
          <p style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
            {user.email}
          </p>
        )}
      </div>

      {status && (
        <div role={status.type === "error" ? "alert" : "status"} style={status.type === "error" ? alertErrorStyle : alertInfoStyle}>
          {status.text}
        </div>
      )}

      <form
        onSubmit={handleProfileSubmit}
        style={{
          display: "grid",
          gap: "0.625rem",
          padding: "1rem",
          border: "1px solid var(--idp-border, #e2e8f0)",
          borderRadius: "var(--idp-radius, 0.5rem)",
        }}
      >
        <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>基本资料</h3>
        <label style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
          <span>显示名称</span>
          <input
            type="text"
            required
            maxLength={80}
            value={name}
            disabled={profileBusy}
            onChange={(e) => setName(e.target.value)}
            style={inputStyle}
          />
        </label>
        <button type="submit" disabled={profileBusy} style={primaryButtonStyle}>
          {profileBusy ? "保存中…" : "保存资料"}
        </button>
      </form>

      <UserProfileSecurity
        client={client}
        twoFactorEnabled={Boolean(user?.twoFactorEnabled)}
        passkeys={passkeys}
        onReload={handleReloadAll}
        onStatus={setStatus}
      />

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
          <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
            活跃会话（{sessions.length}）
          </h3>
          {sessions.length > 1 && (
            <button
              type="button"
              disabled={sessionBusyId === "__others__"}
              onClick={() => void handleRevokeOtherSessions()}
              style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.65rem", fontSize: "0.75rem" }}
            >
              下线其他设备
            </button>
          )}
        </div>
        {sessions.length === 0 ? (
          <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
            暂无活跃会话记录。
          </p>
        ) : (
          sessions.map((item) => (
            <div
              key={item.id}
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
              <span>
                {item.ipAddress || "未知 IP"}
                {item.isCurrent ? "（当前会话）" : ""}
              </span>
              {!item.isCurrent && (
                <button
                  type="button"
                  disabled={sessionBusyId === item.id}
                  onClick={() => void handleRevokeSession(item)}
                  style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.6rem" }}
                >
                  {sessionBusyId === item.id ? "撤销中…" : "撤销"}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
