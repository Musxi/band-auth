// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useState, type FormEvent } from "react";
import { Badge, Button, Input, StatePanel, StatusText } from "@idp/ui";
import { Check, Copy, KeyRound } from "lucide-react";
import type { AdminLocalization } from "./admin-i18n.js";
import { copyTextSafely } from "./admin-shared.js";
import type { AdminScimConnectionRecord } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

const SCIM_SCOPES = [
  "scim.users.read",
  "scim.users.write",
  "scim.groups.read",
  "scim.groups.write",
] as const;

/** SCIM 2.0 租户同步连接与一次性 Bearer Token 子面板 */
export function ScimConnectionsSection({
  adminClient,
  isConsole,
  readOnly = false,
  tenantId,
  scimConns,
  t,
  onReload,
  onError,
}: {
  adminClient: BandAuthAdminClient;
  isConsole: boolean;
  readOnly?: boolean;
  tenantId: string;
  scimConns: AdminScimConnectionRecord[];
  t: AdminLocalization;
  onReload: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [scimConnId, setScimConnId] = useState("");
  const [scimScopes, setScimScopes] = useState<string[]>([...SCIM_SCOPES]);
  const [issuedBearer, setIssuedBearer] = useState<string | null>(null);
  const [copiedBearer, setCopiedBearer] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!isConsole) {
    return <p className="ba:text-xs ba:text-muted-foreground">{t.common.consoleOnlyNotice}</p>;
  }

  async function handleCreateScim(e: FormEvent) {
    e.preventDefault();
    if (!tenantId.trim() || busy) return;
    setBusy(true);
    onError("");
    try {
      const res = await adminClient.createTenantScim(tenantId.trim(), {
        ...(scimConnId.trim() ? { connectionId: scimConnId.trim() } : {}),
        scopes: scimScopes,
      });
      setIssuedBearer(res.bearerToken);
      setCopiedBearer(false);
      setScimConnId("");
      await onReload();
    } catch (err) {
      onError(err instanceof Error ? err.message : t.common.retry);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeScim(connectionId: string) {
    if (!tenantId.trim() || busy) return;
    setBusy(true);
    onError("");
    try {
      await adminClient.revokeTenantScim(tenantId.trim(), connectionId);
      await onReload();
    } catch (err) {
      onError(err instanceof Error ? err.message : t.common.retry);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ba:space-y-4">
      {!readOnly && (
        <form onSubmit={handleCreateScim} className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:p-3">
          <div className="ba:flex ba:gap-2">
            <Input value={scimConnId} onChange={(e) => setScimConnId(e.target.value)} placeholder={t.sso.scimConnId} />
            <Button type="submit" size="sm" disabled={busy || !tenantId.trim()}>
              <KeyRound className="ba:size-3.5" />
              {t.sso.createScim}
            </Button>
          </div>
          <div className="ba:flex ba:flex-wrap ba:gap-3 ba:text-xs">
            {SCIM_SCOPES.map((sc) => (
              <label key={sc} className="ba:flex ba:items-center ba:gap-1">
                <input
                  type="checkbox"
                  checked={scimScopes.includes(sc)}
                  onChange={() =>
                    setScimScopes((prev) => (prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc]))
                  }
                />
                <span className="ba:font-mono">{sc}</span>
              </label>
            ))}
          </div>
        </form>
      )}

      {issuedBearer && (
        <div className="ba:space-y-2 ba:rounded-lg ba:border ba:border-border ba:bg-muted/50 ba:p-3 ba:text-xs">
          <div className="ba:font-medium">{t.sso.scimTokenWarning}</div>
          <div className="ba:flex ba:items-center ba:gap-2">
            <code className="ba:flex-1 ba:break-all ba:rounded ba:bg-background ba:px-2 ba:py-1 ba:font-mono">
              {issuedBearer}
            </code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                if (await copyTextSafely(issuedBearer)) setCopiedBearer(true);
              }}
            >
              {copiedBearer ? <Check className="ba:size-3.5" /> : <Copy className="ba:size-3.5" />}
              {copiedBearer ? t.common.copied : t.common.copy}
            </Button>
          </div>
        </div>
      )}

      {scimConns.length === 0 ? (
        <StatePanel mode="empty" title={t.sso.noScim} />
      ) : (
        <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
          {scimConns.map((c) => (
            <div key={c.id} className="ba:flex ba:items-center ba:justify-between ba:p-3 ba:text-xs">
              <div className="ba:space-y-1">
                <div className="ba:flex ba:items-center ba:gap-2">
                  <span className="ba:font-mono ba:font-medium">{c.connectionId}</span>
                  <Badge variant="outline">{c.tokenPrefix}…</Badge>
                  <StatusText
                    tone={c.enabled && !c.revokedAt ? "nominal" : "danger"}
                    label={c.enabled && !c.revokedAt ? t.apiKeys.enabled : "已吊销"}
                  />
                </div>
                <div className="ba:text-muted-foreground">{c.scopes.join(", ")}</div>
              </div>
              {!readOnly && c.enabled && !c.revokedAt && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRevokeScim(c.connectionId)}>
                  {t.sso.revokeScim}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
