// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { FullOrganizationRecord, OrganizationRecord } from "@band-auth/js";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Label,
  MetadataRow,
  Modal,
  SectionHeader,
  StatePanel,
  formatIsoDateTime,
} from "@idp/ui";
import { Building2, Plus, RefreshCw, Search, Trash2, Users } from "lucide-react";
import { AdminConfirmModal, AdminNoticeBanner, useAdminEnv, useDebouncedValue } from "./admin-shared.js";
import type { AdminComponentBaseProps } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface OrganizationsManagementProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  initialOrganizations?: OrganizationRecord[];
  onSelectOrganization?: (org: OrganizationRecord) => void;
}

/**
 * 组织与成员治理组件：支持在 console（/organization/*）与 widget（/platform/widgets/api/organizations）
 * 两种模式下创建、查询、编辑、解散组织及添加/调整/移除组织成员。
 */
export function OrganizationsManagement({
  initialOrganizations,
  onSelectOrganization,
  ...baseProps
}: OrganizationsManagementProps) {
  const { client, adminClient, isWidget, readOnly, t, slot, formatErr } = useAdminEnv(baseProps);

  const [orgs, setOrgs] = useState<OrganizationRecord[]>(initialOrganizations ?? []);
  const [selectedOrg, setSelectedOrg] = useState<FullOrganizationRecord | null>(null);
  const [loading, setLoading] = useState(initialOrganizations === undefined);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);

  const [createOpen, setCreateOpen] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [orgLogo, setOrgLogo] = useState("");

  const [editName, setEditName] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [memberTarget, setMemberTarget] = useState("");
  const [memberRole, setMemberRole] = useState("member");
  const [deleteTarget, setDeleteTarget] = useState<OrganizationRecord | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = isWidget
        ? (await adminClient.listWidgetOrganizations()).organizations
        : await client.organization.list();
      setOrgs(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setLoading(false);
    }
  }, [adminClient, baseProps.onError, client, formatErr, isWidget]);

  useEffect(() => {
    if (initialOrganizations === undefined && typeof window !== "undefined") {
      void loadOrganizations();
    }
  }, [initialOrganizations, loadOrganizations]);

  const filteredOrgs = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return orgs;
    return orgs.filter(
      (o) =>
        o.name.toLowerCase().includes(q) ||
        o.slug.toLowerCase().includes(q) ||
        o.id.toLowerCase().includes(q),
    );
  }, [debouncedQuery, orgs]);

  async function openOrgDetails(org: OrganizationRecord) {
    onSelectOrganization?.(org);
    setEditName(org.name);
    setEditSlug(org.slug);
    if (isWidget) {
      setSelectedOrg({ ...org, members: [], invitations: [] });
      return;
    }
    try {
      const full = await client.organization.getFull({ organizationId: org.id });
      setSelectedOrg(full ?? { ...org, members: [], invitations: [] });
    } catch (err) {
      setError(formatErr(err));
    }
  }

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    if (!orgName.trim() || !orgSlug.trim() || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (isWidget) {
        await adminClient.mutateWidgetOrganization({
          action: "create",
          name: orgName.trim(),
          slug: orgSlug.trim().toLowerCase(),
        });
      } else {
        await client.organization.create({
          name: orgName.trim(),
          slug: orgSlug.trim().toLowerCase(),
          ...(orgLogo.trim() ? { logo: orgLogo.trim() } : {}),
        });
      }
      setCreateOpen(false);
      setOrgName("");
      setOrgSlug("");
      setOrgLogo("");
      setNotice(t.orgs.createOrg);
      await loadOrganizations();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateOrg(e: FormEvent) {
    e.preventDefault();
    if (!selectedOrg || isWidget || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.update({
        organizationId: selectedOrg.id,
        data: { name: editName.trim(), slug: editSlug.trim() },
      });
      setNotice(t.common.save);
      await loadOrganizations();
      await openOrgDetails({ ...selectedOrg, name: editName.trim(), slug: editSlug.trim() });
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!selectedOrg || !memberTarget.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (isWidget) {
        await adminClient.mutateWidgetOrganization({
          action: "add_member",
          organizationId: selectedOrg.id,
          sub: memberTarget.trim(),
          role: memberRole,
        });
      } else {
        await client.organization.inviteMember({
          email: memberTarget.trim(),
          role: memberRole,
          organizationId: selectedOrg.id,
        });
        await openOrgDetails(selectedOrg);
      }
      setMemberTarget("");
      setNotice(t.orgs.addMember);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(memberId: string) {
    if (!selectedOrg || isWidget || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.removeMember({
        memberIdOrEmail: memberId,
        organizationId: selectedOrg.id,
      });
      await openOrgDetails(selectedOrg);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteOrg() {
    if (!deleteTarget || isWidget || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.delete(deleteTarget.id);
      setDeleteTarget(null);
      setSelectedOrg(null);
      await loadOrganizations();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      data-band-auth-organizations-management=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.orgs.title}
          description={t.orgs.description}
          actions={
            <div className="ba:flex ba:gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void loadOrganizations()}>
                <RefreshCw className="ba:size-3.5" />
                {t.common.refresh}
              </Button>
              {!readOnly && (
                <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="ba:size-3.5" />
                  {t.orgs.createOrg}
                </Button>
              )}
            </div>
          }
        />
      </CardHeader>

      <CardContent className={slot("content", "ba:space-y-4")}>
        <AdminNoticeBanner error={error} notice={notice} />
        <div className="ba:relative">
          <Search className="ba:pointer-events-none ba:absolute ba:left-2.5 ba:top-2.5 ba:size-4 ba:text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.common.searchPlaceholder}
            className={slot("input", "ba:pl-8")}
          />
        </div>

        {loading ? (
          <StatePanel mode="loading" />
        ) : filteredOrgs.length === 0 ? (
          <StatePanel mode="empty" title={t.orgs.noOrgs} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {filteredOrgs.map((org) => (
              <div
                key={org.id}
                className="ba:flex ba:flex-col ba:gap-2 ba:p-3.5 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between"
              >
                <div className="ba:space-y-1">
                  <div className="ba:flex ba:items-center ba:gap-2 ba:text-sm ba:font-medium">
                    <Building2 className="ba:size-4 ba:text-muted-foreground" />
                    <span>{org.name}</span>
                    <Badge variant="outline">{org.slug}</Badge>
                  </div>
                  <MetadataRow
                    items={[
                      { label: "ID", value: org.id, mono: true },
                      { label: t.common.createdAt, value: formatIsoDateTime(org.createdAt) },
                    ]}
                  />
                </div>
                <div className="ba:flex ba:gap-1.5">
                  <Button type="button" size="sm" variant="outline" onClick={() => void openOrgDetails(org)}>
                    <Users className="ba:size-3.5" />
                    {t.orgs.members}
                  </Button>
                  {!isWidget && !readOnly && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setDeleteTarget(org)}
                    >
                      <Trash2 className="ba:size-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Modal open={createOpen} title={t.orgs.createOrg} onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateOrg} className="ba:space-y-3">
          <div className="ba:space-y-1">
            <Label>{t.orgs.orgName}</Label>
            <Input value={orgName} onChange={(e) => setOrgName(e.target.value)} required />
          </div>
          <div className="ba:space-y-1">
            <Label>{t.orgs.orgSlug}</Label>
            <Input value={orgSlug} onChange={(e) => setOrgSlug(e.target.value)} placeholder="acme-org" required />
          </div>
          {!isWidget && (
            <div className="ba:space-y-1">
              <Label>{t.orgs.orgLogo}</Label>
              <Input value={orgLogo} onChange={(e) => setOrgLogo(e.target.value)} />
            </div>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {t.common.create}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(selectedOrg)}
        title={selectedOrg?.name ?? ""}
        description={selectedOrg?.slug}
        onClose={() => setSelectedOrg(null)}
      >
        {selectedOrg && (
          <div className="ba:space-y-4">
            {!isWidget && !readOnly && (
              <form onSubmit={handleUpdateOrg} className="ba:grid ba:grid-cols-2 ba:gap-2">
                <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
                <Input value={editSlug} onChange={(e) => setEditSlug(e.target.value)} />
                <Button type="submit" size="sm" className="ba:col-span-2" disabled={busy}>
                  {t.common.save}
                </Button>
              </form>
            )}
            {!readOnly && (
              <form onSubmit={handleAddMember} className="ba:flex ba:gap-2">
                <Input
                  value={memberTarget}
                  onChange={(e) => setMemberTarget(e.target.value)}
                  placeholder={isWidget ? t.roles.targetSub : t.invitations.email}
                  required
                />
                <Input
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value)}
                  className="ba:w-28"
                />
                <Button type="submit" size="sm" disabled={busy}>
                  {t.orgs.addMember}
                </Button>
              </form>
            )}
            <div className="ba:max-h-56 ba:divide-y ba:divide-border ba:overflow-y-auto ba:rounded-md ba:border ba:border-border">
              {selectedOrg.members.length === 0 ? (
                <p className="ba:p-3 ba:text-xs ba:text-muted-foreground">{t.orgs.noMembers}</p>
              ) : (
                selectedOrg.members.map((m) => (
                  <div key={m.id} className="ba:flex ba:items-center ba:justify-between ba:p-2.5 ba:text-xs">
                    <div>
                      <div className="ba:font-medium">{m.user?.name || m.user?.email || m.userId}</div>
                      <div className="ba:text-muted-foreground">{m.role}</div>
                    </div>
                    {!isWidget && !readOnly && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleRemoveMember(m.id)}
                      >
                        {t.orgs.removeMember}
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>

      <AdminConfirmModal
        open={Boolean(deleteTarget)}
        title={t.orgs.deleteOrg}
        description={deleteTarget?.name}
        confirmLabel={t.orgs.deleteOrg}
        cancelLabel={t.common.cancel}
        requireMatch={deleteTarget?.slug}
        matchHint={t.orgs.deleteOrgConfirm}
        loading={busy}
        onConfirm={handleDeleteOrg}
        onCancel={() => setDeleteTarget(null)}
      />
    </Card>
  );
}
