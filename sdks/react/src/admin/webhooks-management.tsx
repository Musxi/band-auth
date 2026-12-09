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
  StatePanel,
  StatusText,
  formatIsoDateTime,
} from "@idp/ui";
import { Check, Copy, History, Pencil, Plus, RefreshCw, RotateCw, Send, Trash2 } from "lucide-react";
import { formatMessage } from "../i18n.js";
import {
  AdminConfirmModal,
  AdminNoticeBanner,
  copyTextSafely,
  useAdminEnv,
  useStepUpRunner,
} from "./admin-shared.js";
import type {
  AdminComponentBaseProps,
  AdminWebhookDeliveryRecord,
  AdminWebhookRecord,
} from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

const DEFAULT_EVENT_PRESETS = [
  "account_banned",
  "tenant_blocked",
  "session_revoked",
  "user.created",
  "*",
] as const;

export interface WebhooksManagementProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  tenantId?: string;
  poolId?: string;
  siteId?: string;
  initialWebhooks?: AdminWebhookRecord[];
}

/**
 * 租户 Webhook 管理组件：
 * 支持端点 CRUD、测试发送、24h 双密钥平滑轮换（Step-Up）与投递历史回执查询。
 */
export function WebhooksManagement({
  tenantId: tenantIdProp,
  poolId,
  siteId,
  initialWebhooks,
  ...baseProps
}: WebhooksManagementProps) {
  const { adminClient, isConsole, readOnly, locale, t, slot, formatErr } = useAdminEnv(baseProps);
  const { runWithStepUp, stepUpElement } = useStepUpRunner(locale);

  const [tenantId, setTenantId] = useState(tenantIdProp ?? "");
  const [webhooks, setWebhooks] = useState<AdminWebhookRecord[]>(initialWebhooks ?? []);
  const [loading, setLoading] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminWebhookRecord | null>(null);
  const [url, setUrl] = useState("");
  const [eventsText, setEventsText] = useState("account_banned, session_revoked");
  const [statusVal, setStatusVal] = useState<"active" | "disabled">("active");

  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [deliveriesTarget, setDeliveriesTarget] = useState<AdminWebhookRecord | null>(null);
  const [deliveries, setDeliveries] = useState<AdminWebhookDeliveryRecord[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<AdminWebhookRecord | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (tenantIdProp) setTenantId(tenantIdProp);
  }, [tenantIdProp]);

  const loadWebhooks = useCallback(async () => {
    if (!isConsole || !tenantId.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await adminClient.listWebhooks(tenantId.trim(), poolId);
      setWebhooks(res.webhooks ?? []);
    } catch (err) {
      setError(formatErr(err));
      baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
    } finally {
      setLoading(false);
    }
  }, [adminClient, baseProps.onError, formatErr, isConsole, poolId, tenantId]);

  useEffect(() => {
    if (initialWebhooks === undefined && isConsole && tenantId.trim() && typeof window !== "undefined") {
      void loadWebhooks();
    }
  }, [initialWebhooks, isConsole, loadWebhooks, tenantId]);

  function openCreate() {
    setEditing(null);
    setUrl("");
    setEventsText("account_banned, session_revoked");
    setStatusVal("active");
    setFormOpen(true);
  }

  function openEdit(wh: AdminWebhookRecord) {
    setEditing(wh);
    setUrl(wh.url);
    setEventsText(wh.events.join(", "));
    setStatusVal(wh.status);
    setFormOpen(true);
  }

  async function handleSaveWebhook(e: FormEvent) {
    e.preventDefault();
    if (!isConsole || readOnly || !tenantId.trim() || !url.trim() || busy) return;
    const events = eventsText
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (events.length === 0) return;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      let ok = true;
      if (editing) {
        await adminClient.updateWebhook(editing.id, {
          url: url.trim(),
          events,
          status: statusVal,
        });
        setFormOpen(false);
      } else {
        ok = await runWithStepUp(async (totpCode) => {
          const res = await adminClient.createWebhook(tenantId.trim(), {
            url: url.trim(),
            events,
            ...(poolId ? { poolId } : {}),
            ...(siteId ? { siteId } : {}),
            totpCode,
          });
          setShownSecret(res.secret);
          setCopiedSecret(false);
          setFormOpen(false);
        }, t.webhooks.createWebhook);
      }
      if (!ok) return;
      await loadWebhooks();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTest(wh: AdminWebhookRecord) {
    if (!isConsole || readOnly || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await adminClient.testWebhook(wh.id);
      if (res.ok) {
        setNotice(`测试发送成功（HTTP ${res.statusCode ?? 200}，${res.latencyMs ?? 0}ms）`);
      } else {
        setError(`测试发送失败：${res.errorReason ?? `HTTP ${res.statusCode ?? 400}`}`);
      }
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRotateSecret(wh: AdminWebhookRecord) {
    if (!isConsole || readOnly || busy) return;
    setBusy(true);
    setError("");
    try {
      const ok = await runWithStepUp(async (totpCode) => {
        const res = await adminClient.rotateWebhookSecret(wh.id, totpCode);
        setShownSecret(res.secret);
        setCopiedSecret(false);
      }, t.webhooks.rotateSecret);
      if (!ok) return;
      await loadWebhooks();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenDeliveries(wh: AdminWebhookRecord) {
    setDeliveriesTarget(wh);
    setDeliveries([]);
    try {
      const res = await adminClient.listWebhookDeliveries(wh.id);
      setDeliveries(res.deliveries ?? []);
    } catch (err) {
      setError(formatErr(err));
    }
  }

  async function handleDeleteWebhook() {
    if (!deleteTarget || !isConsole || readOnly || busy) return;
    setBusy(true);
    setError("");
    try {
      const ok = await runWithStepUp(async (totpCode) => {
        await adminClient.deleteWebhook(deleteTarget.id, totpCode);
      }, t.webhooks.deleteWebhook);
      if (!ok) return;
      setDeleteTarget(null);
      await loadWebhooks();
    } catch (err) {
      setError(formatErr(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      data-band-auth-webhooks-management=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.webhooks.title}
          description={t.webhooks.description}
          actions={
            isConsole ? (
              <div className="ba:flex ba:gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void loadWebhooks()}>
                  <RefreshCw className="ba:size-3.5" />
                  {t.common.refresh}
                </Button>
                {!readOnly && (
                  <Button type="button" size="sm" disabled={!tenantId.trim()} onClick={openCreate}>
                    <Plus className="ba:size-3.5" />
                    {t.webhooks.createWebhook}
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
              <Label>{t.users.tenantId}</Label>
              <Input
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                placeholder="ten_..."
                className="ba:max-w-xs"
              />
            </div>

            <AdminNoticeBanner error={error} notice={notice} />

            {shownSecret && (
              <div className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:bg-muted/50 ba:p-3 ba:text-xs">
                <div className="ba:font-medium">{t.webhooks.secretBanner}</div>
                <div className="ba:flex ba:items-center ba:gap-2">
                  <code className="ba:flex-1 ba:break-all ba:rounded ba:bg-background ba:px-2 ba:py-1 ba:font-mono">
                    {shownSecret}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      if (await copyTextSafely(shownSecret)) setCopiedSecret(true);
                    }}
                  >
                    {copiedSecret ? <Check className="ba:size-3.5" /> : <Copy className="ba:size-3.5" />}
                    {copiedSecret ? t.common.copied : t.common.copy}
                  </Button>
                </div>
              </div>
            )}

            {!tenantId.trim() ? (
              <StatePanel mode="empty" title={t.webhooks.requireTenantHint} />
            ) : loading ? (
              <StatePanel mode="loading" />
            ) : webhooks.length === 0 ? (
              <StatePanel mode="empty" title={t.webhooks.noWebhooks} />
            ) : (
              <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
                {webhooks.map((wh) => (
                  <div key={wh.id} className="ba:space-y-2 ba:p-3.5">
                    <div className="ba:flex ba:flex-col ba:gap-2 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between">
                      <div className="ba:space-y-1">
                        <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
                          <span className="ba:font-mono ba:text-xs ba:font-medium">{wh.url}</span>
                          <StatusText
                            tone={wh.status === "active" ? "nominal" : "neutral"}
                            label={wh.status === "active" ? t.webhooks.active : t.webhooks.disabled}
                          />
                        </div>
                        <div className="ba:flex ba:flex-wrap ba:gap-1">
                          {wh.events.map((ev) => (
                            <Badge key={ev} variant="outline">
                              {ev}
                            </Badge>
                          ))}
                        </div>
                        <MetadataRow
                          items={[
                            { label: "ID", value: wh.id, mono: true },
                            ...(wh.prevSecretExpiresAt
                              ? [
                                  {
                                    label: "Overlap",
                                    value: formatMessage(t.webhooks.overlapUntil, {
                                      time: formatIsoDateTime(wh.prevSecretExpiresAt),
                                    }),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </div>
                      <div className="ba:flex ba:flex-wrap ba:gap-1.5">
                        {!readOnly && (
                          <>
                            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleTest(wh)}>
                              <Send className="ba:size-3.5" />
                              {t.webhooks.testSend}
                            </Button>
                            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRotateSecret(wh)}>
                              <RotateCw className="ba:size-3.5" />
                              {t.webhooks.rotateSecret}
                            </Button>
                          </>
                        )}
                        <Button type="button" size="sm" variant="outline" onClick={() => void handleOpenDeliveries(wh)}>
                          <History className="ba:size-3.5" />
                          {t.webhooks.deliveries}
                        </Button>
                        {!readOnly && (
                          <>
                            <Button type="button" size="sm" variant="outline" onClick={() => openEdit(wh)}>
                              <Pencil className="ba:size-3.5" />
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => setDeleteTarget(wh)}>
                              <Trash2 className="ba:size-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>

      <Modal
        open={formOpen}
        title={editing ? t.common.edit : t.webhooks.createWebhook}
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSaveWebhook} className="ba:space-y-3">
          <div className="ba:space-y-1">
            <Label>{t.webhooks.endpointUrl}</Label>
            <Input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/webhooks/auth"
              required
            />
          </div>
          <div className="ba:space-y-1">
            <Label>{t.webhooks.eventsLabel}</Label>
            <Input
              value={eventsText}
              onChange={(e) => setEventsText(e.target.value)}
              placeholder={t.webhooks.customEventsPlaceholder}
              required
            />
            <div className="ba:flex ba:flex-wrap ba:gap-1.5 ba:pt-1">
              {DEFAULT_EVENT_PRESETS.map((ev) => (
                <button
                  key={ev}
                  type="button"
                  onClick={() => {
                    const set = new Set(
                      eventsText
                        .split(/[,\s]+/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                    );
                    if (set.has(ev)) set.delete(ev);
                    else set.add(ev);
                    setEventsText([...set].join(", "));
                  }}
                  className="ba:rounded ba:border ba:border-border ba:px-2 ba:py-0.5 ba:text-[11px] ba:hover:bg-accent"
                >
                  {ev}
                </button>
              ))}
            </div>
          </div>
          {editing && (
            <select
              value={statusVal}
              onChange={(e) => setStatusVal(e.target.value as "active" | "disabled")}
              className="ba:h-9 ba:w-full ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2 ba:text-xs"
            >
              <option value="active">{t.webhooks.active}</option>
              <option value="disabled">{t.webhooks.disabled}</option>
            </select>
          )}
          <div className="ba:flex ba:justify-end ba:gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setFormOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {t.common.save}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deliveriesTarget)}
        title={t.webhooks.deliveries}
        description={deliveriesTarget?.url}
        onClose={() => setDeliveriesTarget(null)}
      >
        {deliveries.length === 0 ? (
          <p className="ba:text-xs ba:text-muted-foreground">{t.webhooks.noDeliveries}</p>
        ) : (
          <div className="ba:max-h-64 ba:divide-y ba:divide-border ba:overflow-y-auto">
            {deliveries.map((d) => (
              <div key={d.id} className="ba:flex ba:items-center ba:justify-between ba:py-2 ba:text-xs">
                <div>
                  <div className="ba:font-mono">{d.eventType}</div>
                  <div className="ba:text-muted-foreground">
                    #{d.attempts} · {formatIsoDateTime(d.createdAt)}
                  </div>
                </div>
                <StatusText
                  tone={d.status === "delivered" ? "nominal" : d.status === "pending" ? "warning" : "danger"}
                  label={d.status}
                />
              </div>
            ))}
          </div>
        )}
      </Modal>

      <AdminConfirmModal
        open={Boolean(deleteTarget)}
        title={t.webhooks.deleteWebhook}
        description={deleteTarget?.url}
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        loading={busy}
        onConfirm={handleDeleteWebhook}
        onCancel={() => setDeleteTarget(null)}
      />
      {stepUpElement}
    </Card>
  );
}
