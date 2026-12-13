// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  MetadataRow,
  SectionHeader,
  StatePanel,
  StatusText,
  formatIsoDateTime,
} from "@idp/ui";
import { Ban, LogOut, Plus, RefreshCw, Search, Unlock, UserCheck, UserPlus } from "lucide-react";
import { formatMessage } from "../i18n.js";
import {
  AdminNoticeBanner,
  AdminPaginationBar,
  useAdminEnv,
  useDebouncedValue,
  useStepUpRunner,
} from "./admin-shared.js";
import type {
  AdminComponentBaseProps,
  AdminImpersonationResult,
  AdminUserRecord,
} from "./admin-types.js";
import { CreateUserDialog } from "./create-user-dialog.js";
import { InviteUserDialog } from "./invite-user-dialog.js";
import { UserDetailSheet } from "./user-detail-sheet.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface UsersManagementProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  tenantId?: string;
  poolId?: string;
  organizationId?: string;
  pageSize?: number;
  allowCreate?: boolean;
  allowInvite?: boolean;
  allowImpersonate?: boolean;
  initialUsers?: AdminUserRecord[];
  onImpersonated?: (result: AdminImpersonationResult) => void | Promise<void>;
  onStopImpersonating?: () => void | Promise<void>;
}

/**
 * 管理端用户全生命周期面板：
 * 支持搜索、状态筛选、分页、创建用户、邀请用户、封禁/解封、踢出全部会话、详情编辑与删除，
 * 并严格门控 `impersonate` 仅在 `transport === "console"` 时可见可用。
 */
export function UsersManagement({
  tenantId,
  poolId,
  organizationId,
  pageSize = 10,
  allowCreate = true,
  allowInvite = true,
  allowImpersonate = true,
  initialUsers,
  onImpersonated,
  onStopImpersonating,
  ...baseProps
}: UsersManagementProps) {
  const { adminClient, isConsole, readOnly, locale, t, slot, formatErr } = useAdminEnv(baseProps);
  const { runWithStepUp, stepUpElement } = useStepUpRunner(locale);

  const [users, setUsers] = useState<AdminUserRecord[]>(initialUsers ?? []);
  const [loading, setLoading] = useState(initialUsers === undefined);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "banned" | "deleting">("all");
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<AdminUserRecord | null>(null);
  const [activeImpersonation, setActiveImpersonation] = useState<AdminImpersonationResult["impersonating"] | null>(null);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const canShowImpersonate =
    !readOnly && isConsole && adminClient.canImpersonate && allowImpersonate !== false;

  const loadUsers = useCallback(async () => {
    // 切换到用户视图后，暂停搜索防抖和手动刷新；返回管理视图时再加载。
    if (activeImpersonation) return;
    setLoading(true);
    setError("");
    try {
      const res = await adminClient.listUsers({
        ...(debouncedQuery.trim() ? { q: debouncedQuery.trim() } : {}),
        ...(isConsole && statusFilter !== "all" ? { status: statusFilter } : {}),
        ...(isConsole && poolId ? { poolId } : {}),
        ...(isConsole && tenantId ? { tenantId } : {}),
      });
      const nextUsers = res.users ?? [];
      setUsers(nextUsers);
      // 变更用户资料、角色或状态后同步刷新当前已选中的用户详情对象
      setSelectedUser((prev) => {
        if (!prev) return null;
        return (
          nextUsers.find((u) => u.id === prev.id || (prev.sub && u.sub === prev.sub)) ?? prev
        );
      });
      setPage(1);
    } catch (err) {
      const msg = formatErr(err);
      setError(msg);
      baseProps.onError?.(err instanceof Error ? err : new Error(msg));
    } finally {
      setLoading(false);
    }
  }, [activeImpersonation, adminClient, baseProps.onError, debouncedQuery, formatErr, isConsole, poolId, statusFilter, tenantId]);

  useEffect(() => {
    if (initialUsers === undefined && typeof window !== "undefined") {
      void loadUsers();
    }
  }, [initialUsers, loadUsers]);

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter !== "all") {
        const life = u.lifecycleStatus ?? (u.banned ? "banned" : "active");
        if (life !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        (u.email ?? "").toLowerCase().includes(q) ||
        u.name.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q) ||
        (u.sub ?? "").toLowerCase().includes(q)
      );
    });
  }, [query, statusFilter, users]);

  const pagedUsers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredUsers.slice(start, start + pageSize);
  }, [filteredUsers, page, pageSize]);

  async function handleQuickBanToggle(u: AdminUserRecord) {
    const key = u.sub || u.id;
    setBusyId(key);
    setError("");
    setNotice("");
    try {
      await runWithStepUp(async (totpCode) => {
        if (u.banned) {
          await adminClient.unbanUser({ userIdOrSub: key, reason: "admin_quick_unban", totpCode });
          setNotice(t.users.userUnbanned);
        } else {
          await adminClient.banUser({ userIdOrSub: key, reason: "admin_quick_ban", totpCode });
          setNotice(t.users.userBanned);
        }
        await loadUsers();
      }, u.banned ? t.users.unbanUser : t.users.banUser);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickRevoke(u: AdminUserRecord) {
    const key = u.sub || u.id;
    setBusyId(key);
    setError("");
    setNotice("");
    try {
      await runWithStepUp(async (totpCode) => {
        await adminClient.revokeUserSessions({
          userIdOrSub: key,
          reason: "admin_quick_revoke_sessions",
          totpCode,
        });
        setNotice(t.users.sessionsRevoked);
        await loadUsers();
      }, t.users.revokeSessions);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickImpersonate(u: AdminUserRecord) {
    if (!canShowImpersonate || u.banned) return;
    setBusyId(u.id);
    setError("");
    setNotice("");
    try {
      await runWithStepUp(async (totpCode) => {
        const res = await adminClient.impersonateUser({
          targetUserId: u.id,
          reason: "admin_console_support",
          totpCode,
        });
        setActiveImpersonation(res.impersonating);
        setNotice(t.users.impersonateStarted);
        await onImpersonated?.(res);
      }, t.users.impersonate);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleStopImpersonating() {
    if (!canShowImpersonate) return;
    setError("");
    try {
      await adminClient.stopImpersonating();
      setActiveImpersonation(null);
      setNotice(t.users.impersonateStopped);
      await onStopImpersonating?.();
    } catch (err) {
      setError(formatErr(err));
    }
  }

  return (
    <Card
      data-band-auth-users-management=""
      data-transport={adminClient.transportKind}
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.users.title}
          description={t.users.description}
          actions={
            <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
              <Button type="button" variant="outline" size="sm" disabled={Boolean(activeImpersonation)} onClick={() => void loadUsers()}>
                <RefreshCw className="ba:size-3.5" />
                {t.common.refresh}
              </Button>
              {!readOnly && allowInvite && (
                <Button type="button" variant="outline" size="sm" onClick={() => setInviteOpen(true)}>
                  <UserPlus className="ba:size-3.5" />
                  {t.users.inviteUser}
                </Button>
              )}
              {!readOnly && allowCreate && (
                <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="ba:size-3.5" />
                  {t.users.createUser}
                </Button>
              )}
            </div>
          }
        />
      </CardHeader>

      <CardContent className={slot("content", "ba:space-y-4")}>
        {canShowImpersonate && activeImpersonation && (
          <div className="ba:flex ba:items-center ba:justify-between ba:gap-3 ba:rounded-lg ba:border ba:border-amber-500/40 ba:bg-amber-500/10 ba:px-4 ba:py-2.5 ba:text-xs">
            <span>
              {formatMessage(t.users.impersonatingBanner, {
                email: activeImpersonation.targetUser.email,
              })}
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => void handleStopImpersonating()}>
              {t.users.stopImpersonating}
            </Button>
          </div>
        )}

        <AdminNoticeBanner error={error} notice={notice} />

        <div className="ba:flex ba:flex-col ba:gap-2 ba:sm:flex-row ba:sm:items-center">
          <div className="ba:relative ba:flex-1">
            <Search className="ba:pointer-events-none ba:absolute ba:left-2.5 ba:top-2.5 ba:size-4 ba:text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder={t.users.searchPlaceholder}
              className={slot("input", "ba:pl-8")}
            />
          </div>
          <select
            aria-label={t.common.status}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as typeof statusFilter);
              setPage(1);
            }}
            className="ba:h-9 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-xs"
          >
            <option value="all">{t.users.filterAll}</option>
            <option value="active">{t.users.filterActive}</option>
            <option value="banned">{t.users.filterBanned}</option>
            {isConsole && <option value="deleting">{t.users.filterDeleting}</option>}
          </select>
        </div>

        {loading ? (
          <StatePanel mode="loading" />
        ) : pagedUsers.length === 0 ? (
          <StatePanel mode="empty" title={t.users.noUsers} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {pagedUsers.map((u) => {
              const key = u.sub || u.id;
              const isBusy = busyId === key;
              return (
                <div
                  key={key}
                  className={slot(
                    "row",
                    "ba:flex ba:flex-col ba:gap-3 ba:p-3.5 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between",
                  )}
                >
                  <div className="ba:min-w-0 ba:space-y-1">
                    <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
                      <span className="ba:text-sm ba:font-medium ba:text-foreground">
                        {u.name || u.email || key}
                      </span>
                      <StatusText
                        tone={
                          u.banned
                            ? "danger"
                            : u.lifecycleStatus === "deleting"
                              ? "warning"
                              : "nominal"
                        }
                        label={
                          u.banned
                            ? t.users.bannedStatus
                            : u.lifecycleStatus === "deleting"
                              ? t.users.deletingStatus
                              : t.users.activeStatus
                        }
                      />
                      {u.role && u.role !== "user" && <Badge variant="secondary">{u.role}</Badge>}
                      {u.isSyntheticEmail && (
                        <Badge variant="outline">{t.users.syntheticEmailBadge}</Badge>
                      )}
                    </div>
                    <MetadataRow
                      items={[
                        ...(u.email ? [{ label: t.users.email, value: u.email }] : []),
                        { label: "ID", value: key, mono: true },
                        ...(typeof u.activeSessions === "number"
                          ? [{ label: t.users.activeSessionsCount, value: String(u.activeSessions), mono: true }]
                          : []),
                        { label: t.common.createdAt, value: formatIsoDateTime(u.createdAt) },
                      ]}
                    />
                  </div>
                  <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-1.5 ba:shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedUser(u)}
                    >
                      {t.users.details}
                    </Button>
                    {!readOnly && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleQuickBanToggle(u)}
                        >
                          {u.banned ? <Unlock className="ba:size-3.5" /> : <Ban className="ba:size-3.5" />}
                          {u.banned ? t.users.unbanUser : t.users.banUser}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleQuickRevoke(u)}
                        >
                          <LogOut className="ba:size-3.5" />
                          {t.users.revokeSessions}
                        </Button>
                      </>
                    )}
                    {canShowImpersonate && !u.banned && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isBusy}
                        data-admin-impersonate-btn=""
                        onClick={() => void handleQuickImpersonate(u)}
                      >
                        <UserCheck className="ba:size-3.5" />
                        {t.users.impersonate}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <AdminPaginationBar
          page={page}
          pageSize={pageSize}
          total={filteredUsers.length}
          prevLabel={t.common.prevPage}
          nextLabel={t.common.nextPage}
          onPrev={() => setPage((p) => Math.max(1, p - 1))}
          onNext={() => setPage((p) => p + 1)}
        />
      </CardContent>

      <CreateUserDialog
        {...baseProps}
        adminClient={adminClient}
        open={createOpen}
        onOpenChange={setCreateOpen}
        poolId={poolId}
        tenantId={tenantId}
        onSuccess={async () => {
          setNotice(t.users.userCreated);
          await loadUsers();
        }}
      />

      <InviteUserDialog
        {...baseProps}
        adminClient={adminClient}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        organizationId={organizationId}
        poolId={poolId}
        tenantId={tenantId}
        onSuccess={async () => {
          setNotice(t.users.userInvited);
          await loadUsers();
        }}
      />

      <UserDetailSheet
        {...baseProps}
        adminClient={adminClient}
        user={selectedUser}
        open={Boolean(selectedUser)}
        onOpenChange={(next) => {
          if (!next) setSelectedUser(null);
        }}
        allowImpersonate={allowImpersonate}
        onImpersonated={async (res) => {
          setActiveImpersonation(res.impersonating);
          await onImpersonated?.(res);
        }}
        onChanged={loadUsers}
      />

      {stepUpElement}
    </Card>
  );
}
