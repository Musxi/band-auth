import { useState, type FormEvent } from "react";
import type { IdpClient, UserPasskeyItem } from "@band-auth/js";
import { useBandAuth } from "./auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "./class-names.js";
import { formatMessage } from "./i18n.js";
import { inputStyle, outlineButtonStyle, primaryButtonStyle } from "./styles.js";

export interface UserProfileSecurityProps {
  client: IdpClient;
  twoFactorEnabled: boolean;
  passkeys: UserPasskeyItem[];
  classNames?: BandAuthClassNames;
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
  classNames,
  onReload,
  onStatus,
}: UserProfileSecurityProps) {
  const { localization, classNames: providerClassNames } = useBandAuth();
  const t = localization.userProfile;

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

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onStatus(null);
    if (newPassword.length < 12 || newPassword.length > 128) {
      onStatus({ type: "error", text: t.passwordLengthError });
      return;
    }
    if (newPassword !== confirmPassword) {
      onStatus({ type: "error", text: t.passwordMismatchError });
      return;
    }
    setPasswordBusy(true);
    try {
      await client.changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onStatus({ type: "success", text: t.passwordUpdated });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : t.passwordUpdateFailed });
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
      onStatus({ type: "error", text: err instanceof Error ? err.message : t.twoFactorSetupFailed });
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
      onStatus({ type: "success", text: t.twoFactorEnabledNotice });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : t.twoFactorActivateFailed });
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
      onStatus({ type: "success", text: t.twoFactorDisabledNotice });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : t.twoFactorDisableFailed });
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
      onStatus({ type: "success", text: t.passkeyAdded });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : t.passkeyAddFailed });
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function handleDeletePasskey(id: string) {
    onStatus(null);
    setPasskeyBusy(true);
    try {
      await client.deletePasskey({ id });
      onStatus({ type: "success", text: t.passkeyDeleted });
      await onReload();
    } catch (err) {
      onStatus({ type: "error", text: err instanceof Error ? err.message : t.passkeyDeleteFailed });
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
        <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>{t.changePasswordTitle}</h3>
        <input
          type="password"
          required
          placeholder={t.currentPasswordPlaceholder}
          value={currentPassword}
          disabled={passwordBusy}
          onChange={(e) => setCurrentPassword(e.target.value)}
          className={slot("input")}
          style={inputStyle}
        />
        <input
          type="password"
          required
          minLength={12}
          maxLength={128}
          placeholder={t.newPasswordPlaceholder}
          value={newPassword}
          disabled={passwordBusy}
          onChange={(e) => setNewPassword(e.target.value)}
          className={slot("input")}
          style={inputStyle}
        />
        <input
          type="password"
          required
          minLength={12}
          maxLength={128}
          placeholder={t.confirmPasswordPlaceholder}
          value={confirmPassword}
          disabled={passwordBusy}
          onChange={(e) => setConfirmPassword(e.target.value)}
          className={slot("input")}
          style={inputStyle}
        />
        <button
          type="submit"
          disabled={passwordBusy}
          className={slot("primaryButton", classNames?.button ?? providerClassNames?.button)}
          style={primaryButtonStyle}
        >
          {passwordBusy ? t.updatingPassword : t.updatePassword}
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
          <h3 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>{t.twoFactorTitle}</h3>
          <span style={{ fontSize: "0.75rem", color: "var(--idp-muted)" }}>
            {twoFactorEnabled ? t.enabled : t.disabled}
          </span>
        </div>

        {!twoFactorEnabled ? (
          !totpSetup ? (
            <button
              type="button"
              disabled={twoFactorBusy}
              onClick={() => void handleSetupTwoFactor()}
              className={slot("outlineButton", classNames?.button ?? providerClassNames?.button)}
              style={outlineButtonStyle}
            >
              {twoFactorBusy ? t.generating : t.enableTwoFactor}
            </button>
          ) : (
            <form onSubmit={handleVerifyTwoFactor} style={{ display: "grid", gap: "0.5rem" }}>
              <div style={{ fontSize: "0.75rem", wordBreak: "break-all", fontFamily: "monospace" }}>
                {t.secretPrefix}
                {totpSetup.secret}
              </div>
              <input
                type="text"
                required
                inputMode="numeric"
                maxLength={6}
                placeholder={t.totpCodePlaceholder}
                value={totpCode}
                disabled={twoFactorBusy}
                onChange={(e) => setTotpCode(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
              <button
                type="submit"
                disabled={twoFactorBusy}
                className={slot("primaryButton", classNames?.button ?? providerClassNames?.button)}
                style={primaryButtonStyle}
              >
                {twoFactorBusy ? t.activating : t.activateTwoFactor}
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
              placeholder={t.disablePlaceholder}
              value={disableCode}
              disabled={twoFactorBusy}
              onChange={(e) => setDisableCode(e.target.value)}
              className={slot("input")}
              style={inputStyle}
            />
            <button
              type="submit"
              disabled={twoFactorBusy}
              className={slot("outlineButton", classNames?.button ?? providerClassNames?.button)}
              style={{ ...outlineButtonStyle, width: "auto", whiteSpace: "nowrap" }}
            >
              {t.disableTwoFactor}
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
          {formatMessage(t.passkeyTitle, { count: passkeys.length })}
        </h3>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <input
            type="text"
            placeholder={t.deviceNamePlaceholder}
            value={passkeyName}
            disabled={passkeyBusy}
            onChange={(e) => setPasskeyName(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          <button
            type="button"
            disabled={passkeyBusy}
            onClick={() => void handleRegisterPasskey()}
            className={slot("outlineButton", classNames?.button ?? providerClassNames?.button)}
            style={{ ...outlineButtonStyle, width: "auto", whiteSpace: "nowrap" }}
          >
            {passkeyBusy ? t.binding : t.addPasskey}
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
              className={slot("outlineButton", classNames?.button ?? providerClassNames?.button)}
              style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.6rem" }}
            >
              {t.deletePasskey}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
