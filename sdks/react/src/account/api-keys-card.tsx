/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import { resolveLocalizedError } from "../i18n.js";
import type { ApiKeyRecord } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@idp/ui/atoms";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  compactOutlineButtonStyle,
  inputStyle,
  listItemRowStyle,
  panelBodyStyle,
  panelCardStyle,
  panelHeaderStyle,
  primaryButtonStyle,
} from "../styles.js";

export interface ApiKeysCardProps {
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 个人 API Keys 管理卡片（受池能力 `apiKey` 控制显隐）：支持创建、一次性明文复制、启停与吊销。
 */
export function ApiKeysCard({
  onError,
  className,
  classNames,
}: ApiKeysCardProps): JSX.Element | null {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const capabilities = useCapabilities();
  const t = localization.account;

  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [name, setName] = useState("");
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadKeys = useCallback(async () => {
    try {
      const res = await client.apiKey.list();
      setKeys(Array.isArray(res?.apiKeys) ? res.apiKeys : []);
    } catch {
      setKeys([]);
    }
  }, [client]);

  useEffect(() => {
    if (capabilities.apiKey && typeof window !== "undefined") {
      void loadKeys();
    }
  }, [capabilities.apiKey, loadKeys]);

  if (!capabilities.apiKey) return null;

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const created = await client.apiKey.create({ name: name.trim() });
      setCreatedKey(created.key);
      setName("");
      await loadKeys();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(item: ApiKeyRecord) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.apiKey.update({ keyId: item.id, enabled: !item.enabled });
      await loadKeys();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(keyId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.apiKey.delete(keyId);
      await loadKeys();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-api-keys-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {t.apiKeysTitle}
        </CardTitle>
        <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
          {t.apiKeysHint}
        </CardDescription>
      </CardHeader>
      <CardContent className={slot("content")} style={{ ...panelBodyStyle, display: "grid", gap: "0.75rem" }}>
        {error && (
          <div role="alert" className={slot("error")} style={alertErrorStyle}>
            {error}
          </div>
        )}
        {createdKey && (
          <div role="status" className={slot("notice")} style={{ ...alertInfoStyle, display: "grid", gap: "0.375rem" }}>
            <div style={{ fontWeight: 600 }}>{t.createdKeyWarning}</div>
            <code style={{ fontFamily: "monospace", wordBreak: "break-all" }}>{createdKey}</code>
          </div>
        )}
        <form onSubmit={handleCreate} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <Input
            type="text"
            required
            placeholder={t.apiKeyNamePlaceholder}
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            className={slot("input")}
            style={inputStyle}
          />
          <Button
            type="submit"
            disabled={busy}
            className={cn(slot("primaryButton"), slot("button"))}
            style={{ ...primaryButtonStyle, width: "auto", whiteSpace: "nowrap" }}
          >
            {t.createApiKey}
          </Button>
        </form>
        {keys.length === 0 ? (
          <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>{t.noApiKeys}</p>
        ) : (
          keys.map((item) => (
            <div
              key={item.id}
              className={slot("row")}
              style={listItemRowStyle}
            >
              <div>
                <div style={{ fontWeight: 500 }}>
                  {item.name || item.id}{" "}
                  <Badge variant={item.enabled ? "secondary" : "outline"} className={slot("badge")}>
                    {item.enabled ? t.apiKeyEnabled : t.apiKeyDisabled}
                  </Badge>
                </div>
                {item.start && (
                  <div style={{ fontSize: "0.75rem", fontFamily: "monospace", color: "var(--muted-foreground, #5B677A)" }}>
                    {item.start}…
                  </div>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleToggle(item)}
                  style={compactOutlineButtonStyle}
                >
                  {t.toggleApiKey}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleDelete(item.id)}
                  style={{ ...compactOutlineButtonStyle, color: "var(--status-danger, #BE123C)" }}
                >
                  {localization.common.delete}
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
