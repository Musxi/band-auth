// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ApiKeyRecord } from "@band-auth/js";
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
import { Check, Copy, KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  AdminConfirmModal,
  AdminNoticeBanner,
  copyTextSafely,
  useAdminEnv,
} from "./admin-shared.js";
import type { AdminComponentBaseProps } from "./admin-types.js";

export interface ApiKeysManagementProps extends AdminComponentBaseProps {
  organizationId?: string;
  configId?: string;
  defaultScope?: "personal" | "organization";
  initialKeys?: ApiKeyRecord[];
}

/**
 * 统一 API Key 管理组件：支持在个人与组织（organizationId）作用域间切换，
 * 创建一次性明文密钥、复制、启停切换及吊销二次确认。
 */
export function ApiKeysManagement({
  organizationId: orgIdProp,
  configId,
  defaultScope = orgIdProp ? "organization" : "personal",
  initialKeys,
  ...baseProps
}: ApiKeysManagementProps) {
  const { client, isConsole, readOnly, t, slot, formatErr } = useAdminEnv(baseProps);

  const [scope, setScope] = useState<"personal" | "organization">(defaultScope);
  const [orgId, setOrgId] = useState(orgIdProp ?? "");
  const [keys, setKeys] = useState<ApiKeyRecord[]>(initialKeys ?? []);
  const [loading, setLoading] = useState(initialKeys === undefined && isConsole);

  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [expiresDays, setExpiresDays] = useState("90");
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRecord | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (orgIdProp) setOrgId(orgIdProp);
  }, [orgIdProp]);

  const loadKeys = useCallback(async () => {
    if (!isConsole) {
      setLoading(false);
      return;
    }
    if (scope === "organization" && !orgId.trim()) {
      setKeys([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await client.apiKey.list({
        ...(scope === "organization" ? { organizationId: orgId.trim() } : {}),
        ...(configId ? { configId } : {}),
      });
      setKeys(Array.isArray(res?.apiKeys) ? res.apiKeys : []);
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setLoading(false);
    }
  }, [baseProps.onError, client, configId, formatErr, isConsole, orgId, scope]);

  useEffect(() => {
    if (initialKeys === undefined && isConsole && typeof window !== "undefined") {
      void loadKeys();
    }
  }, [initialKeys, isConsole, loadKeys]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (scope === "organization" && !orgId.trim()) return;
    setBusy(true);
    setError("");
    try {
      const days = expiresDays === "never" ? null : Number(expiresDays);
      const expiresIn = days && Number.isFinite(days) && days > 0 ? days * 86400 : null;
      const created = await client.apiKey.create({
        ...(scope === "organization" ? { organizationId: orgId.trim() } : {}),
        ...(configId ? { configId } : {}),
        ...(keyName.trim() ? { name: keyName.trim() } : {}),
        ...(expiresIn ? { expiresIn } : {}),
      });
      setCreateOpen(false);
      setKeyName("");
      setCreatedSecret(created.key);
      setCopied(false);
      await loadKeys();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(item: ApiKeyRecord) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.apiKey.update({
        keyId: item.id,
        ...(scope === "organization" && orgId.trim() ? { organizationId: orgId.trim() } : {}),
        ...((configId ?? item.configId) ? { configId: configId ?? item.configId } : {}),
        enabled: !item.enabled,
      });
      await loadKeys();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke() {
    if (!revokeTarget || busy) return;
    setBusy(true);
    setError("");
    try {
      await client.apiKey.delete({
        keyId: revokeTarget.id,
        ...(scope === "organization" && orgId.trim() ? { organizationId: orgId.trim() } : {}),
        ...((configId ?? revokeTarget.configId)
          ? { configId: configId ?? revokeTarget.configId }
          : {}),
      });
      setRevokeTarget(null);
      await loadKeys();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      data-band-auth-api-keys-management=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.apiKeys.title}
          description={t.apiKeys.description}
          actions={
            isConsole ? (
              <div className="ba:flex ba:gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void loadKeys()}>
                  <RefreshCw className="ba:size-3.5" />
                  {t.common.refresh}
                </Button>
                {!readOnly && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={scope === "organization" && !orgId.trim()}
                    onClick={() => setCreateOpen(true)}
                  >
                    <Plus className="ba:size-3.5" />
                    {t.apiKeys.createKey}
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
            <div className="ba:flex ba:flex-col ba:gap-2 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between">
              <SegmentedTabs
                value={scope}
                onChange={setScope}
                options={[
                  { value: "personal", label: t.apiKeys.personalScope },
                  { value: "organization", label: t.apiKeys.orgScope },
                ]}
              />
              {scope === "organization" && (
                <Input
                  value={orgId}
                  onChange={(e) => setOrgId(e.target.value)}
                  placeholder={t.roles.orgIdLabel}
                  className="ba:max-w-xs"
                />
              )}
            </div>

            <AdminNoticeBanner error={error} />

            {createdSecret && (
              <div className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:bg-muted/50 ba:p-3 ba:text-xs">
                <div className="ba:font-medium">{t.apiKeys.createdBanner}</div>
                <div className="ba:flex ba:items-center ba:gap-2">
                  <code className="ba:flex-1 ba:break-all ba:rounded ba:bg-background ba:px-2 ba:py-1 ba:font-mono">
                    {createdSecret}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      if (await copyTextSafely(createdSecret)) setCopied(true);
                    }}
                  >
                    {copied ? <Check className="ba:size-3.5" /> : <Copy className="ba:size-3.5" />}
                    {copied ? t.common.copied : t.common.copy}
                  </Button>
                </div>
              </div>
            )}

            {loading ? (
              <StatePanel mode="loading" />
            ) : keys.length === 0 ? (
              <StatePanel mode="empty" title={t.apiKeys.noKeys} />
            ) : (
              <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
                {keys.map((k) => (
                  <div
                    key={k.id}
                    className="ba:flex ba:flex-col ba:gap-2 ba:p-3.5 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between"
                  >
                    <div className="ba:space-y-1">
                      <div className="ba:flex ba:items-center ba:gap-2">
                        <KeyRound className="ba:size-3.5 ba:text-muted-foreground" />
                        <span className="ba:text-sm ba:font-medium">{k.name || k.id}</span>
                        <StatusText
                          tone={k.enabled ? "nominal" : "neutral"}
                          label={k.enabled ? t.apiKeys.enabled : t.apiKeys.disabled}
                        />
                        {k.start && <Badge variant="outline">{k.start}…</Badge>}
                      </div>
                      <MetadataRow
                        items={[
                          { label: "ID", value: k.id, mono: true },
                          { label: "Requests", value: String(k.requestCount ?? 0), mono: true },
                          ...(k.expiresAt
                            ? [{ label: "Expires", value: formatIsoDateTime(k.expiresAt) }]
                            : []),
                        ]}
                      />
                    </div>
                    {!readOnly && (
                      <div className="ba:flex ba:gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleToggle(k)}
                        >
                          {t.apiKeys.toggle}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setRevokeTarget(k)}
                        >
                          <Trash2 className="ba:size-3.5" />
                          {t.apiKeys.revoke}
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

      <Modal open={createOpen} title={t.apiKeys.createKey} onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="ba:space-y-3">
          <div className="ba:space-y-1">
            <Label>{t.apiKeys.keyName}</Label>
            <Input value={keyName} onChange={(e) => setKeyName(e.target.value)} required />
          </div>
          <div className="ba:space-y-1">
            <Label>{t.apiKeys.expiresDays}</Label>
            <select
              value={expiresDays}
              onChange={(e) => setExpiresDays(e.target.value)}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2 ba:text-xs"
            >
              <option value="30">30</option>
              <option value="90">90</option>
              <option value="365">365</option>
              <option value="never">{t.apiKeys.neverExpires}</option>
            </select>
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

      <AdminConfirmModal
        open={Boolean(revokeTarget)}
        title={t.apiKeys.revoke}
        description={t.apiKeys.revokeConfirm}
        confirmLabel={t.apiKeys.revoke}
        cancelLabel={t.common.cancel}
        loading={busy}
        onConfirm={handleRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </Card>
  );
}
