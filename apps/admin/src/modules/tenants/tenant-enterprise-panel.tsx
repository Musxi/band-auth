import { useEffect, useRef, useState } from "react";
import { Check, Copy, KeyRound, Link2, Plus, RefreshCw, ShieldOff, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  StatusText,
} from "@idp/ui";
import { Switch } from "@/components/ui/switch";
import {
  adminApi,
  type TenantListItem,
  type TenantScimConnectionItem,
  type TenantSsoBindingItem,
} from "@/lib/admin-auth";

export interface TenantEnterprisePanelProps {
  tenant: TenantListItem;
  capabilities: Record<string, boolean>;
  canManageTenant: boolean;
}

const ALL_SCIM_SCOPES = [
  { id: "scim.users.read", label: "读取用户" },
  { id: "scim.users.write", label: "写入用户" },
  { id: "scim.groups.read", label: "读取分组" },
  { id: "scim.groups.write", label: "写入分组" },
] as const;

/**
 * 租户级企业扩展能力面板：企业级 SSO 联邦绑定 + SCIM 2.0 目录同步连接管理。
 * 自动感知平台 capabilities.sso / capabilities.scim，未开启时展示清晰只读说明且不报错。
 */
export function TenantEnterprisePanel({
  tenant,
  capabilities,
  canManageTenant,
}: TenantEnterprisePanelProps) {
  const ssoEnabled = Boolean(capabilities.sso);
  const scimEnabled = Boolean(capabilities.scim);
  const canWrite = canManageTenant && tenant.status !== "deleted";

  const [ssoItems, setSsoItems] = useState<TenantSsoBindingItem[]>([]);
  const [scimItems, setScimItems] = useState<TenantScimConnectionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // SSO 绑定表单
  const [providerId, setProviderId] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [bindingEnabled, setBindingEnabled] = useState(true);
  const [savingSso, setSavingSso] = useState(false);

  // SCIM 连接表单与一次性明文令牌
  const [newConnId, setNewConnId] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>(
    ALL_SCIM_SCOPES.map((s) => s.id),
  );
  const [creatingScim, setCreatingScim] = useState(false);
  const [issuedToken, setIssuedToken] = useState<{
    connectionId: string;
    bearerToken: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [revokingConnId, setRevokingConnId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const reqSeqRef = useRef(0);

  async function loadEnterpriseData(targetTenantId: string) {
    if (!ssoEnabled && !scimEnabled) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const [ssoRes, scimRes] = await Promise.all([
        ssoEnabled ? adminApi.listTenantSso(targetTenantId) : Promise.resolve(null),
        scimEnabled ? adminApi.listTenantScimConnections(targetTenantId) : Promise.resolve(null),
      ]);
      if (seq !== reqSeqRef.current) return;
      if (ssoRes) setSsoItems(ssoRes.items);
      if (scimRes) setScimItems(scimRes.items);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载企业 SSO / SCIM 配置失败");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    setIssuedToken(null);
    setCopiedToken(false);
    setConfirmRevokeId(null);
    setError("");
    setNotice("");
    setProviderId("");
    setOrganizationId("");
    setBindingEnabled(true);
    setNewConnId("");
    void loadEnterpriseData(tenant.id);
  }, [tenant.id, ssoEnabled, scimEnabled]);

  async function handleBindSso() {
    const trimmedProvider = providerId.trim();
    if (!trimmedProvider) {
      setError("请填写企业 SSO Provider ID");
      return;
    }
    setSavingSso(true);
    setError("");
    setNotice("");
    try {
      await adminApi.bindTenantSso(tenant.id, {
        providerId: trimmedProvider,
        organizationId: organizationId.trim() || null,
        enabled: bindingEnabled,
      });
      setNotice(`已更新租户「${tenant.name}」的企业 SSO 绑定（${trimmedProvider}）。`);
      setProviderId("");
      setOrganizationId("");
      setBindingEnabled(true);
      await loadEnterpriseData(tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存企业 SSO 绑定失败");
    } finally {
      setSavingSso(false);
    }
  }

  async function handleCreateScim() {
    if (selectedScopes.length === 0) {
      setError("请至少勾选一项 SCIM 同步权限范围（scopes）");
      return;
    }
    setCreatingScim(true);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.createTenantScimConnection(tenant.id, {
        ...(newConnId.trim() ? { connectionId: newConnId.trim() } : {}),
        scopes: selectedScopes,
      });
      setIssuedToken({
        connectionId: res.connection.connectionId,
        bearerToken: res.bearerToken,
      });
      setCopiedToken(false);
      setNewConnId("");
      setNotice(
        `已为租户「${tenant.name}」创建 SCIM 2.0 同步连接（${res.connection.connectionId}），请立即复制保存一次性明文令牌。`,
      );
      await loadEnterpriseData(tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建 SCIM 连接失败");
    } finally {
      setCreatingScim(false);
    }
  }

  async function handleRevokeScim(connectionId: string) {
    setRevokingConnId(connectionId);
    setError("");
    setNotice("");
    try {
      await adminApi.revokeTenantScimConnection(tenant.id, connectionId);
      setConfirmRevokeId(null);
      setNotice(`已吊销 SCIM 连接「${connectionId}」的所有有效令牌。`);
      await loadEnterpriseData(tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "吊销 SCIM 连接失败");
    } finally {
      setRevokingConnId(null);
    }
  }

  async function handleCopyToken() {
    if (!issuedToken) return;
    await navigator.clipboard.writeText(issuedToken.bearerToken).catch(() => {});
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 2000);
  }

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-md border border-emerald-500/40 bg-emerald-500/5 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-400"
        >
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 企业级 SSO 联邦绑定卡片 */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-1.5 text-sm font-medium">
                  <Link2 className="size-4 text-muted-foreground" aria-hidden="true" />
                  企业级 SSO 联邦绑定 · {tenant.name}
                </CardTitle>
                <CardDescription>
                  将外部 SAML / OIDC 企业身份源（Provider ID）授权绑定至当前租户边界
                </CardDescription>
              </div>
              {ssoEnabled && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={loading}
                  onClick={() => void loadEnterpriseData(tenant.id)}
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {!ssoEnabled ? (
              <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-3 text-muted-foreground">
                <ShieldOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div>
                  当前平台未开启企业 SSO 联邦能力（<code className="font-mono">capabilities.sso = false</code>
                  ）。如需启用，请在部署配置 <code className="font-mono">PLATFORM_CAPABILITIES</code> 中开启{" "}
                  <code className="font-mono">sso</code> 后刷新页面。
                </div>
              </div>
            ) : (
              <>
                <div className="divide-y divide-border rounded-md border border-border">
                  {ssoItems.length === 0 ? (
                    <div className="p-3 text-muted-foreground">
                      {loading ? "正在加载 SSO 绑定…" : "该租户尚未绑定企业 SSO Provider"}
                    </div>
                  ) : (
                    ssoItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-medium text-foreground">{item.providerId}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Organization ID：{item.organizationId || "未指定"}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusText
                            tone={item.enabled ? "nominal" : "neutral"}
                            label={item.enabled ? "已启用" : "已停用"}
                          />
                          {canWrite && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => {
                                setProviderId(item.providerId);
                                setOrganizationId(item.organizationId ?? "");
                                setBindingEnabled(item.enabled);
                              }}
                            >
                              编辑
                            </Button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {canWrite && (
                  <div className="space-y-2.5 rounded-md border border-border bg-muted/20 p-3">
                    <div className="font-medium text-foreground">绑定 / 更新 SSO Provider</div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="sso-provider-id" className="text-xs">
                          Provider ID（必填）
                        </Label>
                        <Input
                          id="sso-provider-id"
                          value={providerId}
                          onChange={(e) => setProviderId(e.target.value)}
                          placeholder="例如：okta-acme-saml"
                          className="h-8 font-mono text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="sso-org-id" className="text-xs">
                          Organization ID（可选）
                        </Label>
                        <Input
                          id="sso-org-id"
                          value={organizationId}
                          onChange={(e) => setOrganizationId(e.target.value)}
                          placeholder="例如：org_01"
                          className="h-8 font-mono text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={bindingEnabled}
                          aria-label="启用该 SSO 绑定"
                          onCheckedChange={setBindingEnabled}
                        />
                        <span className="text-xs">启用绑定</span>
                      </div>
                      <Button size="sm" disabled={savingSso} onClick={() => void handleBindSso()}>
                        <Plus className="mr-1 size-3.5" aria-hidden="true" />
                        {savingSso ? "保存中…" : "绑定 / 更新"}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* SCIM 2.0 目录同步连接卡片 */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-1.5 text-sm font-medium">
                  <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
                  SCIM 2.0 目录同步连接 · {tenant.name}
                </CardTitle>
                <CardDescription>
                  签发租户专属 SCIM Bearer 令牌（明文仅展示一次，库内仅存哈希）并支持随时吊销
                </CardDescription>
              </div>
              {scimEnabled && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={loading}
                  onClick={() => void loadEnterpriseData(tenant.id)}
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {!scimEnabled ? (
              <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-3 text-muted-foreground">
                <ShieldOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div>
                  当前平台未开启 SCIM 2.0 目录同步能力（
                  <code className="font-mono">capabilities.scim = false</code>）。如需启用，请在部署配置{" "}
                  <code className="font-mono">PLATFORM_CAPABILITIES</code> 中开启{" "}
                  <code className="font-mono">scim</code> 后刷新页面。
                </div>
              </div>
            ) : (
              <>
                {issuedToken && (
                  <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                    <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                      <KeyRound className="size-4" aria-hidden="true" />
                      SCIM Bearer Token（仅此一次显示，请立即保存）
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      连接 ID：<span className="font-mono">{issuedToken.connectionId}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <code
                        data-testid="scim-bearer-token"
                        className="select-all break-all rounded bg-background px-2 py-1 font-mono text-xs"
                      >
                        {issuedToken.bearerToken}
                      </code>
                      <Button size="sm" variant="outline" onClick={() => void handleCopyToken()}>
                        {copiedToken ? (
                          <Check className="mr-1 size-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="mr-1 size-3.5" aria-hidden="true" />
                        )}
                        {copiedToken ? "已复制" : "复制令牌"}
                      </Button>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-border rounded-md border border-border">
                  {scimItems.length === 0 ? (
                    <div className="p-3 text-muted-foreground">
                      {loading ? "正在加载 SCIM 连接…" : "该租户尚未创建 SCIM 2.0 同步连接"}
                    </div>
                  ) : (
                    scimItems.map((conn) => {
                      const isRevoked = !conn.enabled || Boolean(conn.revokedAt);
                      return (
                        <div key={conn.id} className="space-y-1.5 p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono font-medium text-foreground">
                                {conn.connectionId}
                              </div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                前缀：{conn.tokenPrefix}…
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <StatusText
                                tone={isRevoked ? "danger" : "nominal"}
                                label={isRevoked ? "已吊销" : "有效"}
                              />
                              {canWrite && !isRevoked && (
                                confirmRevokeId === conn.connectionId ? (
                                  <div className="flex items-center gap-1">
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      className="h-7 px-2 text-xs"
                                      disabled={revokingConnId === conn.connectionId}
                                      onClick={() => void handleRevokeScim(conn.connectionId)}
                                    >
                                      {revokingConnId === conn.connectionId ? "吊销中…" : "确认吊销"}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-xs"
                                      onClick={() => setConfirmRevokeId(null)}
                                    >
                                      取消
                                    </Button>
                                  </div>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                                    onClick={() => setConfirmRevokeId(conn.connectionId)}
                                  >
                                    <Trash2 className="mr-1 size-3.5" aria-hidden="true" />
                                    吊销
                                  </Button>
                                )
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {conn.scopes.map((sc) => (
                              <Badge key={sc} variant="secondary" className="font-mono text-[10px]">
                                {sc}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {canWrite && (
                  <div className="space-y-2.5 rounded-md border border-border bg-muted/20 p-3">
                    <div className="font-medium text-foreground">签发新 SCIM 同步连接</div>
                    <div className="space-y-1">
                      <Label htmlFor="scim-conn-id" className="text-xs">
                        自定义连接 ID（可选，留空自动生成）
                      </Label>
                      <Input
                        id="scim-conn-id"
                        value={newConnId}
                        onChange={(e) => setNewConnId(e.target.value)}
                        placeholder="例如：entra-scim-prod"
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] text-muted-foreground">同步权限范围（scopes）</div>
                      <div className="flex flex-wrap gap-1.5">
                        {ALL_SCIM_SCOPES.map((sc) => {
                          const active = selectedScopes.includes(sc.id);
                          return (
                            <Button
                              key={sc.id}
                              type="button"
                              size="sm"
                              variant={active ? "default" : "outline"}
                              className="h-7 px-2 text-[11px]"
                              onClick={() =>
                                setSelectedScopes((prev) =>
                                  active
                                    ? prev.filter((item) => item !== sc.id)
                                    : [...prev, sc.id],
                                )
                              }
                            >
                              {sc.label}
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex justify-end pt-1">
                      <Button size="sm" disabled={creatingScim} onClick={() => void handleCreateScim()}>
                        <Plus className="mr-1 size-3.5" aria-hidden="true" />
                        {creatingScim ? "签发中…" : "创建连接并生成 Token"}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
