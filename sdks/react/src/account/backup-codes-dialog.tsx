/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type JSX } from "react";
import { resolveLocalizedError } from "../i18n.js";
import { Button, Input } from "@idp/ui/atoms";
import { Modal } from "@idp/ui/primitives";
import { useBandAuth } from "../auth-context.js";
import { inputStyle, outlineButtonStyle, primaryButtonStyle } from "../styles.js";

export interface BackupCodesDialogProps {
  open: boolean;
  initialCodes?: string[];
  onClose: () => void;
}

/**
 * 恢复备份码弹窗：支持展示、复制以及输入当前密码重新生成恢复备份码。
 */
export function BackupCodesDialog({
  open,
  initialCodes = [],
  onClose,
}: BackupCodesDialogProps): JSX.Element | null {
  const { client, localization } = useBandAuth();
  const t = localization.account;
  const [codes, setCodes] = useState<string[]>(initialCodes);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function handleCopy() {
    if (typeof navigator === "undefined" || !navigator.clipboard || codes.length === 0) return;
    await navigator.clipboard.writeText(codes.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function handleRegenerate() {
    if (busy || !password) return;
    setBusy(true);
    setError("");
    try {
      const res = await client.generateBackupCodes({ password });
      setCodes(res.backupCodes ?? []);
      setPassword("");
    } catch (err) {
      setError(resolveLocalizedError(err, localization));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title={t.backupCodesTitle}
      description={t.backupCodesDescription}
      onClose={onClose}
      footer={
        <Button type="button" variant="outline" onClick={onClose} style={{ ...outlineButtonStyle, width: "auto" }}>
          {localization.common.close}
        </Button>
      }
    >
      <div style={{ display: "grid", gap: "0.75rem" }}>
        {codes.length > 0 && (
          <div style={{ display: "grid", gap: "0.5rem" }}>
            <pre
              style={{
                margin: 0,
                padding: "0.75rem",
                borderRadius: "var(--radius-md, 6px)",
                border: "1px solid var(--border, #E2E7F0)",
                backgroundColor: "var(--surface-header, #F8FAFC)",
                fontFamily: "var(--font-mono, monospace)",
                fontSize: "0.8125rem",
                whiteSpace: "pre-wrap",
              }}
            >
              {codes.join("\n")}
            </pre>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleCopy()}
              style={{ ...outlineButtonStyle, width: "auto" }}
            >
              {copied ? localization.common.copied : localization.common.copy}
            </Button>
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <Input
            type="password"
            placeholder={localization.userProfile.currentPasswordPlaceholder}
            value={password}
            disabled={busy}
            onChange={(e) => setPassword(e.target.value)}
            style={inputStyle}
          />
          <Button
            type="button"
            disabled={busy || !password}
            onClick={() => void handleRegenerate()}
            style={{ ...primaryButtonStyle, width: "auto", whiteSpace: "nowrap" }}
          >
            {t.regenerateBackupCodes}
          </Button>
        </div>
        {error && (
          <div role="alert" style={{ color: "var(--status-danger, #BE123C)", fontSize: "0.8125rem" }}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
