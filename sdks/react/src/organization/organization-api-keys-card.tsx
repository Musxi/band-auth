/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ApiKeyRecord, OrganizationRecord } from "@band-auth/js";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@idp/ui/atoms";
import { MetadataRow, Modal, StatePanel, StatusText } from "@idp/ui/primitives";
import { formatIsoDateTime } from "@idp/ui/utils";
import { Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useBandAuth, useSession } from "../auth-context.js";
import { resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { getOrgText } from "./org-shared.js";

export interface OrganizationApiKeysCardProps {
  organization?: OrganizationRecord | null;
  organizationId?: string;
  /** 可选 Better Auth apiKey 插件 configId */
  configId?: string;
  onChanged?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 组织级 API Key 管理卡片组件：支持列表展示、创建一次性明文密钥、启用/停用切换与吊销。
 */
export function OrganizationApiKeysCard({
  organization,
  organizationId: orgIdProp,
  configId,
  onChanged,
  onError,
  className,
  classNames,
}: OrganizationApiKeysCardProps) {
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

  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [canCreate, setCanCreate] = useState(true);
  const [canUpdate, setCanUpdate] = useState(true);
  const [canDelete, setCanDelete] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [expirationDays, setExpirationDays] = useState("90");
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokingKey, setRevokingKey] = useState<ApiKeyRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: "nominal" | "danger"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!targetOrgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [listRes, permCreate, permUpdate, permDelete] = await Promise.all([
        client.apiKey.list({
          organizationId: targetOrgId,
          ...(configId ? { configId } : {}),
        }),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { apiKey: ["create"] } })
          .then((r) => Boolean(r.success))
          .catch(() => true),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { apiKey: ["update"] } })
          .then((r) => Boolean(r.success))
          .catch(() => true),
        client.organization
          .hasPermission({ organizationId: targetOrgId, permissions: { apiKey: ["delete"] } })
          .then((r) => Boolean(r.success))
          .catch(() => true),
      ]);
      setApiKeys(Array.isArray(listRes?.apiKeys) ? listRes.apiKeys : []);
      setCanCreate(permCreate);
      setCanUpdate(permUpdate);
      setCanDelete(permDelete);
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, [client, configId, onError, targetOrgId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetOrgId || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const days = expirationDays === "never" ? null : Number(expirationDays);
      const expiresIn = days && Number.isFinite(days) ? days * 86400 : null;
      const created = await client.apiKey.create({
        organizationId: targetOrgId,
        ...(configId ? { configId } : {}),
        ...(keyName.trim() ? { name: keyName.trim() } : {}),
        ...(expiresIn ? { expiresIn } : {}),
      });
      setCreateOpen(false);
      setKeyName("");
      setCreatedSecret(created.key);
      setCopied(false);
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

  async function handleToggleEnabled(item: ApiKeyRecord) {
    if (busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await client.apiKey.update({
        keyId: item.id,
        ...(targetOrgId ? { organizationId: targetOrgId } : {}),
        ...((configId ?? item.configId) ? { configId: configId ?? item.configId } : {}),
        enabled: !item.enabled,
      });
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

  async function handleConfirmRevoke() {
    if (!revokingKey || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await client.apiKey.delete({
        keyId: revokingKey.id,
        ...(targetOrgId ? { organizationId: targetOrgId } : {}),
        ...((configId ?? revokingKey.configId)
          ? { configId: configId ?? revokingKey.configId }
          : {}),
      });
      setRevokingKey(null);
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

  async function handleCopySecret() {
    if (!createdSecret || typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(createdSecret);
    setCopied(true);
  }

  return (
    <Card className={slot("card", `ba:rounded-xl ba:border ba:border-border ba:bg-card ba:text-card-foreground ba:shadow-xs ${className ?? ""}`)}>
      <CardHeader className={slot("header", "ba:flex ba:flex-row ba:items-center ba:justify-between ba:gap-3 ba:border-b ba:border-border ba:px-6 ba:py-5")}>
        <CardTitle className={slot("title", "ba:text-base ba:font-semibold")}>
          {t.apiKeys} ({apiKeys.length})
        </CardTitle>
        {canCreate && (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setKeyName("");
              setExpirationDays("90");
              setCreateOpen(true);
            }}
            className={slot("primaryButton", "ba:inline-flex ba:h-8 ba:items-center ba:gap-1.5 ba:rounded-md ba:bg-primary ba:px-3 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer")}
          >
            <Plus className="ba:size-3.5" aria-hidden="true" />
            <span>{t.createApiKey}</span>
          </Button>
        )}
      </CardHeader>

      <CardContent className={slot("content", "ba:flex ba:flex-col ba:gap-3 ba:px-6 ba:py-5")}>
        {statusMsg && <StatusText tone={statusMsg.tone} label={statusMsg.text} />}

        {loading ? (
          <StatePanel mode="loading" skeletonRows={3} />
        ) : apiKeys.length === 0 ? (
          <StatePanel mode="empty" title={t.noApiKeys} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {apiKeys.map((item) => (
              <div
                key={item.id}
                className={slot("row", "ba:flex ba:flex-col ba:gap-3 ba:px-4 ba:py-3 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between")}
              >
                <div className="ba:min-w-0 ba:space-y-1">
                  <div className="ba:flex ba:items-center ba:gap-2">
                    <KeyRound className="ba:size-4 ba:shrink-0 ba:text-muted-foreground" aria-hidden="true" />
                    <span className="ba:truncate ba:text-sm ba:font-medium">
                      {item.name || item.id}
                    </span>
                    <StatusText
                      tone={item.enabled ? "nominal" : "neutral"}
                      label={item.enabled ? t.enabled : t.disabled}
                    />
                  </div>
                  <MetadataRow
                    items={[
                      ...(item.start
                        ? [{ label: t.prefixLabel, value: `${item.start}…`, mono: true }]
                        : []),
                      { label: t.lastUsedLabel, value: item.requestCount, mono: true },
                      ...(item.expiresAt
                        ? [{ label: t.expiresAt, value: formatIsoDateTime(item.expiresAt) }]
                        : []),
                    ]}
                  />
                </div>

                <div className="ba:flex ba:shrink-0 ba:items-center ba:gap-2">
                  {canUpdate && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleToggleEnabled(item)}
                      className="ba:h-7 ba:rounded-md ba:border ba:border-border ba:px-2.5 ba:text-xs ba:cursor-pointer"
                    >
                      {item.enabled ? t.disableKey : t.enableKey}
                    </Button>
                  )}
                  {canDelete && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={t.revokeApiKey}
                      onClick={() => setRevokingKey(item)}
                      className="ba:inline-flex ba:h-7 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-destructive/40 ba:px-2.5 ba:text-xs ba:text-destructive ba:cursor-pointer ba:hover:bg-destructive/10"
                    >
                      <Trash2 className="ba:size-3" aria-hidden="true" />
                      <span>{t.revokeApiKey}</span>
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Modal
        open={createOpen}
        title={t.createApiKey}
        onClose={() => {
          if (!busy) setCreateOpen(false);
        }}
      >
        <form onSubmit={handleCreateKey} className="ba:flex ba:flex-col ba:gap-4">
          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-org-apikey-name" className="ba:text-xs ba:font-medium">
              {t.apiKeyName}
            </Label>
            <Input
              id="band-auth-org-apikey-name"
              type="text"
              disabled={busy}
              placeholder={t.apiKeyNamePlaceholder}
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
            />
          </div>

          <div className="ba:flex ba:flex-col ba:gap-1.5">
            <Label htmlFor="band-auth-org-apikey-exp" className="ba:text-xs ba:font-medium">
              {t.apiKeyExpiration}
            </Label>
            <select
              id="band-auth-org-apikey-exp"
              disabled={busy}
              value={expirationDays}
              onChange={(e) => setExpirationDays(e.target.value)}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-3 ba:text-sm"
            >
              <option value="7">7 {t.daysUnit}</option>
              <option value="30">30 {t.daysUnit}</option>
              <option value="90">90 {t.daysUnit}</option>
              <option value="365">365 {t.daysUnit}</option>
              <option value="never">{t.neverExpires}</option>
            </select>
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
              disabled={busy}
              className="ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.loading : t.createApiKey}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(createdSecret)}
        title={t.apiKeyCreatedTitle}
        description={t.apiKeyCreatedWarning}
        onClose={() => setCreatedSecret(null)}
      >
        <div className="ba:flex ba:flex-col ba:gap-4">
          <div className="ba:flex ba:items-center ba:gap-2 ba:rounded-lg ba:border ba:border-border ba:bg-muted/50 ba:p-3">
            <code className="ba:flex-1 ba:break-all ba:font-mono ba:text-xs">{createdSecret}</code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopySecret()}
              className="ba:inline-flex ba:h-8 ba:shrink-0 ba:items-center ba:gap-1 ba:rounded-md ba:border ba:border-border ba:px-2.5 ba:text-xs ba:cursor-pointer"
            >
              {copied ? <Check className="ba:size-3.5" /> : <Copy className="ba:size-3.5" />}
              <span>{copied ? t.copied : t.copyKey}</span>
            </Button>
          </div>
          <div className="ba:flex ba:justify-end">
            <Button
              type="button"
              onClick={() => setCreatedSecret(null)}
              className="ba:h-9 ba:rounded-md ba:bg-primary ba:px-4 ba:text-xs ba:font-medium ba:text-primary-foreground ba:cursor-pointer"
            >
              {localization.common.close}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(revokingKey)}
        title={t.revokeApiKey}
        description={t.revokeApiKeyConfirm}
        onClose={() => {
          if (!busy) setRevokingKey(null);
        }}
      >
        <div className="ba:flex ba:flex-col ba:gap-4">
          {revokingKey && (
            <p className="ba:text-sm ba:font-medium">{revokingKey.name || revokingKey.id}</p>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setRevokingKey(null)}
              className="ba:h-9 ba:rounded-md ba:border ba:border-border ba:px-3.5 ba:text-xs ba:cursor-pointer"
            >
              {localization.common.cancel}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void handleConfirmRevoke()}
              className="ba:h-9 ba:rounded-md ba:bg-destructive ba:px-4 ba:text-xs ba:font-medium ba:text-destructive-foreground ba:cursor-pointer"
            >
              {busy ? localization.common.loading : t.revokeApiKey}
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
