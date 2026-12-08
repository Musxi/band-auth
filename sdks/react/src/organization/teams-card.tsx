/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  OrganizationMemberRecord,
  OrganizationRecord,
  OrganizationTeamMemberRecord,
  OrganizationTeamRecord,
} from "@band-auth/js";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@idp/ui/atoms";
import { Modal, StatePanel, StatusText } from "@idp/ui/primitives";
import { Pencil, Plus, Trash2, UserPlus, Users } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { getOrgText, requestOrgJson } from "./org-shared.js";

export interface TeamsCardProps {
  organization?: OrganizationRecord | null;
  organizationId?: string;
  teams?: OrganizationTeamRecord[];
  members?: OrganizationMemberRecord[];
  onChanged?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 组织团队管理卡片组件：对应 Better Auth `teams` 插件，支持团队创建/重命名/删除与团队成员增删。
 */
export function TeamsCard({
  organization,
  organizationId: orgIdProp,
  teams: teamsProp,
  members: membersProp,
  onChanged,
  onError,
  className,
  classNames,
}: TeamsCardProps) {
  const {
    client,
    transport,
    locale,
    localization,
    classNames: providerClassNames,
  } = useBandAuth();
  const { session } = useSession();
  const t = getOrgText(locale, localization);

  const slot = (key: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(key, base, providerClassNames, classNames);

  const targetOrgId = orgIdProp ?? organization?.id ?? session?.activeOrganizationId ?? undefined;

  const [fetchedTeams, setFetchedTeams] = useState<OrganizationTeamRecord[]>([]);
  const [fetchedMembers, setFetchedMembers] = useState<OrganizationMemberRecord[]>([]);
  const [loading, setLoading] = useState(teamsProp === undefined);
  const [canCreate, setCanCreate] = useState(false);
  const [canUpdate, setCanUpdate] = useState(false);
  const [canDelete, setCanDelete] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [editingTeam, setEditingTeam] = useState<OrganizationTeamRecord | null>(null);
  const [editTeamName, setEditTeamName] = useState("");
  const [teamMembers, setTeamMembers] = useState<OrganizationTeamMemberRecord[]>([]);
  const [loadingTeamMembers, setLoadingTeamMembers] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: "nominal" | "danger"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!targetOrgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const tasks: Promise<unknown>[] = [];
      if (teamsProp === undefined) {
        tasks.push(
          client.organization
            .listTeams({ organizationId: targetOrgId })
            .then((list) => setFetchedTeams(Array.isArray(list) ? list : [])),
        );
      }
      if (membersProp === undefined) {
        tasks.push(
          client.organization
            .getFull({ organizationId: targetOrgId })
            .then((full) => setFetchedMembers(full?.members ?? []))
            .catch(() => setFetchedMembers([])),
        );
      }
      tasks.push(
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { team: ["create"] } })
          .then((res) => setCanCreate(Boolean(res.success)))
          .catch(() => setCanCreate(false)),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { team: ["update"] } })
          .then((res) => setCanUpdate(Boolean(res.success)))
          .catch(() => setCanUpdate(false)),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { team: ["delete"] } })
          .then((res) => setCanDelete(Boolean(res.success)))
          .catch(() => setCanDelete(false)),
      );
      await Promise.all(tasks);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, [client, membersProp, onError, targetOrgId, teamsProp]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadTeamMembers = useCallback(
    async (teamId: string) => {
      setLoadingTeamMembers(true);
      try {
        const list = await requestOrgJson<OrganizationTeamMemberRecord[]>(
          client,
          transport,
          "GET",
          "/organization/list-team-members",
          { query: { teamId } },
        );
        setTeamMembers(Array.isArray(list) ? list : []);
      } catch {
        setTeamMembers([]);
      } finally {
        setLoadingTeamMembers(false);
      }
    },
    [client, transport],
  );

  const teams = teamsProp ?? fetchedTeams;
  const members = membersProp ?? fetchedMembers;

  async function handleCreateTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetOrgId || !newTeamName.trim() || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await client.organization.createTeam({
        name: newTeamName.trim(),
        organizationId: targetOrgId,
      });
      setCreateOpen(false);
      setNewTeamName("");
      setStatusMsg({ tone: "nominal", text: t.teamCreated });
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

  async function handleUpdateTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingTeam || !targetOrgId || !editTeamName.trim() || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await client.organization.updateTeam({
        teamId: editingTeam.id,
        data: { name: editTeamName.trim(), organizationId: targetOrgId },
      });
      setStatusMsg({ tone: "nominal", text: t.teamUpdated });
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

  async function handleDeleteTeam(teamId: string) {
    if (!targetOrgId || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await client.organization.removeTeam({ teamId, organizationId: targetOrgId });
      setEditingTeam(null);
      setStatusMsg({ tone: "nominal", text: t.teamDeleted });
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

  async function handleAddTeamMember() {
    if (!editingTeam || !targetOrgId || !selectedUserId || busy) return;
    setBusy(true);
    try {
      await client.organization.addTeamMember({
        teamId: editingTeam.id,
        userId: selectedUserId,
        organizationId: targetOrgId,
      });
      setSelectedUserId("");
      await loadTeamMembers(editingTeam.id);
      await onChanged?.();
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveTeamMember(userId: string) {
    if (!editingTeam || !targetOrgId || busy) return;
    setBusy(true);
    try {
      await client.organization.removeTeamMember({
        teamId: editingTeam.id,
        userId,
        organizationId: targetOrgId,
      });
      await loadTeamMembers(editingTeam.id);
      await onChanged?.();
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setBusy(false);
    }
  }

  const teamMemberIds = new Set(teamMembers.map((m) => m.userId));
  const candidateMembers = members.filter((m) => !teamMemberIds.has(m.userId));

  return (
    <Card className={slot("card", `ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-xs ${className ?? ""}`)}>
      <CardHeader className={slot("header", "ba:flex ba:flex-row ba:items-center ba:justify-between ba:gap-3 ba:border-b ba:border-border ba:px-6 ba:py-5")}>
        <CardTitle className={slot("title", "ba:text-base ba:font-semibold")}>
          {t.teams} ({teams.length})
        </CardTitle>
        {canCreate && (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setNewTeamName("");
              setCreateOpen(true);
            }}
            className={slot("primaryButton", "ba:inline-flex ba:h-8 ba:items-center ba:gap-1.5 ba:rounded-md ba:bg-primary ba:px-3 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer")}
          >
            <Plus className="ba:size-3.5" aria-hidden="true" />
            <span>{t.createTeam}</span>
          </Button>
        )}
      </CardHeader>

      <CardContent className={slot("content", "ba:flex ba:flex-col ba:gap-3 ba:px-6 ba:py-5")}>
        {statusMsg && <StatusText tone={statusMsg.tone} label={statusMsg.text} />}

        {loading ? (
          <StatePanel mode="loading" skeletonRows={3} />
        ) : teams.length === 0 ? (
          <StatePanel mode="empty" title={t.noTeams} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {teams.map((team) => (
              <div
                key={team.id}
                className={slot("row", "ba:flex ba:items-center ba:justify-between ba:gap-3 ba:px-4 ba:py-3")}
              >
                <div className="ba:flex ba:min-w-0 ba:items-center ba:gap-2.5">
                  <Users className="ba:size-4 ba:shrink-0 ba:text-muted-foreground" aria-hidden="true" />
                  <span className="ba:truncate ba:text-sm ba:font-medium">{team.name}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditingTeam(team);
                    setEditTeamName(team.name);
                    setSelectedUserId("");
                    void loadTeamMembers(team.id);
                  }}
                  className="ba:inline-flex ba:h-7 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-border ba:px-2.5 ba:text-xs ba:cursor-pointer"
                >
                  <Pencil className="ba:size-3" aria-hidden="true" />
                  <span>{t.editTeam}</span>
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Modal
        open={createOpen}
        title={t.createTeam}
        onClose={() => {
          if (!busy) setCreateOpen(false);
        }}
      >
        <form onSubmit={handleCreateTeam} className="ba:flex ba:flex-col ba:gap-4">
          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-new-team-name" className="ba:text-xs ba:font-medium">
              {t.teamName}
            </Label>
            <Input
              id="band-auth-new-team-name"
              type="text"
              required
              disabled={busy}
              value={newTeamName}
              onChange={(e) => setNewTeamName(e.target.value)}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
            />
          </div>
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setCreateOpen(false)}
              className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
            >
              {localization.common.cancel}
            </Button>
            <Button
              type="submit"
              disabled={busy || !newTeamName.trim()}
              className="ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.saving : t.createTeam}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editingTeam)}
        title={t.editTeam}
        onClose={() => {
          if (!busy) setEditingTeam(null);
        }}
      >
        {editingTeam && (
          <div className="ba:flex ba:flex-col ba:gap-5">
            <form onSubmit={handleUpdateTeam} className="ba:flex ba:flex-col ba:gap-3">
              <div className="ba:flex ba:flex-col ba:gap-1.5">
                <Label htmlFor="band-auth-edit-team-name" className="ba:text-xs ba:font-medium">
                  {t.teamName}
                </Label>
                <div className="ba:flex ba:gap-2">
                  <Input
                    id="band-auth-edit-team-name"
                    type="text"
                    required
                    disabled={busy || !canUpdate}
                    value={editTeamName}
                    onChange={(e) => setEditTeamName(e.target.value)}
                    className="ba:h-9 ba:flex-1 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
                  />
                  {canUpdate && (
                    <Button
                      type="submit"
                      disabled={busy || !editTeamName.trim()}
                      className="ba:h-9 ba:rounded-md ba:bg-primary ba:px-3.5 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
                    >
                      {localization.common.save}
                    </Button>
                  )}
                </div>
              </div>
            </form>

            <div className="ba:space-y-3 ba:border-t ba:border-border ba:pt-4">
              <p className="ba:text-xs ba:font-semibold ba:text-foreground">{t.teamMembers}</p>

              {candidateMembers.length > 0 && canUpdate && (
                <div className="ba:flex ba:gap-2">
                  <select
                    aria-label={t.addTeamMember}
                    disabled={busy}
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className="ba:h-8 ba:flex-1 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2.5 ba:text-xs"
                  >
                    <option value="">{t.addTeamMember}…</option>
                    {candidateMembers.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.user?.name || m.user?.email || m.userId}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !selectedUserId}
                    onClick={() => void handleAddTeamMember()}
                    className="ba:inline-flex ba:h-8 ba:items-center ba:gap-1 ba:rounded-md ba:bg-primary ba:px-3 ba:text-xs ba:text-primary-foreground ba:cursor-pointer"
                  >
                    <UserPlus className="ba:size-3.5" aria-hidden="true" />
                    <span>{t.addTeamMember}</span>
                  </Button>
                </div>
              )}

              {loadingTeamMembers ? (
                <StatePanel mode="loading" skeletonRows={2} />
              ) : teamMembers.length === 0 ? (
                <p className="ba:text-xs ba:text-muted-foreground">{t.noTeamMembers}</p>
              ) : (
                <div className="ba:max-h-48 ba:space-y-1.5 ba:overflow-y-auto">
                  {teamMembers.map((tm) => {
                    const orgMember = members.find((m) => m.userId === tm.userId);
                    return (
                      <div
                        key={tm.id}
                        className="ba:flex ba:items-center ba:justify-between ba:rounded-md ba:border ba:border-border ba:px-3 ba:py-2 ba:text-xs"
                      >
                        <span className="ba:truncate">
                          {orgMember?.user?.name || orgMember?.user?.email || tm.userId}
                        </span>
                        {canDelete && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={t.removeTeamMember}
                            disabled={busy}
                            onClick={() => void handleRemoveTeamMember(tm.userId)}
                            className="ba:h-6 ba:rounded ba:border ba:border-border ba:px-2 ba:text-[11px] ba:text-destructive ba:cursor-pointer"
                          >
                            <Trash2 className="ba:size-3" aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {canDelete && (
              <div className="ba:flex ba:justify-between ba:border-t ba:border-border ba:pt-3">
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void handleDeleteTeam(editingTeam.id)}
                  className="ba:inline-flex ba:h-8 ba:items-center ba:gap-1.5 ba:rounded-md ba:bg-destructive ba:px-3 ba:text-xs ba:font-medium ba:text-destructive-foreground ba:cursor-pointer"
                >
                  <Trash2 className="ba:size-3.5" aria-hidden="true" />
                  <span>{t.deleteTeam}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setEditingTeam(null)}
                  className="ba:h-8 ba:rounded-md ba:border ba:border-border ba:px-3 ba:text-xs ba:cursor-pointer"
                >
                  {localization.common.close}
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </Card>
  );
}
