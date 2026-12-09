// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useState, type FormEvent } from "react";
import { Badge, Button, Input, StatePanel } from "@idp/ui";
import type { AdminLocalization } from "./admin-i18n.js";
import type { AdminClaimDefinition, AdminClaimValueType } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

/** 应用自定义 Claim 字典子面板（仅 console 传输层可定义与读取字典） */
export function SiteClaimsDictionarySection({
  adminClient,
  isConsole,
  readOnly = false,
  siteId,
  claimsDefs,
  t,
  onReload,
  onStatus,
}: {
  adminClient: BandAuthAdminClient;
  isConsole: boolean;
  readOnly?: boolean;
  siteId: string;
  claimsDefs: AdminClaimDefinition[];
  t: AdminLocalization;
  onReload: () => Promise<void>;
  onStatus: (err: string, notice: string) => void;
}) {
  const [claimName, setClaimName] = useState("");
  const [claimType, setClaimType] = useState<AdminClaimValueType>("string");
  const [claimMaxLen, setClaimMaxLen] = useState(256);
  const [tenantWritable, setTenantWritable] = useState(true);
  const [busy, setBusy] = useState(false);

  if (!isConsole) {
    return <p className="ba:text-xs ba:text-muted-foreground">{t.common.consoleOnlyNotice}</p>;
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!siteId.trim() || !claimName.trim() || busy) return;
    setBusy(true);
    onStatus("", "");
    try {
      await adminClient.defineSiteClaim(siteId.trim(), {
        claimName: claimName.trim(),
        valueType: claimType,
        maxLength: claimMaxLen,
        tenantWritable,
      });
      setClaimName("");
      onStatus("", t.roles.claimSaved);
      await onReload();
    } catch (err) {
      onStatus(err instanceof Error ? err.message : t.common.retry, "");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ba:space-y-4">
      {!readOnly && (
        <form onSubmit={handleSave} className="ba:grid ba:grid-cols-1 ba:gap-2 ba:sm:grid-cols-4">
          <Input
            value={claimName}
            onChange={(e) => setClaimName(e.target.value)}
            placeholder={t.roles.claimName}
            required
          />
          <select
            value={claimType}
            onChange={(e) => setClaimType(e.target.value as AdminClaimValueType)}
            className="ba:h-9 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2 ba:text-xs"
          >
            <option value="string">string</option>
            <option value="number">number</option>
            <option value="boolean">boolean</option>
            <option value="string[]">string[]</option>
          </select>
          <Input
            type="number"
            min={1}
            max={1024}
            value={claimMaxLen}
            onChange={(e) => setClaimMaxLen(Number(e.target.value) || 256)}
          />
          <Button type="submit" size="sm" disabled={busy || !siteId.trim()}>
            {t.roles.defineClaim}
          </Button>
          <label className="ba:col-span-full ba:flex ba:items-center ba:gap-2 ba:text-xs">
            <input
              type="checkbox"
              checked={tenantWritable}
              onChange={(e) => setTenantWritable(e.target.checked)}
            />
            <span>{t.roles.tenantWritable}</span>
          </label>
        </form>
      )}

      {claimsDefs.length === 0 ? (
        <StatePanel mode="empty" title={t.roles.noClaims} />
      ) : (
        <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
          {claimsDefs.map((d) => (
            <div key={d.id} className="ba:flex ba:items-center ba:justify-between ba:p-3 ba:text-xs">
              <span className="ba:font-mono ba:font-medium">{d.claimName}</span>
              <div className="ba:flex ba:gap-1.5">
                <Badge variant="secondary">{d.valueType}</Badge>
                <Badge variant="outline">max {d.maxLength}</Badge>
                {d.tenantWritable && <Badge variant="outline">tenant_writable</Badge>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
