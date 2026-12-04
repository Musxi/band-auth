// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Input,
  Label,
  MetadataRow,
  Modal,
  SegmentedTabs,
  StatusText,
  formatIsoDateTime,
} from "@idp/ui";
import { Ban, KeyRound, LogOut, ShieldAlert, Trash2, Unlock, UserCheck } from "lucide-react";
import {
  AdminConfirmModal,
  AdminNoticeBanner,
  useAdminEnv,
  useStepUpRunner,
} from "./admin-shared.js";
import type {
  AdminComponentBaseProps,
  AdminImpersonationResult,
  AdminUserRecord,
} from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface UserDetailSheetProps extends AdminComponentBaseProps {
  user: AdminUserRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminClient?: BandAuthAdminClient;
  /** 是否允许展示与触发受控模拟登录（在 widget 传输层下即使传 true 也强制禁用且不渲染） */
  allowImpersonate?: boolean;
  onUpdateUser?: (userId: string, data: { name?: string; email?: string; role?: string }) => Promise<void>;
  onSetPassword?: (userId: string, newPassword: string) => Promise<void>;
  onDeleteUser?: (userId: string, totpCode?: string) => Promise<void>;
  onImpersonated?: (result: AdminImpersonationResult) => void | Promise<void>;
  onChanged?: () => void | Promise<void>;
}

type DetailTab = "profile" | "security" | "sessions";

/**
 * 用户详情弹窗抽屉：
 * 覆盖基本资料编辑、设密/改密、封禁（含原因与期限）/解封、踢出全会话、删除二次确认+Step-Up，
 * 以及严格仅在 `transport === "console"` 下渲染可用的 `impersonate` 模拟登录控制。
 */
export function UserDetailSheet({
  user,
  open,
  onOpenChange,
  allowImpersonate = true,
  onUpdateUser,
  onSetPassword,
  onDeleteUser,
  onImpersonated,
  onChanged,
  ...baseProps
}: UserDetailSheetProps) {
  const { adminClient, isConsole, readOnly, locale, t, slot, formatErr } = useAdminEnv(baseProps);
  const { runWithStepUp, stepUpElement } = useStepUpRunner(locale);

  const [tab, setTab] = useState<DetailTab>("profile");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("user");
  const [newPassword, setNewPassword] = useState("");
  const [banReason, setBanReason] = useState("");
  const [banDays, setBanDays] = useState("");
  const [impersonateReason, setImpersonateReason] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // 严格门控：仅 console 传输层且非只读视角可渲染并触发模拟登录
  const showImpersonate =
    !readOnly && isConsole && adminClient.canImpersonate && allowImpersonate !== false;

  useEffect(() => {
    if (!user) return;
    setTab("profile");
    setName(user.name ?? "");
    setEmail(user.email ?? "");
    setRole(user.role ?? "user");
    setNewPassword("");
    setBanReason("");
    setBanDays("");
    setImpersonateReason("");
    setError("");
    setNotice("");
  }, [user]);

  if (!user) return null;
  const targetKey = user.sub || user.id;

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (!user || !isConsole || readOnly || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        name: name.trim(),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(role.trim() ? { role: role.trim() } : {}),
      };
      let ok = true;
      if (onUpdateUser) {
        await onUpdateUser(user.id, payload);
      } else {
        ok = await runWithStepUp(async (totpCode) => {
          await adminClient.updateUser({
            userId: user.id,
            data: payload,
            ...(totpCode ? { totpCode } : {}),
          });
        }, t.users.editProfile);
      }
      if (!ok) return;
      setNotice(t.users.userUpdated);
      await onChanged?.();
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setBusy(false);
    }
  }

  async function handleSetPassword(e: FormEvent) {
    e.preventDefault();
    if (!user || !isConsole || readOnly || busy) return;
    if (newPassword.length < 12 || newPassword.length > 128) {
      setError(t.users.passwordHint);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let ok = true;
      if (onSetPassword) {
        await onSetPassword(user.id, newPassword);
      } else {
        ok = await runWithStepUp(async (totpCode) => {
          await adminClient.setUserPassword({
            userId: user.id,
            newPassword,
            ...(totpCode ? { totpCode } : {}),
          });
        }, t.users.setPassword);
      }
      if (!ok) return;
      setNewPassword("");
      setNotice(t.users.passwordUpdated);
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setBusy(false);
    }
  }

  async function handleBanToggle() {
    if (!user || readOnly || busy) return;
    const reason = banReason.trim() || (user.banned ? "admin_unban" : "");
    if (!user.banned && !reason) {
      setError(t.common.reasonRequired);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const daysNum = Number(banDays);
      const banExpiresIn =
        !user.banned && banDays.trim() && Number.isFinite(daysNum) && daysNum > 0
          ? Math.floor(daysNum * 86400)
          : undefined;
      const ok = await runWithStepUp(async (totpCode) => {
        if (user.banned) {
          await adminClient.unbanUser({ userIdOrSub: targetKey, reason, totpCode });
        } else {
          await adminClient.banUser({ userIdOrSub: targetKey, reason, banExpiresIn, totpCode });
        }
      }, user.banned ? t.users.unbanUser : t.users.banUser);
      if (!ok) return;
      setNotice(user.banned ? t.users.userUnbanned : t.users.userBanned);
      setBanReason("");
      await onChanged?.();
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeSessions() {
    if (!user || readOnly || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const ok = await runWithStepUp(async (totpCode) => {
        await adminClient.revokeUserSessions({
          userIdOrSub: targetKey,
          reason: "admin_detail_revoke_sessions",
          totpCode,
        });
      }, t.users.revokeSessions);
      if (!ok) return;
      setNotice(t.users.sessionsRevoked);
      await onChanged?.();
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setBusy(false);
    }
  }

  async function handleImpersonate() {
    if (!showImpersonate || !user || readOnly || busy) return;
    const reason = impersonateReason.trim();
    if (reason.length < 2) {
      setError(t.common.reasonRequired);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let impRes: AdminImpersonationResult | null = null;
      const ok = await runWithStepUp(async (totpCode) => {
        impRes = await adminClient.impersonateUser({
          targetUserId: user.id,
          reason,
          totpCode,
        });
      }, t.users.impersonate);
      if (!ok || !impRes) return;
      setNotice(t.users.impersonateStarted);
      onOpenChange(false);
      await onImpersonated?.(impRes);
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteUser() {
    if (!user || !isConsole || readOnly || busy) return;
    setBusy(true);
    setError("");
    try {
      const ok = await runWithStepUp(async (totpCode) => {
        if (onDeleteUser) {
          await onDeleteUser(user.id, totpCode);
        } else {
          await adminClient.deleteUser({
            userId: user.id,
            reason: "admin_detail_delete_user",
            ...(totpCode ? { totpCode } : {}),
          });
        }
      }, t.users.deleteUser);
      if (!ok) return;
      setConfirmDeleteOpen(false);
      onOpenChange(false);
      await onChanged?.();
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        open={open}
        title={user.name || user.email || targetKey}
        description={user.email ?? targetKey}
        onClose={() => onOpenChange(false)}
      >
        <div className="ba:space-y-4">
          <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-1.5">
            <StatusText
              tone={user.banned ? "danger" : user.lifecycleStatus === "deleting" ? "warning" : "nominal"}
              label={
                user.banned
                  ? t.users.bannedStatus
                  : user.lifecycleStatus === "deleting"
                    ? t.users.deletingStatus
                    : t.users.activeStatus
              }
            />
            {user.role && <Badge variant="secondary">{user.role}</Badge>}
            <Badge variant="outline">
              {user.emailVerified ? t.users.verifiedBadge : t.users.unverifiedBadge}
            </Badge>
            {user.twoFactorEnabled && <Badge variant="outline">{t.users.twoFactorBadge}</Badge>}
          </div>

          <MetadataRow
            items={[
              { label: "ID", value: targetKey, mono: true },
              { label: t.common.createdAt, value: formatIsoDateTime(user.createdAt) },
              ...(typeof user.activeSessions === "number"
                ? [{ label: t.users.activeSessionsCount, value: String(user.activeSessions), mono: true }]
                : []),
            ]}
          />

          <SegmentedTabs
            value={tab}
            onChange={setTab}
            options={[
              { value: "profile", label: t.users.editProfile },
              { value: "security", label: t.users.setPassword },
              { value: "sessions", label: t.users.revokeSessions },
            ]}
          />

          <AdminNoticeBanner error={error} notice={notice} />

          {tab === "profile" && (
            <form onSubmit={handleSaveProfile} className="ba:space-y-3">
              {!isConsole && (
                <p className="ba:text-xs ba:text-muted-foreground">{t.common.consoleOnlyNotice}</p>
              )}
              <div className="ba:space-y-1">
                <Label>{t.users.name}</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={!isConsole || readOnly || busy}
                  className={slot("input")}
                />
              </div>
              <div className="ba:space-y-1">
                <Label>{t.users.email}</Label>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={!isConsole || readOnly || busy}
                  className={slot("input")}
                />
              </div>
              {isConsole && (
                <div className="ba:space-y-1">
                  <Label>{t.users.role}</Label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    disabled={readOnly || busy}
                    className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-xs"
                  >
                    <option value="user">user</option>
                    <option value="auditor">auditor</option>
                    <option value="operator">operator</option>
                    <option value="super_admin">super_admin</option>
                  </select>
                </div>
              )}
              {isConsole && !readOnly && (
                <div className="ba:flex ba:justify-end">
                  <Button type="submit" size="sm" disabled={busy}>
                    {busy ? t.common.saving : t.common.save}
                  </Button>
                </div>
              )}
            </form>
          )}

          {tab === "security" && (
            <div className="ba:space-y-4">
              {isConsole && !readOnly && (
                <form onSubmit={handleSetPassword} className="ba:space-y-2 ba:border-b ba:border-border ba:pb-3">
                  <Label className="ba:flex ba:items-center ba:gap-1.5">
                    <KeyRound className="ba:size-3.5" />
                    {t.users.setPassword}
                  </Label>
                  <div className="ba:flex ba:gap-2">
                    <Input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder={t.users.newPassword}
                      disabled={busy}
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={busy}>
                      {t.common.save}
                    </Button>
                  </div>
                </form>
              )}

              {!readOnly && (
                <div className="ba:space-y-2">
                  <Label>{user.banned ? t.users.unbanUser : t.users.banUser}</Label>
                  <Input
                    value={banReason}
                    onChange={(e) => setBanReason(e.target.value)}
                    placeholder={t.users.banReason}
                    disabled={busy}
                  />
                  {!user.banned && (
                    <Input
                      type="number"
                      min={1}
                      value={banDays}
                      onChange={(e) => setBanDays(e.target.value)}
                      placeholder={t.users.banDurationDays}
                      disabled={busy}
                    />
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant={user.banned ? "outline" : "destructive"}
                    disabled={busy}
                    onClick={() => void handleBanToggle()}
                  >
                    {user.banned ? <Unlock className="ba:size-3.5" /> : <Ban className="ba:size-3.5" />}
                    {user.banned ? t.users.unbanUser : t.users.banUser}
                  </Button>
                </div>
              )}

              {isConsole && !readOnly && (
                <div className="ba:border-t ba:border-border ba:pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => setConfirmDeleteOpen(true)}
                  >
                    <Trash2 className="ba:size-3.5" />
                    {t.users.deleteUser}
                  </Button>
                </div>
              )}
            </div>
          )}

          {tab === "sessions" && (
            <div className="ba:space-y-4">
              {!readOnly && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleRevokeSessions()}
                >
                  <LogOut className="ba:size-3.5" />
                  {t.users.revokeSessions}
                </Button>
              )}

              {showImpersonate && !user.banned && (
                <div className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:bg-muted/40 ba:p-3">
                  <Label className="ba:flex ba:items-center ba:gap-1.5 ba:text-xs">
                    <ShieldAlert className="ba:size-3.5" />
                    {t.users.impersonate}
                  </Label>
                  <Input
                    value={impersonateReason}
                    onChange={(e) => setImpersonateReason(e.target.value)}
                    placeholder={t.common.stepUpReasonPlaceholder}
                    disabled={busy}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    data-admin-impersonate-btn=""
                    onClick={() => void handleImpersonate()}
                  >
                    <UserCheck className="ba:size-3.5" />
                    {t.users.impersonate}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      <AdminConfirmModal
        open={confirmDeleteOpen}
        title={t.users.deleteUser}
        description={user.email ?? user.id}
        confirmLabel={t.users.deleteUser}
        cancelLabel={t.common.cancel}
        requireMatch={user.email ?? user.id}
        matchHint={t.users.deleteConfirmHint}
        loading={busy}
        onConfirm={handleDeleteUser}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
      {stepUpElement}
    </>
  );
}
