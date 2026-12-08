/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  OrganizationInvitationRecord,
  OrganizationRecord,
  OrganizationRoleRecord,
  OrganizationTeamRecord,
} from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@idp/ui/atoms";
import { Modal, StatePanel, StatusText } from "@idp/ui/primitives";
import { formatIsoDateTime } from "@idp/ui/utils";
import { MailPlus, XCircle } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { getOrgText, memberRoleLabels, mergeOrganizationRoleLabels } from "./org-shared.js";

export interface InvitationsCardProps {
  organization?: OrganizationRecord | null;
  organizationId?: string;
  invitations?: OrganizationInvitationRecord[];
  teams?: OrganizationTeamRecord[];
  roles?: OrganizationRoleRecord[];
  onChanged?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 组织邀请管理卡片组件：发送成员邀请（可选角色与团队）、按状态过滤并取消待处理邀请。
 */
export function InvitationsCard({
  organization,
  organizationId: orgIdProp,
  invitations: invitationsProp,
  teams: teamsProp,
  roles: rolesProp,
  onChanged,
  onError,
  className,
  classNames,
}: InvitationsCardProps) {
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

  const [fetchedInvitations, setFetchedInvitations] = useState<OrganizationInvitationRecord[]>([]);
  const [fetchedTeams, setFetchedTeams] = useState<OrganizationTeamRecord[]>([]);
  const [dynamicRoles, setDynamicRoles] = useState<OrganizationRoleRecord[]>([]);
  const [loading, setLoading] = useState(invitationsProp === undefined);
  const [canInvite, setCanInvite] = useState(false);
  const [canCancel, setCanCancel] = useState(false);

  const [statusFilter, setStatusFilter] = useState("all");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ tone: "nominal" | "danger"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!targetOrgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const tasks: Promise<unknown>[] = [];
      if (invitationsProp === undefined) {
        tasks.push(
          client.organization.getFull({ organizationId: targetOrgId }).then((full) => {
            setFetchedInvitations(full?.invitations ?? []);
          }),
        );
      }
      if (teamsProp === undefined) {
        tasks.push(
          client.organization
            .listTeams({ organizationId: targetOrgId })
            .then((list) => setFetchedTeams(Array.isArray(list) ? list : []))
            .catch(() => setFetchedTeams([])),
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
          .hasPermission({ organizationId: targetOrgId, permissions: { invitation: ["create"] } })
          .then((res) => setCanInvite(Boolean(res.success)))
          .catch(() => setCanInvite(false)),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { invitation: ["cancel"] } })
          .then((res) => setCanCancel(Boolean(res.success)))
          .catch(() => setCanCancel(false)),
      );
      await Promise.all(tasks);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, [client, invitationsProp, onError, rolesProp, targetOrgId, teamsProp]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const invitations = invitationsProp ?? fetchedInvitations;
  const teams = teamsProp ?? fetchedTeams;
  const mergedRoleMap = useMemo(
    () => mergeOrganizationRoleLabels(t.builtInRoles, rolesProp ?? dynamicRoles),
    [dynamicRoles, rolesProp, t.builtInRoles],
  );

  const filteredInvitations = useMemo(
    () =>
      invitations.filter((inv) => (statusFilter === "all" ? true : inv.status === statusFilter)),
    [invitations, statusFilter],
  );

  async function handleInviteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetOrgId || !email.trim() || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await client.organization.inviteMember({
        email: email.trim(),
        role: inviteRole,
        organizationId: targetOrgId,
        ...(selectedTeamId ? { teamId: selectedTeamId } : {}),
      });
      setInviteOpen(false);
      setEmail("");
      setSelectedTeamId("");
      setStatusMsg({ tone: "nominal", text: t.invitationSent });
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

  async function handleCancelInvitation(invitationId: string) {
    if (cancelingId) return;
    setCancelingId(invitationId);
    setStatusMsg(null);
    try {
      await client.organization.cancelInvitation({ invitationId });
      setStatusMsg({ tone: "nominal", text: t.invitationCanceled });
      await loadData();
      await onChanged?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatusMsg({ tone: "danger", text: errObj.message || localization.common.unknownError });
      onError?.(errObj);
    } finally {
      setCancelingId(null);
    }
  }

  const statusTone = (status: string) => {
    if (status === "accepted") return "nominal" as const;
    if (status === "pending") return "warning" as const;
    if (status === "rejected" || status === "canceled") return "danger" as const;
    return "neutral" as const;
  };

  const statusLabel = (status: string) => {
    if (status === "pending") return t.pending;
    if (status === "accepted") return t.accepted;
    if (status === "rejected") return t.rejected;
    if (status === "canceled") return t.canceled;
    return status;
  };

  return (
    <Card className={slot("card", `ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-xs ${className ?? ""}`)}>
      <CardHeader className={slot("header", "ba:flex ba:flex-col ba:gap-3 ba:border-b ba:border-border ba:px-6 ba:py-5 sm:ba:flex-row sm:ba:items-center sm:ba:justify-between")}>
        <CardTitle className={slot("title", "ba:text-base ba:font-semibold")}>
          {t.invitations} ({invitations.length})
        </CardTitle>
        <div className="ba:flex ba:items-center ba:gap-2">
          <select
            aria-label={t.status}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="ba:h-8 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2.5 ba:text-xs ba:text-foreground"
          >
            <option value="all">{t.all}</option>
            <option value="pending">{t.pending}</option>
            <option value="accepted">{t.accepted}</option>
            <option value="rejected">{t.rejected}</option>
            <option value="canceled">{t.canceled}</option>
          </select>
          {canInvite && (
            <Button
              type="button"
              size="sm"
              onClick={() => setInviteOpen(true)}
              className={slot("primaryButton", "ba:inline-flex ba:h-8 ba:items-center ba:gap-1.5 ba:rounded-md ba:bg-primary ba:px-3 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer")}
            >
              <MailPlus className="ba:size-3.5" aria-hidden="true" />
              <span>{t.inviteMember}</span>
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className={slot("content", "ba:flex ba:flex-col ba:gap-3 ba:px-6 ba:py-5")}>
        {statusMsg && <StatusText tone={statusMsg.tone} label={statusMsg.text} />}

        {loading ? (
          <StatePanel mode="loading" skeletonRows={3} />
        ) : filteredInvitations.length === 0 ? (
          <StatePanel mode="empty" title={t.noInvitations} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {filteredInvitations.map((inv) => {
              const roleLabels = memberRoleLabels(inv.role, mergedRoleMap);
              return (
                <div
                  key={inv.id}
                  className={slot("row", "ba:flex ba:flex-col ba:gap-3 ba:px-4 ba:py-3 sm:ba:flex-row sm:ba:items-center sm:ba:justify-between")}
                >
                  <div className="ba:min-w-0 ba:space-y-1">
                    <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
                      <span className="ba:truncate ba:text-sm ba:font-medium">{inv.email}</span>
                      {roleLabels.map((lbl, idx) => (
                        <Badge
                          key={`${inv.id}-r-${idx}`}
                          variant="secondary"
                          className="ba:rounded-md ba:bg-secondary ba:px-2 ba:py-0.5 ba:text-xs"
                        >
                          {lbl}
                        </Badge>
                      ))}
                    </div>
                    <p className="ba:text-xs ba:text-muted-foreground">
                      {t.expiresAt}: {formatIsoDateTime(inv.expiresAt)}
                    </p>
                  </div>

                  <div className="ba:flex ba:items-center ba:gap-2.5">
                    <StatusText tone={statusTone(inv.status)} label={statusLabel(inv.status)} />
                    {canCancel && inv.status === "pending" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={cancelingId === inv.id}
                        onClick={() => void handleCancelInvitation(inv.id)}
                        className="ba:inline-flex ba:h-7 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-border ba:px-2 ba:text-xs ba:cursor-pointer"
                      >
                        <XCircle className="ba:size-3" aria-hidden="true" />
                        <span>{t.cancelInvitation}</span>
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
        open={inviteOpen}
        title={t.inviteMember}
        description={t.inviteMemberDesc}
        onClose={() => {
          if (!busy) setInviteOpen(false);
        }}
      >
        <form onSubmit={handleInviteSubmit} className="ba:flex ba:flex-col ba:gap-4">
          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-invite-email" className="ba:text-xs ba:font-medium">
              {t.email}
            </Label>
            <Input
              id="band-auth-invite-email"
              type="email"
              required
              disabled={busy}
              placeholder={t.emailPlaceholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
            />
          </div>

          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-invite-role" className="ba:text-xs ba:font-medium">
              {t.role}
            </Label>
            <select
              id="band-auth-invite-role"
              disabled={busy}
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
            >
              {Object.entries(mergedRoleMap).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {teams.length > 0 && (
            <div className="ba:flex ba:flex-col ba:gap-1.5">
              <Label htmlFor="band-auth-invite-team" className="ba:text-xs ba:font-medium">
                {t.teams}
              </Label>
              <select
                id="band-auth-invite-team"
                disabled={busy}
                value={selectedTeamId}
                onChange={(e) => setSelectedTeamId(e.target.value)}
                className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
              >
                <option value="">—</option>
                {teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="ba:flex ba:justify-end ba:gap-2 ba:pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setInviteOpen(false)}
              className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
            >
              {localization.common.cancel}
            </Button>
            <Button
              type="submit"
              disabled={busy || !email.trim()}
              className="ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.loading : t.inviteMember}
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
