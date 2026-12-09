/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  OrganizationMemberRecord,
  OrganizationRecord,
  OrganizationRoleRecord,
} from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@idp/ui/atoms";
import { Modal, StatePanel, StatusText } from "@idp/ui/primitives";
import { Pencil, Search, ShieldCheck, Trash2 } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  getOrgText,
  hasMemberRole,
  memberRoleLabels,
  mergeOrganizationRoleLabels,
  parseMemberRoles,
} from "./org-shared.js";

export interface MembersCardProps {
  organization?: OrganizationRecord | null;
  organizationId?: string;
  members?: OrganizationMemberRecord[];
  roles?: OrganizationRoleRecord[];
  allowMultipleRoles?: boolean;
  onChanged?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 组织成员管理卡片组件：支持按名称/邮箱搜索与角色筛选、修改成员角色（含多角色与最后所有者保护）及移除成员。
 */
export function MembersCard({
  organization,
  organizationId: orgIdProp,
  members: membersProp,
  roles: rolesProp,
  allowMultipleRoles = false,
  onChanged,
  onError,
  className,
  classNames,
}: MembersCardProps) {
  const {
    client,
    locale,
    localization,
    classNames: providerClassNames,
  } = useBandAuth();
  const { user, session } = useSession();
  const t = getOrgText(locale, localization);

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const targetOrgId = orgIdProp ?? organization?.id ?? session?.activeOrganizationId ?? undefined;

  const [fetchedMembers, setFetchedMembers] = useState<OrganizationMemberRecord[]>([]);
  const [dynamicRoles, setDynamicRoles] = useState<OrganizationRoleRecord[]>([]);
  const [loading, setLoading] = useState(membersProp === undefined);
  const [canUpdate, setCanUpdate] = useState(false);
  const [canDelete, setCanDelete] = useState(false);

  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [status, setStatus] = useState<{ tone: "nominal" | "danger"; text: string } | null>(null);

  const [editingMember, setEditingMember] = useState<OrganizationMemberRecord | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [removingMember, setRemovingMember] = useState<OrganizationMemberRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!targetOrgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const tasks: Promise<unknown>[] = [];
      if (membersProp === undefined) {
        tasks.push(
          client.organization.getFull({ organizationId: targetOrgId }).then((full) => {
            setFetchedMembers(full?.members ?? []);
          }),
        );
      }
      if (rolesProp === undefined) {
        tasks.push(
          client.organization
            .listRoles({ organizationId: targetOrgId })
            .then((list) => setDynamicRoles(Array.isArray(list) ? list : []))
            .catch(() => setDynamicRoles([])),
        );
      }
      tasks.push(
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { member: ["update"] } })
          .then((res) => setCanUpdate(Boolean(res.success)))
          .catch(() => setCanUpdate(false)),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { member: ["delete"] } })
          .then((res) => setCanDelete(Boolean(res.success)))
          .catch(() => setCanDelete(false)),
      );
      await Promise.all(tasks);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, [client, membersProp, onError, rolesProp, targetOrgId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const members = membersProp ?? fetchedMembers;
  const mergedRoleMap = useMemo(
    () => mergeOrganizationRoleLabels(t.builtInRoles, rolesProp ?? dynamicRoles),
    [dynamicRoles, rolesProp, t.builtInRoles],
  );

  const currentMember = members.find((m) => m.userId === user?.id);
  const isCurrentOwner = hasMemberRole(currentMember?.role, "owner");
  const ownerCount = useMemo(
    () => members.filter((m) => hasMemberRole(m.role, "owner")).length,
    [members],
  );

  const assignableRoles = useMemo(
    () => Object.entries(mergedRoleMap).filter(([roleKey]) => isCurrentOwner || roleKey !== "owner"),
    [isCurrentOwner, mergedRoleMap],
  );

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((member) => {
      if (roleFilter !== "all" && !hasMemberRole(member.role, roleFilter)) return false;
      if (!q) return true;
      const name = member.user?.name?.toLowerCase() ?? "";
      const email = member.user?.email?.toLowerCase() ?? "";
      return name.includes(q) || email.includes(q);
    });
  }, [members, query, roleFilter]);

  function openRoleEditor(member: OrganizationMemberRecord) {
    const parsed = parseMemberRoles(member.role);
    setEditingMember(member);
    setSelectedRoles(parsed.length > 0 ? (allowMultipleRoles ? parsed : [parsed[0]!]) : ["member"]);
  }

  async function handleSaveRoles() {
    if (!editingMember || !targetOrgId || selectedRoles.length === 0 || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await client.organization.updateMemberRole({
        memberId: editingMember.id,
        organizationId: targetOrgId,
        role: allowMultipleRoles ? selectedRoles : selectedRoles[0]!,
      });
      setEditingMember(null);
      setStatus({ tone: "nominal", text: t.memberRoleUpdated });
      await loadData();
      await onChanged?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ tone: "danger", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember() {
    if (!removingMember || !targetOrgId || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      await client.organization.removeMember({
        memberIdOrEmail: removingMember.id,
        organizationId: targetOrgId,
      });
      setRemovingMember(null);
      setStatus({ tone: "nominal", text: t.memberRemoved });
      await loadData();
      await onChanged?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ tone: "danger", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={slot("card", `ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-xs ${className ?? ""}`)}>
      <CardHeader className={slot("header", "ba:flex ba:flex-col ba:gap-3 ba:border-b ba:border-border ba:px-6 ba:py-5 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between")}>
        <CardTitle className={slot("title", "ba:text-base ba:font-semibold")}>
          {t.members} ({members.length})
        </CardTitle>
        <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
          <div className="ba:relative">
            <Search className="ba:pointer-events-none ba:absolute ba:left-2.5 ba:top-2.5 ba:size-3.5 ba:text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              placeholder={t.searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="ba:h-8 ba:w-44 ba:rounded-md ba:border ba:border-input ba:bg-background ba:pl-8 ba:pr-2.5 ba:text-xs"
            />
          </div>
          <select
            aria-label={t.role}
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="ba:h-8 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2.5 ba:text-xs ba:text-foreground"
          >
            <option value="all">{t.all}</option>
            {Object.entries(mergedRoleMap).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </CardHeader>

      <CardContent className={slot("content", "ba:flex ba:flex-col ba:gap-3 ba:px-6 ba:py-5")}>
        {status && <StatusText tone={status.tone} label={status.text} />}

        {loading ? (
          <StatePanel mode="loading" skeletonRows={3} />
        ) : filteredMembers.length === 0 ? (
          <StatePanel mode="empty" title={t.noMembers} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {filteredMembers.map((member) => {
              const displayName = member.user?.name || member.user?.email || member.userId;
              const labels = memberRoleLabels(member.role, mergedRoleMap);
              const isSelf = member.userId === user?.id;
              const targetIsOwner = hasMemberRole(member.role, "owner");
              const lastOwnerLocked = targetIsOwner && ownerCount <= 1;
              const canManageTarget = isCurrentOwner || !targetIsOwner;

              return (
                <div
                  key={member.id}
                  className={slot("row", "ba:flex ba:flex-col ba:gap-3 ba:px-4 ba:py-3 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between")}
                >
                  <div className="ba:flex ba:min-w-0 ba:items-center ba:gap-3">
                    <span className="ba:inline-flex ba:size-8 ba:shrink-0 ba:items-center ba:justify-center ba:rounded-full ba:bg-primary/10 ba:text-xs ba:font-semibold ba:text-primary">
                      {displayName.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="ba:min-w-0">
                      <p className="ba:truncate ba:text-sm ba:font-medium">{displayName}</p>
                      {member.user?.email && member.user?.name && (
                        <p className="ba:truncate ba:text-xs ba:text-muted-foreground">{member.user.email}</p>
                      )}
                    </div>
                  </div>

                  <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
                    <div className="ba:flex ba:flex-wrap ba:gap-1">
                      {labels.map((label, idx) => (
                        <Badge
                          key={`${member.id}-role-${idx}`}
                          variant="secondary"
                          className={slot("badge", "ba:rounded-md ba:bg-secondary ba:px-2 ba:py-0.5 ba:text-xs ba:text-secondary-foreground")}
                        >
                          {label}
                        </Badge>
                      ))}
                    </div>

                    {canUpdate && canManageTarget && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t.editRole}
                        onClick={() => openRoleEditor(member)}
                        className="ba:inline-flex ba:h-7 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-border ba:px-2 ba:text-xs ba:cursor-pointer"
                      >
                        <Pencil className="ba:size-3" aria-hidden="true" />
                        <span>{t.editRole}</span>
                      </Button>
                    )}

                    {canDelete && !isSelf && canManageTarget && !lastOwnerLocked && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t.removeMember}
                        onClick={() => setRemovingMember(member)}
                        className="ba:inline-flex ba:h-7 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-destructive/40 ba:px-2 ba:text-xs ba:text-destructive ba:cursor-pointer ba:hover:bg-destructive/10"
                      >
                        <Trash2 className="ba:size-3" aria-hidden="true" />
                        <span>{t.removeMember}</span>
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
        open={Boolean(editingMember)}
        title={t.editRole}
        description={editingMember?.user?.email ?? editingMember?.user?.name ?? undefined}
        onClose={() => {
          if (!busy) setEditingMember(null);
        }}
      >
        <div className="ba:flex ba:flex-col ba:gap-4">
          <div className="ba:flex ba:flex-col ba:gap-2">
            {assignableRoles.map(([roleKey, roleLabel]) => {
              const checked = selectedRoles.includes(roleKey);
              const isLastOwnerRole =
                editingMember &&
                hasMemberRole(editingMember.role, "owner") &&
                ownerCount <= 1 &&
                roleKey === "owner";

              return (
                <label
                  key={roleKey}
                  className="ba:flex ba:cursor-pointer ba:items-center ba:justify-between ba:rounded-lg ba:border ba:border-border ba:px-3 ba:py-2.5 ba:text-sm ba:hover:bg-accent/40"
                >
                  <span className="ba:flex ba:items-center ba:gap-2">
                    <ShieldCheck className="ba:size-4 ba:text-primary" aria-hidden="true" />
                    <span className="ba:font-medium">{roleLabel}</span>
                  </span>
                  <input
                    type={allowMultipleRoles ? "checkbox" : "radio"}
                    name="band-auth-member-role"
                    checked={checked}
                    disabled={busy || Boolean(isLastOwnerRole)}
                    onChange={(e) => {
                      if (!allowMultipleRoles) {
                        setSelectedRoles([roleKey]);
                        return;
                      }
                      if (e.target.checked) {
                        setSelectedRoles((prev) => (prev.includes(roleKey) ? prev : [...prev, roleKey]));
                      } else if (selectedRoles.length > 1) {
                        setSelectedRoles((prev) => prev.filter((item) => item !== roleKey));
                      }
                    }}
                  />
                </label>
              );
            })}
          </div>
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setEditingMember(null)}
              className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
            >
              {localization.common.cancel}
            </Button>
            <Button
              type="button"
              disabled={busy || selectedRoles.length === 0}
              onClick={() => void handleSaveRoles()}
              className="ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.saving : localization.common.save}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(removingMember)}
        title={t.removeMember}
        description={t.removeMemberConfirm}
        onClose={() => {
          if (!busy) setRemovingMember(null);
        }}
      >
        <div className="ba:flex ba:flex-col ba:gap-4">
          {removingMember && (
            <div className="ba:rounded-md ba:border ba:border-border ba:bg-muted/40 ba:px-3 ba:py-2 ba:text-xs">
              {removingMember.user?.name || removingMember.user?.email || removingMember.userId}
            </div>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setRemovingMember(null)}
              className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
            >
              {localization.common.cancel}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void handleRemoveMember()}
              className="ba:h-9 ba:rounded-md ba:bg-destructive ba:px-4 ba:text-xs ba:font-medium ba:text-destructive-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.loading : t.removeMember}
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
