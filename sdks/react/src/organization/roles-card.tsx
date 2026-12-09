/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { OrganizationRecord, OrganizationRoleRecord } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@idp/ui/atoms";
import { Modal, StatePanel, StatusText } from "@idp/ui/primitives";
import { Pencil, Plus, Shield, Trash2 } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { DEFAULT_PERMISSION_STATEMENTS, getOrgText } from "./org-shared.js";

export interface RolesCardProps {
  organization?: OrganizationRecord | null;
  organizationId?: string;
  roles?: OrganizationRoleRecord[];
  /** 可选扩展资源权限声明矩阵 */
  permissionStatements?: Record<string, readonly string[]>;
  onChanged?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 组织动态角色管理卡片组件：对应 Better Auth `dynamicAccessControl`，
 * 支持查看角色权限集、创建/编辑/删除组织自定义动态角色。
 */
export function RolesCard({
  organization,
  organizationId: orgIdProp,
  roles: rolesProp,
  permissionStatements = DEFAULT_PERMISSION_STATEMENTS,
  onChanged,
  onError,
  className,
  classNames,
}: RolesCardProps) {
  const {
    client,
    locale,
    localization,
    classNames: providerClassNames,
  } = useBandAuth();
  const { session } = useSession();
  const t = getOrgText(locale, localization);

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const targetOrgId = orgIdProp ?? organization?.id ?? session?.activeOrganizationId ?? undefined;

  const [fetchedRoles, setFetchedRoles] = useState<OrganizationRoleRecord[]>([]);
  const [loading, setLoading] = useState(rolesProp === undefined);
  const [canRead, setCanRead] = useState(true);
  const [canCreate, setCanCreate] = useState(false);
  const [canUpdate, setCanUpdate] = useState(false);
  const [canDelete, setCanDelete] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<OrganizationRoleRecord | null>(null);
  const [roleName, setRoleName] = useState("");
  const [permMap, setPermMap] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [deletingRole, setDeletingRole] = useState<OrganizationRoleRecord | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ tone: "nominal" | "danger"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!targetOrgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [readRes, createRes, updateRes, deleteRes] = await Promise.all([
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { ac: ["read"] } })
          .catch(() => ({ success: false })),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { ac: ["create"] } })
          .catch(() => ({ success: false })),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { ac: ["update"] } })
          .catch(() => ({ success: false })),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { ac: ["delete"] } })
          .catch(() => ({ success: false })),
      ]);

      setCanRead(Boolean(readRes.success));
      setCanCreate(Boolean(createRes.success));
      setCanUpdate(Boolean(updateRes.success));
      setCanDelete(Boolean(deleteRes.success));

      if (rolesProp === undefined && readRes.success) {
        const list = await client.organization.listRoles({ organizationId: targetOrgId });
        setFetchedRoles(Array.isArray(list) ? list : []);
      }
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, [client, onError, rolesProp, targetOrgId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const roles = rolesProp ?? fetchedRoles;

  function openCreateDialog() {
    setEditingRole(null);
    setRoleName("");
    setPermMap({});
    setDialogOpen(true);
  }

  function openEditDialog(roleItem: OrganizationRoleRecord) {
    setEditingRole(roleItem);
    setRoleName(roleItem.role);
    const cloned: Record<string, string[]> = {};
    for (const [res, actions] of Object.entries(roleItem.permission ?? {})) {
      cloned[res] = [...actions];
    }
    setPermMap(cloned);
    setDialogOpen(true);
  }

  function togglePermission(resource: string, action: string) {
    setPermMap((prev) => {
      const current = prev[resource] ?? [];
      const exists = current.includes(action);
      const nextActions = exists
        ? current.filter((a) => a !== action)
        : [...current, action];
      const next = { ...prev };
      if (nextActions.length === 0) {
        delete next[resource];
      } else {
        next[resource] = nextActions;
      }
      return next;
    });
  }

  async function handleSubmitRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetOrgId || !roleName.trim() || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      if (editingRole) {
        await client.organization.updateRole({
          organizationId: targetOrgId,
          roleId: editingRole.id,
          data: {
            roleName: roleName.trim(),
            permission: permMap,
          },
        });
        setStatusMsg({ tone: "nominal", text: t.roleUpdated });
      } else {
        await client.organization.createRole({
          organizationId: targetOrgId,
          role: roleName.trim(),
          permission: permMap,
        });
        setStatusMsg({ tone: "nominal", text: t.roleCreated });
      }
      setDialogOpen(false);
      await loadData();
      await onChanged?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatusMsg({ tone: "danger", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deletingRole || !targetOrgId || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await client.organization.deleteRole({
        organizationId: targetOrgId,
        roleId: deletingRole.id,
      });
      setDeletingRole(null);
      setStatusMsg({ tone: "nominal", text: t.roleDeleted });
      await loadData();
      await onChanged?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatusMsg({ tone: "danger", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={slot("card", `ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-xs ${className ?? ""}`)}>
      <CardHeader className={slot("header", "ba:flex ba:flex-row ba:items-center ba:justify-between ba:gap-3 ba:border-b ba:border-border ba:px-6 ba:py-5")}>
        <CardTitle className={slot("title", "ba:text-base ba:font-semibold")}>
          {t.roles} ({roles.length})
        </CardTitle>
        {canCreate && (
          <Button
            type="button"
            size="sm"
            onClick={openCreateDialog}
            className={slot("primaryButton", "ba:inline-flex ba:h-8 ba:items-center ba:gap-1.5 ba:rounded-md ba:bg-primary ba:px-3 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer")}
          >
            <Plus className="ba:size-3.5" aria-hidden="true" />
            <span>{t.createRole}</span>
          </Button>
        )}
      </CardHeader>

      <CardContent className={slot("content", "ba:flex ba:flex-col ba:gap-3 ba:px-6 ba:py-5")}>
        {statusMsg && <StatusText tone={statusMsg.tone} label={statusMsg.text} />}

        {loading ? (
          <StatePanel mode="loading" skeletonRows={3} />
        ) : !canRead ? (
          <StatePanel mode="empty" title={t.noPermissionReadRoles} />
        ) : roles.length === 0 ? (
          <StatePanel mode="empty" title={t.noRoles} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {roles.map((roleItem) => {
              const entries = Object.entries(roleItem.permission ?? {}).filter(
                ([, acts]) => acts.length > 0,
              );
              return (
                <div
                  key={roleItem.id}
                  className={slot("row", "ba:flex ba:flex-col ba:gap-3 ba:px-4 ba:py-3 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between")}
                >
                  <div className="ba:min-w-0 ba:space-y-1.5">
                    <div className="ba:flex ba:items-center ba:gap-2">
                      <Shield className="ba:size-4 ba:shrink-0 ba:text-primary" aria-hidden="true" />
                      <span className="ba:font-mono ba:text-sm ba:font-semibold">{roleItem.role}</span>
                    </div>
                    <div className="ba:flex ba:flex-wrap ba:gap-1.5">
                      {entries.map(([resource, actions]) => (
                        <Badge
                          key={`${roleItem.id}-${resource}`}
                          variant="secondary"
                          className="ba:rounded-md ba:bg-secondary ba:px-2 ba:py-0.5 ba:text-[11px]"
                        >
                          {t.resourceLabels[resource] ?? resource}:{" "}
                          {actions.map((a) => t.actionLabels[a] ?? a).join(", ")}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  <div className="ba:flex ba:shrink-0 ba:items-center ba:gap-2">
                    {canUpdate && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t.editRoleTitle}
                        onClick={() => openEditDialog(roleItem)}
                        className="ba:inline-flex ba:h-7 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-border ba:px-2.5 ba:text-xs ba:cursor-pointer"
                      >
                        <Pencil className="ba:size-3" aria-hidden="true" />
                        <span>{t.editRoleTitle}</span>
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t.deleteRole}
                        onClick={() => setDeletingRole(roleItem)}
                        className="ba:inline-flex ba:h-7 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-destructive/40 ba:px-2 ba:text-xs ba:text-destructive ba:cursor-pointer ba:hover:bg-destructive/10"
                      >
                        <Trash2 className="ba:size-3" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <Modal
        open={dialogOpen}
        title={editingRole ? t.editRoleTitle : t.createRole}
        onClose={() => {
          if (!busy) setDialogOpen(false);
        }}
      >
        <form onSubmit={handleSubmitRole} className="ba:flex ba:flex-col ba:gap-4">
          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-role-name" className="ba:text-xs ba:font-medium">
              {t.roleName}
            </Label>
            <Input
              id="band-auth-role-name"
              type="text"
              required
              disabled={busy}
              placeholder={t.roleNamePlaceholder}
              value={roleName}
              onChange={(e) => setRoleName(e.target.value)}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:font-mono ba:text-sm"
            />
          </div>

          <div className="ba:space-y-2">
            <p className="ba:text-xs ba:font-semibold">{t.permissions}</p>
            <div className="ba:max-h-60 ba:space-y-2 ba:overflow-y-auto ba:rounded-lg ba:border ba:border-border ba:p-3">
              {Object.entries(permissionStatements).map(([resource, actions]) => (
                <div key={resource} className="ba:space-y-1.5 ba:border-b ba:border-border ba:pb-2 ba:last:border-b-0 ba:last:pb-0">
                  <p className="ba:text-xs ba:font-medium ba:text-foreground">
                    {t.resourceLabels[resource] ?? resource}
                  </p>
                  <div className="ba:flex ba:flex-wrap ba:gap-2">
                    {actions.map((action) => {
                      const checked = permMap[resource]?.includes(action) ?? false;
                      return (
                        <label
                          key={`${resource}-${action}`}
                          className="ba:inline-flex ba:cursor-pointer ba:items-center ba:gap-1.5 ba:rounded ba:border ba:border-border ba:px-2 ba:py-1 ba:text-xs"
                        >
                          <input
                            type="checkbox"
                            disabled={busy}
                            checked={checked}
                            onChange={() => togglePermission(resource, action)}
                          />
                          <span>{t.actionLabels[action] ?? action}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setDialogOpen(false)}
              className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
            >
              {localization.common.cancel}
            </Button>
            <Button
              type="submit"
              disabled={busy || !roleName.trim()}
              className="ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.saving : localization.common.save}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deletingRole)}
        title={t.deleteRole}
        onClose={() => {
          if (!busy) setDeletingRole(null);
        }}
      >
        <div className="ba:flex ba:flex-col ba:gap-4">
          {deletingRole && (
            <p className="ba:font-mono ba:text-sm ba:font-medium">{deletingRole.role}</p>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setDeletingRole(null)}
              className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
            >
              {localization.common.cancel}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void handleConfirmDelete()}
              className="ba:h-9 ba:rounded-md ba:bg-destructive ba:px-4 ba:text-xs ba:font-medium ba:text-destructive-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.loading : localization.common.delete}
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
