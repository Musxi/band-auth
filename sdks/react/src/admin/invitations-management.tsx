// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { OrganizationInvitationRecord, OrganizationTeamRecord } from "@band-auth/js";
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
  SegmentedTabs,
  StatePanel,
  StatusText,
  formatIsoDateTime,
} from "@idp/ui";
import { MailPlus, RefreshCw, RotateCw, XCircle } from "lucide-react";
import { AdminNoticeBanner, useAdminEnv } from "./admin-shared.js";
import type { AdminComponentBaseProps } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface InvitationsManagementProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  organizationId?: string;
  initialInvitations?: OrganizationInvitationRecord[];
}

/**
 * 组织邀请管理组件：支持按状态筛选、发送新邀请（可选角色与团队）、重发邀请与取消邀请。
 */
export function InvitationsManagement({
  organizationId: orgIdProp,
  initialInvitations,
  ...baseProps
}: InvitationsManagementProps) {
  const { client, isConsole, readOnly, t, slot, formatErr } = useAdminEnv(baseProps);

  const [orgId, setOrgId] = useState(orgIdProp ?? "");
  const [invitations, setInvitations] = useState<OrganizationInvitationRecord[]>(
    initialInvitations ?? [],
  );
  const [teams, setTeams] = useState<OrganizationTeamRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(false);

  const [sendOpen, setSendOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [teamId, setTeamId] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (orgIdProp) setOrgId(orgIdProp);
  }, [orgIdProp]);

  const loadInvitations = useCallback(async () => {
    if (!isConsole || !orgId.trim()) return;
    setLoading(true);
    setError("");
    try {
      const [full, teamList] = await Promise.all([
        client.organization.getFull({ organizationId: orgId.trim() }),
        client.organization.listTeams({ organizationId: orgId.trim() }).catch(() => []),
      ]);
      setInvitations(full?.invitations ?? []);
      setTeams(Array.isArray(teamList) ? teamList : []);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setLoading(false);
    }
  }, [client, formatErr, isConsole, orgId]);

  useEffect(() => {
    if (initialInvitations === undefined && isConsole && orgId.trim() && typeof window !== "undefined") {
      void loadInvitations();
    }
  }, [initialInvitations, isConsole, loadInvitations, orgId]);

  const filtered = useMemo(
    () => invitations.filter((inv) => (statusFilter === "all" ? true : inv.status === statusFilter)),
    [invitations, statusFilter],
  );

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!orgId.trim() || !email.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.inviteMember({
        email: email.trim(),
        role,
        organizationId: orgId.trim(),
        ...(teamId ? { teamId } : {}),
      });
      setSendOpen(false);
      setEmail("");
      setTeamId("");
      setNotice(t.invitations.sendInvitation);
      await loadInvitations();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleResend(inv: OrganizationInvitationRecord) {
    if (!orgId.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.inviteMember({
        email: inv.email,
        role: inv.role,
        organizationId: orgId.trim(),
        resend: true,
        ...(inv.teamId ? { teamId: inv.teamId } : {}),
      });
      setNotice(t.invitations.resend);
      await loadInvitations();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel(invitationId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.organization.cancelInvitation({ invitationId });
      setNotice(t.invitations.cancelInvitation);
      await loadInvitations();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  const toneFor = (s: string) =>
    s === "accepted" ? "nominal" : s === "pending" ? "warning" : s === "rejected" || s === "canceled" ? "danger" : "neutral";

  return (
    <Card
      data-band-auth-invitations-management=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.invitations.title}
          description={t.invitations.description}
          actions={
            isConsole ? (
              <div className="ba:flex ba:gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void loadInvitations()}>
                  <RefreshCw className="ba:size-3.5" />
                  {t.common.refresh}
                </Button>
                {!readOnly && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!orgId.trim()}
                    onClick={() => setSendOpen(true)}
                  >
                    <MailPlus className="ba:size-3.5" />
                    {t.invitations.sendInvitation}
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

            <SegmentedTabs
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: "all", label: t.common.all, count: invitations.length },
                { value: "pending", label: t.invitations.pending },
                { value: "accepted", label: t.invitations.accepted },
                { value: "canceled", label: t.invitations.canceled },
              ]}
            />

            <AdminNoticeBanner error={error} notice={notice} />

            {loading ? (
              <StatePanel mode="loading" />
            ) : filtered.length === 0 ? (
              <StatePanel mode="empty" title={t.invitations.noInvitations} />
            ) : (
              <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
                {filtered.map((inv) => (
                  <div
                    key={inv.id}
                    className="ba:flex ba:flex-col ba:gap-2 ba:p-3.5 sm:ba:flex-row sm:ba:items-center sm:ba:justify-between"
                  >
                    <div className="ba:space-y-1">
                      <div className="ba:flex ba:items-center ba:gap-2">
                        <span className="ba:text-sm ba:font-medium">{inv.email}</span>
                        <Badge variant="outline">{inv.role}</Badge>
                        <StatusText tone={toneFor(inv.status)} label={inv.status} />
                      </div>
                      <MetadataRow
                        items={[
                          { label: "ID", value: inv.id, mono: true },
                          { label: t.common.createdAt, value: formatIsoDateTime(inv.createdAt) },
                        ]}
                      />
                    </div>
                    {!readOnly && inv.status === "pending" && (
                      <div className="ba:flex ba:gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleResend(inv)}
                        >
                          <RotateCw className="ba:size-3.5" />
                          {t.invitations.resend}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleCancel(inv.id)}
                        >
                          <XCircle className="ba:size-3.5" />
                          {t.invitations.cancelInvitation}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>

      <Modal open={sendOpen} title={t.invitations.sendInvitation} onClose={() => setSendOpen(false)}>
        <form onSubmit={handleSend} className="ba:space-y-3">
          <div className="ba:space-y-1">
            <Label>{t.invitations.email}</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="ba:space-y-1">
            <Label>{t.invitations.role}</Label>
            <Input value={role} onChange={(e) => setRole(e.target.value)} required />
          </div>
          {teams.length > 0 && (
            <div className="ba:space-y-1">
              <Label>{t.invitations.teamOptional}</Label>
              <select
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2 ba:text-xs"
              >
                <option value="">--</option>
                {teams.map((tm) => (
                  <option key={tm.id} value={tm.id}>
                    {tm.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setSendOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {t.common.invite}
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
