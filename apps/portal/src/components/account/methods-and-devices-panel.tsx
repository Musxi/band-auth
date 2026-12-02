import { useState } from "react";
import { Button, Card, CardContent, CardHeader, MetadataRow, StatusText } from "@idp/ui";
import { Globe, Laptop } from "lucide-react";
import { accountApi, type AccountProfileResponse } from "@/lib/auth-api";
import { formatDateTime, type AccountBanner } from "./types.ts";

export interface MethodsPanelProps {
  profile: AccountProfileResponse;
  onBanner: (banner: AccountBanner | null) => void;
  onReload: () => Promise<void>;
}

export function MethodsPanel({ profile, onBanner, onReload }: MethodsPanelProps) {
  const [busyKey, setBusyKey] = useState("");

  async function handleUnlinkMethod(accountId: string) {
    onBanner(null);
    setBusyKey(`unlink:${accountId}`);
    try {
      await accountApi.unlinkMethod(accountId);
      onBanner({ type: "success", text: "已解绑该登录方式" });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "解绑失败" });
    } finally {
      setBusyKey("");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="text-sm font-medium">已绑定的登录方式</div>
        <p className="text-xs text-muted-foreground">
          防锁死保护：账号至少需保留一种可用登录方式，系统会拒绝解绑最后一种登录方式。
        </p>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {profile.methods.length === 0 ? (
          <p className="text-xs text-muted-foreground">暂无已绑定的登录方式记录。</p>
        ) : (
          profile.methods.map((method) => (
            <div
              key={method.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  <span>{method.label}</span>
                  {!method.canUnlink && (
                    <StatusText tone="neutral" label="唯一登录方式（防锁死保护）" />
                  )}
                </div>
                <MetadataRow
                  items={[
                    { label: "标识", value: method.accountId, mono: true },
                    { label: "绑定于", value: formatDateTime(method.createdAt), mono: true },
                  ]}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busyKey === `unlink:${method.id}`}
                onClick={() => void handleUnlinkMethod(method.id)}
              >
                {busyKey === `unlink:${method.id}` ? "解绑中…" : "解绑"}
              </Button>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

export function DevicesAndGrantsPanel({ profile, onBanner, onReload }: MethodsPanelProps) {
  const [busyKey, setBusyKey] = useState("");

  async function handleRevokeSession(sessionId: string) {
    onBanner(null);
    setBusyKey(`session:${sessionId}`);
    try {
      await accountApi.revokeSession(sessionId);
      onBanner({ type: "success", text: "已强制下线该设备会话并广播撤销事件" });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "踢下线失败" });
    } finally {
      setBusyKey("");
    }
  }

  async function handleRevokeGrant(siteId: string, siteName: string) {
    onBanner(null);
    setBusyKey(`grant:${siteId}`);
    try {
      await accountApi.revokeGrant(siteId);
      onBanner({ type: "success", text: `已撤销站点「${siteName}」的访问授权` });
      await onReload();
    } catch (err) {
      onBanner({ type: "error", text: err instanceof Error ? err.message : "撤销授权失败" });
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <Laptop className="size-4" aria-hidden="true" />
            <span className="tabular-nums">活跃设备会话（{profile.sessions.length}）</span>
          </div>
          <p className="text-xs text-muted-foreground">
            会话状态以服务端 D1 为准，踢下线后立即失效并向关联站点发送单会话撤销通知。
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          {profile.sessions.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 font-medium">
                  <span className="font-mono text-[11px] tabular-nums">{s.id.slice(0, 14)}…</span>
                  {s.isCurrent && <StatusText tone="nominal" label="当前设备" />}
                </div>
                <MetadataRow
                  items={[
                    { label: "IP", value: s.ipAddress || "未知", mono: true },
                    { label: "登录于", value: formatDateTime(s.createdAt), mono: true },
                  ]}
                />
              </div>
              {!s.isCurrent && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyKey === `session:${s.id}`}
                  onClick={() => void handleRevokeSession(s.id)}
                >
                  {busyKey === `session:${s.id}` ? "下线中…" : "踢下线"}
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <Globe className="size-4" aria-hidden="true" />
            <span className="tabular-nums">已授权站点（{profile.authorizedSites.length}）</span>
          </div>
          <p className="text-xs text-muted-foreground">
            撤销授权后，该站点的访问令牌将立即失效并收到安全登出通知。
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          {profile.authorizedSites.length === 0 ? (
            <p className="text-xs text-muted-foreground">当前没有已授权的第三方站点。</p>
          ) : (
            profile.authorizedSites.map((site) => (
              <div
                key={site.siteId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="font-medium text-foreground">{site.displayName}</div>
                  <MetadataRow
                    items={[
                      ...(site.tenantName ? [{ label: "租户", value: site.tenantName }] : []),
                      { label: "站点", value: site.domain || site.clientId, mono: true },
                      { label: "授权于", value: formatDateTime(site.grantedAt), mono: true },
                    ]}
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyKey === `grant:${site.siteId}`}
                  onClick={() => void handleRevokeGrant(site.siteId, site.displayName)}
                >
                  {busyKey === `grant:${site.siteId}` ? "撤销中…" : "撤销授权"}
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
