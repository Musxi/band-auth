// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useState, type FormEvent } from "react";
import { Button, Input, Label, Modal } from "@idp/ui";
import { AdminNoticeBanner, useAdminEnv, useStepUpRunner } from "./admin-shared.js";
import type { AdminComponentBaseProps } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface InviteUserDialogProps extends AdminComponentBaseProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminClient?: BandAuthAdminClient;
  organizationId?: string;
  poolId?: string;
  tenantId?: string;
  roles?: string[];
  onSuccess?: () => void | Promise<void>;
}

/**
 * 邀请用户弹窗：
 * - 指定 `organizationId` 且处于控制台/组织会话时发送组织邀请（/organization/invite-member）
 * - 否则在目标用户池预置受邀账号并支持 Step-Up 核验
 */
export function InviteUserDialog({
  open,
  onOpenChange,
  organizationId,
  poolId,
  tenantId,
  roles = ["member", "admin", "owner"],
  onSuccess,
  ...baseProps
}: InviteUserDialogProps) {
  const { client, adminClient, isConsole, locale, t, slot, formatErr } = useAdminEnv(baseProps);
  const { runWithStepUp, stepUpElement } = useStepUpRunner(locale);

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState(roles[0] ?? "member");
  const [reason, setReason] = useState("admin_invite_user");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      let ok = true;
      if (organizationId && isConsole) {
        await client.organization.inviteMember({
          email: email.trim(),
          role,
          organizationId,
        });
      } else {
        const displayName = name.trim() || email.trim().split("@")[0] || "Invited User";
        ok = await runWithStepUp(async (totpCode) => {
          await adminClient.createUser({
            email: email.trim(),
            name: displayName,
            emailVerified: false,
            ...(isConsole && poolId ? { poolId } : {}),
            ...(isConsole && tenantId ? { tenantId } : {}),
            ...(reason.trim() ? { reason: reason.trim() } : {}),
            ...(totpCode ? { totpCode } : {}),
          });
        }, t.users.inviteUser);
      }
      if (!ok) return;
      setEmail("");
      setName("");
      onOpenChange(false);
      await onSuccess?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(formatErr(err));
      setError(formatErr(err));
      baseProps.onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        open={open}
        title={t.users.inviteUser}
        onClose={() => onOpenChange(false)}
      >
        <form onSubmit={handleSubmit} className="ba:space-y-3.5">
          <AdminNoticeBanner error={error} />
          <div className="ba:space-y-1.5">
            <Label htmlFor="ba-admin-invite-email">{t.users.email}</Label>
            <Input
              id="ba-admin-invite-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="member@example.com"
              className={slot("input")}
              disabled={busy}
            />
          </div>
          {organizationId && isConsole ? (
            <div className="ba:space-y-1.5">
              <Label htmlFor="ba-admin-invite-role">{t.users.role}</Label>
              <select
                id="ba-admin-invite-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                disabled={busy}
                className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <>
              <div className="ba:space-y-1.5">
                <Label htmlFor="ba-admin-invite-name">{t.users.name}</Label>
                <Input
                  id="ba-admin-invite-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="可选，默认取邮箱前缀"
                  className={slot("input")}
                  disabled={busy}
                />
              </div>
              {isConsole && (
                <div className="ba:space-y-1.5">
                  <Label htmlFor="ba-admin-invite-reason">{t.common.stepUpReasonPlaceholder}</Label>
                  <Input
                    id="ba-admin-invite-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className={slot("input")}
                    disabled={busy}
                  />
                </div>
              )}
            </>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2 ba:pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onOpenChange(false)}
              className={slot("outlineButton")}
            >
              {t.common.cancel}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={busy}
              className={slot("primaryButton")}
            >
              {busy ? t.common.saving : t.common.invite}
            </Button>
          </div>
        </form>
      </Modal>
      {stepUpElement}
    </>
  );
}
