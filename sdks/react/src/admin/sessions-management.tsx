// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useState, type FormEvent } from "react";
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
  formatIsoDateTime,
} from "@idp/ui";
import { LogOut, RefreshCw, Search } from "lucide-react";
import {
  AdminConfirmModal,
  AdminNoticeBanner,
  useAdminEnv,
  useDebouncedValue,
  useStepUpRunner,
} from "./admin-shared.js";
import type { AdminComponentBaseProps, AdminSessionRecord } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface SessionsManagementProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  tenantId?: string;
  poolId?: string;
  userId?: string;
  initialSessions?: AdminSessionRecord[];
}

/**
 * 活跃会话治理组件：
 * - console 模式：筛选活跃会话、单条强制吊销（/platform/sessions/:id/revoke）及按用户踢出全会话；
 * - widget 模式：支持按用户 sub 吊销其全部会话（/platform/widgets/api/users/sessions/revoke）。
 */
export function SessionsManagement({
  tenantId,
  poolId,
  userId: userIdProp,
  initialSessions,
  ...baseProps
}: SessionsManagementProps) {
  const { adminClient, isConsole, readOnly, locale, t, slot, formatErr } = useAdminEnv(baseProps);
  const { runWithStepUp, stepUpElement } = useStepUpRunner(locale);

  const [sessions, setSessions] = useState<AdminSessionRecord[]>(initialSessions ?? []);
  const [loading, setLoading] = useState(initialSessions === undefined && isConsole);
  const [query, setQuery] = useState("");
  const [userFilter, setUserFilter] = useState(userIdProp ?? "");
  const debouncedQuery = useDebouncedValue(query, 250);
  const debouncedUserFilter = useDebouncedValue(userFilter, 250);
  const [batchTarget, setBatchTarget] = useState(userIdProp ?? "");
  const [revokeTarget, setRevokeTarget] = useState<AdminSessionRecord | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSessions = useCallback(async () => {
    if (!isConsole) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await adminClient.listSessions({
        ...(debouncedQuery.trim() ? { q: debouncedQuery.trim() } : {}),
        ...(debouncedUserFilter.trim() ? { userId: debouncedUserFilter.trim() } : {}),
        ...(poolId ? { poolId } : {}),
        ...(tenantId ? { tenantId } : {}),
      });
      setSessions(res.sessions ?? []);
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setLoading(false);
    }
  }, [adminClient, baseProps.onError, debouncedQuery, debouncedUserFilter, formatErr, isConsole, poolId, tenantId]);

  useEffect(() => {
    if (initialSessions === undefined && isConsole && typeof window !== "undefined") {
      void loadSessions();
    }
  }, [initialSessions, isConsole, loadSessions]);

  async function handleConfirmRevoke() {
    if (!revokeTarget || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await adminClient.forceRevokeSession(revokeTarget.id, "admin_sessions_revoke");
      setRevokeTarget(null);
      setNotice(t.sessions.revokedNotice);
      await loadSessions();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeAllForUser(e: FormEvent) {
    e.preventDefault();
    if (!batchTarget.trim() || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await runWithStepUp(async (totpCode) => {
        await adminClient.revokeUserSessions({
          userIdOrSub: batchTarget.trim(),
          reason: "admin_batch_revoke_sessions",
          totpCode,
        });
        setNotice(t.users.sessionsRevoked);
        await loadSessions();
      }, t.sessions.revokeAllByUser);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      data-band-auth-sessions-management=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.sessions.title}
          description={t.sessions.description}
          actions={
            isConsole ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void loadSessions()}>
                <RefreshCw className="ba:size-3.5" />
                {t.common.refresh}
              </Button>
            ) : undefined
          }
        />
      </CardHeader>

      <CardContent className={slot("content", "ba:space-y-4")}>
        <AdminNoticeBanner error={error} notice={notice} />

        {!readOnly && (
          <form onSubmit={handleRevokeAllForUser} className="ba:flex ba:flex-col ba:gap-2 sm:ba:flex-row">
            <Input
              value={batchTarget}
              onChange={(e) => setBatchTarget(e.target.value)}
              placeholder={t.sessions.targetSubOrUserId}
              className="ba:flex-1"
            />
            <Button type="submit" size="sm" variant="outline" disabled={busy || !batchTarget.trim()}>
              <LogOut className="ba:size-3.5" />
              {t.sessions.revokeAllByUser}
            </Button>
          </form>
        )}

        {!isConsole ? (
          <p className="ba:text-xs ba:text-muted-foreground">{t.common.consoleOnlyNotice}</p>
        ) : (
          <>
            <div className="ba:grid ba:grid-cols-1 ba:gap-2 sm:ba:grid-cols-3">
              <div className="ba:relative sm:ba:col-span-2">
                <Search className="ba:pointer-events-none ba:absolute ba:left-2.5 ba:top-2.5 ba:size-4 ba:text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.sessions.searchPlaceholder}
                  className={slot("input", "ba:pl-8")}
                />
              </div>
              <Input
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                placeholder={t.sessions.userIdFilter}
              />
            </div>

            {loading ? (
              <StatePanel mode="loading" />
            ) : sessions.length === 0 ? (
              <StatePanel mode="empty" title={t.sessions.noSessions} />
            ) : (
              <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="ba:flex ba:flex-col ba:gap-2 ba:p-3.5 sm:ba:flex-row sm:ba:items-center sm:ba:justify-between"
                  >
                    <div className="ba:space-y-1">
                      <div className="ba:flex ba:items-center ba:gap-2">
                        <span className="ba:text-sm ba:font-medium">
                          {s.userName || s.userEmail || s.userId}
                        </span>
                        {s.isCurrent && <Badge variant="secondary">{t.sessions.currentBadge}</Badge>}
                      </div>
                      <MetadataRow
                        items={[
                          { label: "Session", value: s.id, mono: true },
                          ...(s.ipAddress ? [{ label: "IP", value: s.ipAddress, mono: true }] : []),
                          { label: t.common.createdAt, value: formatIsoDateTime(s.createdAt) },
                        ]}
                      />
                    </div>
                    {!readOnly && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || s.isCurrent}
                        onClick={() => setRevokeTarget(s)}
                      >
                        <LogOut className="ba:size-3.5" />
                        {t.sessions.revokeSession}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>

      <AdminConfirmModal
        open={Boolean(revokeTarget)}
        title={t.sessions.revokeSession}
        description={revokeTarget ? `${revokeTarget.userEmail || revokeTarget.userId} (${revokeTarget.id})` : ""}
        confirmLabel={t.sessions.revokeSession}
        cancelLabel={t.common.cancel}
        loading={busy}
        onConfirm={handleConfirmRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
      {stepUpElement}
    </Card>
  );
}
