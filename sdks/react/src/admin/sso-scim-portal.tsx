// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useState, type FormEvent } from "react";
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
} from "@idp/ui";
import { Link2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AdminNoticeBanner, useAdminEnv } from "./admin-shared.js";
import type {
  AdminComponentBaseProps,
  AdminScimConnectionRecord,
  AdminSsoProviderRecord,
  AdminTenantSsoBinding,
} from "./admin-types.js";
import { ScimConnectionsSection } from "./scim-connections-section.js";
import type { BandAuthAdminClient } from "./widget-client.js";

export interface SsoScimPortalProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  tenantId?: string;
  organizationId?: string;
  /** 本期隐藏未接通的 DNS 域名验证 Tab，保留 "providers" | "scim"（兼容旧值回落至 providers） */
  defaultTab?: "providers" | "scim" | "domains";
}

/**
 * 企业 SSO 与 SCIM 2.0 自助门户组件：
 * - console 模式：注册/删除 OIDC 与 SAML 提供商、租户 SSO 绑定与 SCIM Bearer Token 签发吊销；
 * - widget 模式：通过 `/platform/widgets/api/sso` 查看与绑定当前用户池授权的 SSO 提供商，对 SCIM 标签降级只读提示。
 */
export function SsoScimPortal({
  tenantId: tenantIdProp,
  organizationId,
  defaultTab = "providers",
  ...baseProps
}: SsoScimPortalProps) {
  const { adminClient, isConsole, isWidget, readOnly, t, slot, formatErr } = useAdminEnv(baseProps);

  const [tab, setTab] = useState<"providers" | "scim">(
    defaultTab === "scim" ? "scim" : "providers",
  );
  const [tenantId, setTenantId] = useState(tenantIdProp ?? "");
  const [providers, setProviders] = useState<AdminSsoProviderRecord[]>([]);
  const [bindings, setBindings] = useState<AdminTenantSsoBinding[]>([]);
  const [scimConns, setScimConns] = useState<AdminScimConnectionRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [regOpen, setRegOpen] = useState(false);
  const [protocol, setProtocol] = useState<"oidc" | "saml">("oidc");
  const [providerId, setProviderId] = useState("");
  const [issuer, setIssuer] = useState("");
  const [domain, setDomain] = useState("");
  const [discoveryEndpoint, setDiscoveryEndpoint] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [entryPoint, setEntryPoint] = useState("");
  const [cert, setCert] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (tenantIdProp) setTenantId(tenantIdProp);
  }, [tenantIdProp]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const tasks: Promise<unknown>[] = [];
      if (isConsole) {
        tasks.push(
          adminClient.listSsoProviders().then((r) => setProviders(r.providers ?? [])).catch(() => setProviders([])),
        );
        if (tenantId.trim()) {
          tasks.push(
            adminClient.listTenantSso(tenantId.trim()).then((r) => setBindings(r.items ?? [])).catch(() => setBindings([])),
            adminClient.listTenantScim(tenantId.trim()).then((r) => setScimConns(r.items ?? [])).catch(() => setScimConns([])),
          );
        }
      } else {
        tasks.push(adminClient.listTenantSso(tenantId.trim() || "current").then((r) => setBindings(r.items ?? [])));
      }
      await Promise.all(tasks);
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setLoading(false);
    }
  }, [adminClient, formatErr, isConsole, tenantId]);

  useEffect(() => {
    if (typeof window !== "undefined") void loadAll();
  }, [loadAll]);

  async function handleRegisterProvider(e: FormEvent) {
    e.preventDefault();
    if (!providerId.trim() || (isConsole && (!issuer.trim() || !domain.trim())) || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (isWidget) {
        await adminClient.bindTenantSso(tenantId.trim() || "current", {
          providerId: providerId.trim(),
          organizationId: organizationId || null,
          enabled: true,
        });
      } else {
        const payload: Record<string, unknown> = {
          providerId: providerId.trim(),
          issuer: issuer.trim(),
          domain: domain.trim().toLowerCase(),
          ...(organizationId ? { organizationId } : {}),
        };
        if (protocol === "oidc") {
          payload.oidcConfig = {
            issuer: issuer.trim(),
            clientId: clientId.trim(),
            clientSecret: clientSecret.trim(),
            ...(discoveryEndpoint.trim() ? { discoveryEndpoint: discoveryEndpoint.trim() } : {}),
            pkce: true,
          };
        } else {
          payload.samlConfig = {
            issuer: issuer.trim(),
            entryPoint: entryPoint.trim(),
            cert: cert.trim(),
            callbackUrl: `${adminClient.baseUrl}/sso/saml2/sp/acs/${encodeURIComponent(providerId.trim())}`,
          };
        }
        await adminClient.registerSsoProvider(payload);
        if (tenantId.trim()) {
          await adminClient
            .bindTenantSso(tenantId.trim(), {
              providerId: providerId.trim(),
              organizationId: organizationId || null,
              enabled: true,
            })
            .catch(() => {});
        }
      }
      setRegOpen(false);
      setProviderId("");
      setIssuer("");
      setDomain("");
      setDiscoveryEndpoint("");
      setClientId("");
      setClientSecret("");
      setEntryPoint("");
      setCert("");
      setNotice(t.sso.registerProvider);
      await loadAll();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteProvider(pid: string) {
    if (!isConsole || readOnly || busy) return;
    setBusy(true);
    setError("");
    try {
      await adminClient.deleteSsoProvider(pid);
      await loadAll();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-sso-scim-portal="" className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}>
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.sso.title}
          description={t.sso.description}
          actions={
            <div className="ba:flex ba:gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void loadAll()}>
                <RefreshCw className="ba:size-3.5" />
                {t.common.refresh}
              </Button>
              {!readOnly && (
                <Button type="button" size="sm" onClick={() => setRegOpen(true)}>
                  <Plus className="ba:size-3.5" />
                  {isWidget ? t.sso.bindTenantSso : t.sso.registerProvider}
                </Button>
              )}
            </div>
          }
        />
      </CardHeader>

      <CardContent className={slot("content", "ba:space-y-4")}>
        {isConsole && (
          <div className="ba:space-y-1">
            <Label>{t.users.tenantId}</Label>
            <Input value={tenantId} onChange={(e) => setTenantId(e.target.value)} placeholder="ten_..." className="ba:max-w-xs" />
          </div>
        )}

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "providers", label: t.sso.providersTab },
            { value: "scim", label: t.sso.scimTab },
          ]}
        />

        <AdminNoticeBanner error={error} notice={notice} />

        {tab === "providers" && (
          <div className="ba:space-y-3">
            {loading ? (
              <StatePanel mode="loading" />
            ) : providers.length === 0 && bindings.length === 0 ? (
              <StatePanel mode="empty" title={t.sso.noProviders} />
            ) : (
              <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
                {providers.map((p) => (
                  <div key={p.providerId} className="ba:flex ba:items-center ba:justify-between ba:gap-3 ba:p-3.5">
                    <div className="ba:space-y-1">
                      <div className="ba:flex ba:items-center ba:gap-2">
                        <Link2 className="ba:size-3.5 ba:text-muted-foreground" />
                        <span className="ba:text-sm ba:font-medium">{p.providerId}</span>
                        <Badge variant="outline">{p.domain}</Badge>
                        <StatusText tone={p.domainVerified ? "nominal" : "warning"} label={p.domainVerified ? t.sso.verified : t.sso.unverified} />
                      </div>
                      <MetadataRow
                        items={[
                          { label: "Issuer", value: p.issuer },
                          ...(p.spMetadataUrl ? [{ label: t.sso.spMetadata, value: p.spMetadataUrl, mono: true }] : []),
                        ]}
                      />
                    </div>
                    {isConsole && !readOnly && (
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleDeleteProvider(p.providerId)}>
                        <Trash2 className="ba:size-3.5" />
                      </Button>
                    )}
                  </div>
                ))}
                {bindings.map((b) => (
                  <div key={b.id} className="ba:flex ba:items-center ba:justify-between ba:p-3 ba:text-xs">
                    <span className="ba:font-mono">{b.providerId}</span>
                    <StatusText tone={b.enabled ? "nominal" : "neutral"} label={b.enabled ? "已绑定" : "已停用"} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "scim" && (
          <ScimConnectionsSection
            adminClient={adminClient}
            isConsole={isConsole}
            readOnly={readOnly}
            tenantId={tenantId}
            scimConns={scimConns}
            t={t}
            onReload={loadAll}
            onError={setError}
          />
        )}
      </CardContent>

      <Modal open={regOpen} title={t.sso.registerProvider} onClose={() => setRegOpen(false)}>
        <form onSubmit={handleRegisterProvider} className="ba:space-y-3">
          {isConsole && (
            <SegmentedTabs value={protocol} onChange={setProtocol} options={[{ value: "oidc", label: "OIDC" }, { value: "saml", label: "SAML 2.0" }]} />
          )}
          <Input value={providerId} onChange={(e) => setProviderId(e.target.value)} placeholder={t.sso.providerId} required />
          {isConsole && (
            <>
              <Input value={issuer} onChange={(e) => setIssuer(e.target.value)} placeholder={t.sso.issuer} required />
              <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder={t.sso.domain} required />
              {protocol === "oidc" ? (
                <>
                  <Input value={discoveryEndpoint} onChange={(e) => setDiscoveryEndpoint(e.target.value)} placeholder={t.sso.discoveryEndpoint} />
                  <Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={t.sso.clientId} required />
                  <Input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder={t.sso.clientSecret} required />
                </>
              ) : (
                <>
                  <Input value={entryPoint} onChange={(e) => setEntryPoint(e.target.value)} placeholder={t.sso.entryPoint} required />
                  <textarea value={cert} onChange={(e) => setCert(e.target.value)} placeholder={t.sso.cert} rows={3} required className="ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:p-2 ba:font-mono ba:text-xs" />
                </>
              )}
            </>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRegOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {t.common.save}
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
