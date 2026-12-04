// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { OrganizationMemberRecord, OrganizationRoleRecord } from "@band-auth/js";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Label,
  Modal,
  SectionHeader,
  SegmentedTabs,
  StatePanel,
} from "@idp/ui";
import { Pencil, Plus, Shield, Trash2 } from "lucide-react";
import { DEFAULT_PERMISSION_STATEMENTS } from "../organization/org-shared.js";
import { AdminNoticeBanner, useAdminEnv, useStepUpRunner } from "./admin-shared.js";
import type { AdminClaimDefinition, AdminComponentBaseProps } from "./admin-types.js";
import { SiteClaimsDictionarySection } from "./site-claims-section.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface RolesPermissionsProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  organizationId?: string;
  siteId?: string;
  permissionStatements?: Record<string, readonly string[]>;
  defaultTab?: "matrix" | "claims" | "assign";
}

/**
 * 权限与角色管理组件：
 * 1. 组织动态角色权限矩阵（资源 × 动作勾选 + CRUD）
 * 2. 应用自定义 Claim 字典（console 下管理定义）
 * 3. 按用户 / sub 分配组织/平台角色与写入用户 Claim（兼容 console 与 widget）
 */
export function RolesPermissions({
  organizationId: orgIdProp,
  siteId: siteIdProp,
  permissionStatements = DEFAULT_PERMISSION_STATEMENTS,
  defaultTab = "matrix",
  ...baseProps
}: RolesPermissionsProps) {
  const { client, adminClient, isConsole, isWidget, readOnly, locale, t, slot, formatErr } =
    useAdminEnv(baseProps);
  const { runWithStepUp, stepUpElement } = useStepUpRunner(locale);

  const [tab, setTab] = useState<"matrix" | "claims" | "assign">(defaultTab);
  const [orgId, setOrgId] = useState(orgIdProp ?? "");
  const [siteId, setSiteId] = useState(siteIdProp ?? "");

  const [roles, setRoles] = useState<OrganizationRoleRecord[]>([]);
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [claimsDefs, setClaimsDefs] = useState<AdminClaimDefinition[]>([]);
  const [loading, setLoading] = useState(false);

  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<OrganizationRoleRecord | null>(null);
  const [roleName, setRoleName] = useState("");
  const [permMap, setPermMap] = useState<Record<string, string[]>>({});

  const [targetSub, setTargetSub] = useState("");
  const [assignRole, setAssignRole] = useState("member");
  const [platformAssignId, setPlatformAssignId] = useState("");
  const [platformRole, setPlatformRole] = useState("user");
  const [subClaims, setSubClaims] = useState<Record<string, unknown>>({});
  const [writeClaimName, setWriteClaimName] = useState("");
  const [writeClaimValue, setWriteClaimValue] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (orgIdProp) setOrgId(orgIdProp);
  }, [orgIdProp]);

  useEffect(() => {
    if (siteIdProp) setSiteId(siteIdProp);
  }, [siteIdProp]);

  const loadRoles = useCallback(async () => {
    if (!isConsole || !orgId.trim()) return;
    setLoading(true);
    setError("");
    try {
      const [roleList, fullOrg] = await Promise.all([
        client.organization.listRoles({ organizationId: orgId.trim() }).catch(() => []),
        client.organization.getFull({ organizationId: orgId.trim() }).catch(() => null),
      ]);
      setRoles(Array.isArray(roleList) ? roleList : []);
      setMembers(fullOrg?.members ?? []);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setLoading(false);
    }
  }, [client, formatErr, isConsole, orgId]);

  const loadClaimsDefs = useCallback(async () => {
    if (!isConsole || !siteId.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await adminClient.readSiteClaims(siteId.trim());
      setClaimsDefs(res.definitions ?? []);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setLoading(false);
    }
  }, [adminClient, formatErr, isConsole, siteId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (tab === "matrix" && isConsole && orgId.trim()) void loadRoles();
    if (tab === "claims" && isConsole && siteId.trim()) void loadClaimsDefs();
  }, [isConsole, loadClaimsDefs, loadRoles, orgId, siteId, tab]);

  function togglePerm(resource: string, action: string) {
    setPermMap((prev) => {
      const cur = prev[resource] ?? [];
      const nextActions = cur.includes(action) ? cur.filter((a) => a !== action) : [...cur, action];
      const next = { ...prev };
      if (nextActions.length === 0) delete next[resource];
      else next[resource] = nextActions;
      return next;
    });
  }

  async function handleSaveRole(e: FormEvent) {
    e.preventDefault();
    if (!orgId.trim() || !roleName.trim() || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (editingRole) {
        await client.organization.updateRole({
          organizationId: orgId.trim(),
          roleId: editingRole.id,
          data: { roleName: roleName.trim(), permission: permMap },
        });
      } else {
        await client.organization.createRole({
          organizationId: orgId.trim(),
          role: roleName.trim(),
          permission: permMap,
        });
      }
      setRoleDialogOpen(false);
      setNotice(t.roles.roleSaved);
      await loadRoles();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteRole(roleId: string) {
    if (!orgId.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.deleteRole({ organizationId: orgId.trim(), roleId });
      setNotice(t.roles.roleDeleted);
      await loadRoles();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignOrgRole(e: FormEvent) {
    e.preventDefault();
    if (!orgId.trim() || !targetSub.trim() || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (isWidget) {
        await adminClient.mutateWidgetOrganization({
          action: "set_role",
          organizationId: orgId.trim(),
          sub: targetSub.trim(),
          role: assignRole.trim(),
        });
      } else {
        const member = members.find(
          (m) => m.id === targetSub.trim() || m.userId === targetSub.trim() || m.user?.email === targetSub.trim(),
        );
        await client.organization.updateMemberRole({
          organizationId: orgId.trim(),
          memberId: member?.id ?? targetSub.trim(),
          role: assignRole.trim(),
        });
      }
      setNotice(t.roles.roleSaved);
      await loadRoles();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignPlatformRole(e: FormEvent) {
    e.preventDefault();
    if (!isConsole || !platformAssignId.trim() || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await runWithStepUp(async (totpCode) => {
        const val = platformAssignId.trim();
        await adminClient.setUserRole({
          ...(val.includes("@") ? { email: val } : { userId: val }),
          role: platformRole,
          totpCode,
        });
        setNotice(t.roles.roleSaved);
      }, t.roles.assignPlatformRole);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadSubClaims() {
    if (!isConsole || !siteId.trim() || !targetSub.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await adminClient.readSiteClaims(siteId.trim(), targetSub.trim());
      setSubClaims(res.claims ?? {});
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleWriteSubClaim(e: FormEvent) {
    e.preventDefault();
    if (!targetSub.trim() || !writeClaimName.trim() || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      let parsed: unknown = writeClaimValue;
      try {
        parsed = JSON.parse(writeClaimValue);
      } catch {
        parsed = writeClaimValue;
      }
      await adminClient.writeSiteClaim({
        ...(isConsole && siteId.trim() ? { siteId: siteId.trim() } : {}),
        sub: targetSub.trim(),
        claimName: writeClaimName.trim(),
        value: parsed,
      });
      setNotice(t.roles.claimWritten);
      setSubClaims((prev) => ({ ...prev, [writeClaimName.trim()]: parsed }));
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      data-band-auth-roles-permissions=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader title={t.roles.title} description={t.roles.description} />
      </CardHeader>

      <CardContent className={slot("content", "ba:space-y-4")}>
        <div className="ba:grid ba:grid-cols-1 ba:gap-2 sm:ba:grid-cols-2">
          <div className="ba:space-y-1">
            <Label>{t.roles.orgIdLabel}</Label>
            <Input value={orgId} onChange={(e) => setOrgId(e.target.value)} placeholder="org_..." className={slot("input")} />
          </div>
          {isConsole && (
            <div className="ba:space-y-1">
              <Label>{t.roles.siteIdLabel}</Label>
              <Input value={siteId} onChange={(e) => setSiteId(e.target.value)} placeholder="site_..." className={slot("input")} />
            </div>
          )}
        </div>

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "matrix", label: t.roles.matrixTab },
            { value: "claims", label: t.roles.claimsTab },
            { value: "assign", label: t.roles.assignTab },
          ]}
        />

        <AdminNoticeBanner error={error} notice={notice} />

        {tab === "matrix" && (
          !isConsole ? (
            <p className="ba:text-xs ba:text-muted-foreground">{t.common.consoleOnlyNotice}</p>
          ) : (
            <div className="ba:space-y-3">
              <div className="ba:flex ba:items-center ba:justify-between">
                <Button type="button" size="sm" variant="outline" onClick={() => void loadRoles()}>
                  {t.common.refresh}
                </Button>
                {!readOnly && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!orgId.trim()}
                    onClick={() => {
                      setEditingRole(null);
                      setRoleName("");
                      setPermMap({});
                      setRoleDialogOpen(true);
                    }}
                  >
                    <Plus className="ba:size-3.5" />
                    {t.roles.createRole}
                  </Button>
                )}
              </div>
              {loading ? (
                <StatePanel mode="loading" />
              ) : roles.length === 0 ? (
                <StatePanel mode="empty" title={t.roles.noRoles} />
              ) : (
                <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
                  {roles.map((r) => (
                    <div key={r.id} className="ba:flex ba:items-center ba:justify-between ba:gap-3 ba:p-3">
                      <div className="ba:space-y-1">
                        <div className="ba:flex ba:items-center ba:gap-2 ba:text-sm ba:font-medium">
                          <Shield className="ba:size-3.5 ba:text-muted-foreground" />
                          <span>{r.role}</span>
                        </div>
                        <div className="ba:flex ba:flex-wrap ba:gap-1">
                          {Object.entries(r.permission ?? {}).map(([res, acts]) => (
                            <Badge key={res} variant="outline">
                              {res}: {acts.join(",")}
                            </Badge>
                          ))}
                        </div>
                      </div>
                      {!readOnly && (
                        <div className="ba:flex ba:gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingRole(r);
                              setRoleName(r.role);
                              setPermMap({ ...(r.permission ?? {}) });
                              setRoleDialogOpen(true);
                            }}
                          >
                            <Pencil className="ba:size-3.5" />
                          </Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => void handleDeleteRole(r.id)}>
                            <Trash2 className="ba:size-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        )}

        {tab === "claims" && (
          <SiteClaimsDictionarySection
            adminClient={adminClient}
            isConsole={isConsole}
            readOnly={readOnly}
            siteId={siteId}
            claimsDefs={claimsDefs}
            t={t}
            onReload={loadClaimsDefs}
            onStatus={(errMsg, noticeMsg) => {
              setError(errMsg);
              setNotice(noticeMsg);
            }}
          />
        )}

        {tab === "assign" && (
          <div className="ba:space-y-4">
            {!readOnly && (
              <div className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:p-3">
                <Label>{t.roles.assignOrgRole}</Label>
                <form onSubmit={handleAssignOrgRole} className="ba:grid ba:grid-cols-1 ba:gap-2 sm:ba:grid-cols-3">
                  <Input value={targetSub} onChange={(e) => setTargetSub(e.target.value)} placeholder={t.roles.targetSub} required />
                  <Input value={assignRole} onChange={(e) => setAssignRole(e.target.value)} placeholder="member / admin / custom" required />
                  <Button type="submit" size="sm" disabled={busy || !orgId.trim()}>
                    {t.roles.assignOrgRole}
                  </Button>
                </form>
              </div>
            )}

            {isConsole && !readOnly && (
              <div className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:p-3">
                <Label>{t.roles.assignPlatformRole}</Label>
                <form onSubmit={handleAssignPlatformRole} className="ba:grid ba:grid-cols-1 ba:gap-2 sm:ba:grid-cols-3">
                  <Input value={platformAssignId} onChange={(e) => setPlatformAssignId(e.target.value)} placeholder={t.roles.targetUserId} required />
                  <select value={platformRole} onChange={(e) => setPlatformRole(e.target.value)} className="ba:h-9 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2 ba:text-xs">
                    <option value="user">user</option>
                    <option value="auditor">auditor</option>
                    <option value="operator">operator</option>
                    <option value="super_admin">super_admin</option>
                  </select>
                  <Button type="submit" size="sm" disabled={busy}>
                    {t.roles.assignPlatformRole}
                  </Button>
                </form>
              </div>
            )}

            <div className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:p-3">
              <div className="ba:flex ba:items-center ba:justify-between">
                <Label>{t.roles.writeClaim}</Label>
                {isConsole && (
                  <Button type="button" size="sm" variant="outline" onClick={() => void handleLoadSubClaims()}>
                    {t.roles.loadClaims}
                  </Button>
                )}
              </div>
              {!readOnly && (
                <form onSubmit={handleWriteSubClaim} className="ba:grid ba:grid-cols-1 ba:gap-2 sm:ba:grid-cols-4">
                  <Input value={targetSub} onChange={(e) => setTargetSub(e.target.value)} placeholder={t.roles.targetSub} required />
                  <Input value={writeClaimName} onChange={(e) => setWriteClaimName(e.target.value)} placeholder={t.roles.claimName} required />
                  <Input value={writeClaimValue} onChange={(e) => setWriteClaimValue(e.target.value)} placeholder='值（如 "vip" 或 ["a"]）' required />
                  <Button type="submit" size="sm" disabled={busy}>
                    {t.roles.writeClaim}
                  </Button>
                </form>
              )}
              {readOnly && isConsole && (
                <Input value={targetSub} onChange={(e) => setTargetSub(e.target.value)} placeholder={t.roles.targetSub} />
              )}
              {Object.keys(subClaims).length > 0 && (
                <pre className="ba:overflow-x-auto ba:rounded ba:bg-muted ba:p-2 ba:text-[11px]">
                  {JSON.stringify(subClaims, null, 2)}
                </pre>
              )}
            </div>
          </div>
        )}
      </CardContent>

      <Modal open={roleDialogOpen} title={editingRole ? t.roles.editRole : t.roles.createRole} onClose={() => setRoleDialogOpen(false)}>
        <form onSubmit={handleSaveRole} className="ba:space-y-3">
          <div className="ba:space-y-1">
            <Label>{t.roles.roleName}</Label>
            <Input value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder="billing_reviewer" required />
          </div>
          <div className="ba:max-h-56 ba:space-y-2 ba:overflow-y-auto ba:rounded-md ba:border ba:border-border ba:p-2.5">
            {Object.entries(permissionStatements).map(([res, actions]) => (
              <div key={res} className="ba:space-y-1">
                <div className="ba:text-xs ba:font-semibold">{res}</div>
                <div className="ba:flex ba:flex-wrap ba:gap-2">
                  {actions.map((act) => (
                    <label key={act} className="ba:flex ba:items-center ba:gap-1 ba:text-xs">
                      <input type="checkbox" checked={Boolean(permMap[res]?.includes(act))} onChange={() => togglePerm(res, act)} />
                      <span>{act}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRoleDialogOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {t.common.save}
            </Button>
          </div>
        </form>
      </Modal>
      {stepUpElement}
    </Card>
  );
}
