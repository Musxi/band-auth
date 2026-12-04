// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  OrganizationMemberRecord,
  OrganizationTeamMemberRecord,
  OrganizationTeamRecord,
} from "@band-auth/js";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  Label,
  Modal,
  SectionHeader,
  StatePanel,
  formatIsoDateTime,
} from "@idp/ui";
import { Pencil, Plus, RefreshCw, Trash2, UserPlus, Users } from "lucide-react";
import { requestOrgJson } from "../organization/org-shared.js";
import { AdminNoticeBanner, useAdminEnv } from "./admin-shared.js";
import type { AdminComponentBaseProps } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface TeamsManagementProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  organizationId?: string;
  initialTeams?: OrganizationTeamRecord[];
}

/**
 * 组织团队管理组件：支持团队列表、创建、重命名、删除以及团队成员增删。
 */
export function TeamsManagement({
  organizationId: orgIdProp,
  initialTeams,
  ...baseProps
}: TeamsManagementProps) {
  const { client, transport, isConsole, readOnly, t, slot, formatErr } = useAdminEnv(baseProps);

  const [orgId, setOrgId] = useState(orgIdProp ?? "");
  const [teams, setTeams] = useState<OrganizationTeamRecord[]>(initialTeams ?? []);
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingTeam, setEditingTeam] = useState<OrganizationTeamRecord | null>(null);
  const [editName, setEditName] = useState("");
  const [teamMembers, setTeamMembers] = useState<OrganizationTeamMemberRecord[]>([]);
  const [selectedUserId, setSelectedUserId] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (orgIdProp) setOrgId(orgIdProp);
  }, [orgIdProp]);

  const loadTeams = useCallback(async () => {
    if (!isConsole || !orgId.trim()) return;
    setLoading(true);
    setError("");
    try {
      const [teamList, full] = await Promise.all([
        client.organization.listTeams({ organizationId: orgId.trim() }),
        client.organization.getFull({ organizationId: orgId.trim() }).catch(() => null),
      ]);
      setTeams(Array.isArray(teamList) ? teamList : []);
      setMembers(full?.members ?? []);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setLoading(false);
    }
  }, [client, formatErr, isConsole, orgId]);

  useEffect(() => {
    if (initialTeams === undefined && isConsole && orgId.trim() && typeof window !== "undefined") {
      void loadTeams();
    }
  }, [initialTeams, isConsole, loadTeams, orgId]);

  async function openManageTeam(team: OrganizationTeamRecord) {
    setEditingTeam(team);
    setEditName(team.name);
    if (!isConsole) return;
    try {
      const list = await requestOrgJson<OrganizationTeamMemberRecord[]>(
        client,
        transport,
        "GET",
        "/organization/list-team-members",
        { query: { teamId: team.id } },
      );
      setTeamMembers(Array.isArray(list) ? list : []);
    } catch {
      setTeamMembers([]);
    }
  }

  async function handleCreateTeam(e: FormEvent) {
    e.preventDefault();
    if (!orgId.trim() || !newName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.createTeam({
        name: newName.trim(),
        organizationId: orgId.trim(),
      });
      setCreateOpen(false);
      setNewName("");
      setNotice(t.teams.createTeam);
      await loadTeams();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRenameTeam(e: FormEvent) {
    e.preventDefault();
    if (!editingTeam || !editName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.updateTeam({
        teamId: editingTeam.id,
        data: { name: editName.trim(), organizationId: orgId.trim() },
      });
      setNotice(t.common.save);
      await loadTeams();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTeam(teamId: string) {
    if (!orgId.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.removeTeam({ teamId, organizationId: orgId.trim() });
      if (editingTeam?.id === teamId) setEditingTeam(null);
      await loadTeams();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!editingTeam || !selectedUserId.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.addTeamMember({
        teamId: editingTeam.id,
        userId: selectedUserId.trim(),
        organizationId: orgId.trim(),
      });
      setSelectedUserId("");
      await openManageTeam(editingTeam);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(userId: string) {
    if (!editingTeam || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.removeTeamMember({
        teamId: editingTeam.id,
        userId,
        organizationId: orgId.trim(),
      });
      await openManageTeam(editingTeam);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      data-band-auth-teams-management=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.teams.title}
          description={t.teams.description}
          actions={
            isConsole ? (
              <div className="ba:flex ba:gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void loadTeams()}>
                  <RefreshCw className="ba:size-3.5" />
                  {t.common.refresh}
                </Button>
                {!readOnly && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!orgId.trim()}
                    onClick={() => setCreateOpen(true)}
                  >
                    <Plus className="ba:size-3.5" />
                    {t.teams.createTeam}
                  </Button>
                )}
              </div>
            ) : undefined
          }
        />
      </CardHeader>

      <CardContent className={slot("content", "ba:space-y-4")}>
        {!isConsole ? (
          <p className="ba:text-xs ba:text-muted-foreground">{t.common.consoleOnlyNotice}</p>
        ) : (
          <>
            <div className="ba:space-y-1">
              <Label>{t.roles.orgIdLabel}</Label>
              <Input
                value={orgId}
                onChange={(e) => setOrgId(e.target.value)}
                placeholder="org_..."
                className={slot("input")}
              />
            </div>

            <AdminNoticeBanner error={error} notice={notice} />

            {loading ? (
              <StatePanel mode="loading" />
            ) : teams.length === 0 ? (
              <StatePanel mode="empty" title={t.teams.noTeams} />
            ) : (
              <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
                {teams.map((team) => (
                  <div
                    key={team.id}
                    className="ba:flex ba:items-center ba:justify-between ba:gap-3 ba:p-3.5"
                  >
                    <div>
                      <div className="ba:flex ba:items-center ba:gap-2 ba:text-sm ba:font-medium">
                        <Users className="ba:size-4 ba:text-muted-foreground" />
                        <span>{team.name}</span>
                      </div>
                      <div className="ba:text-xs ba:text-muted-foreground">
                        {formatIsoDateTime(team.createdAt)}
                      </div>
                    </div>
                    <div className="ba:flex ba:gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void openManageTeam(team)}
                      >
                        <Pencil className="ba:size-3.5" />
                        {t.teams.manageMembers}
                      </Button>
                      {!readOnly && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleDeleteTeam(team.id)}
                        >
                          <Trash2 className="ba:size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>

      <Modal open={createOpen} title={t.teams.createTeam} onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateTeam} className="ba:space-y-3">
          <div className="ba:space-y-1">
            <Label>{t.teams.teamName}</Label>
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} required />
          </div>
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
        open={Boolean(editingTeam)}
        title={editingTeam?.name ?? ""}
        onClose={() => setEditingTeam(null)}
      >
        {editingTeam && (
          <div className="ba:space-y-4">
            {!readOnly && (
              <>
                <form onSubmit={handleRenameTeam} className="ba:flex ba:gap-2">
                  <Input value={editName} onChange={(e) => setEditName(e.target.value)} required />
                  <Button type="submit" size="sm" disabled={busy}>
                    {t.common.save}
                  </Button>
                </form>
                <form onSubmit={handleAddMember} className="ba:flex ba:gap-2">
                  {members.length > 0 ? (
                    <select
                      value={selectedUserId}
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      className="ba:h-9 ba:flex-1 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2 ba:text-xs"
                    >
                      <option value="">--</option>
                      {members.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.user?.name || m.user?.email || m.userId}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Input
                      value={selectedUserId}
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      placeholder="userId"
                    />
                  )}
                  <Button type="submit" size="sm" disabled={busy || !selectedUserId.trim()}>
                    <UserPlus className="ba:size-3.5" />
                    {t.teams.addMember}
                  </Button>
                </form>
              </>
            )}
            <div className="ba:max-h-48 ba:divide-y ba:divide-border ba:overflow-y-auto ba:rounded-md ba:border ba:border-border">
              {teamMembers.length === 0 ? (
                <p className="ba:p-3 ba:text-xs ba:text-muted-foreground">{t.teams.noMembers}</p>
              ) : (
                teamMembers.map((tm) => {
                  const found = members.find((m) => m.userId === tm.userId);
                  return (
                    <div key={tm.id} className="ba:flex ba:items-center ba:justify-between ba:p-2.5 ba:text-xs">
                      <span>{found?.user?.name || found?.user?.email || tm.userId}</span>
                      {!readOnly && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleRemoveMember(tm.userId)}
                        >
                          {t.teams.removeMember}
                        </Button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}
