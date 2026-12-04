/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import type { ApiKeyRecord } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@idp/ui";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  cardStyle,
  inputStyle,
  outlineButtonStyle,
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
      setError(errObj.message || localization.common.unknownError);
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
      setError(errObj.message || localization.common.unknownError);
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
      setError(errObj.message || localization.common.unknownError);
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-api-keys-card="" className={slot("card", className)} style={{ ...cardStyle, maxWidth: "100%" }}>
      <CardHeader className={slot("header")} style={{ marginBottom: "0.75rem" }}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {t.apiKeysTitle}
        </CardTitle>
        <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
          {t.apiKeysHint}
        </CardDescription>
      </CardHeader>
      <CardContent className={slot("content")} style={{ display: "grid", gap: "0.75rem" }}>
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
        <form onSubmit={handleCreate} style={{ display: "flex", gap: "0.5rem" }}>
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
          <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--idp-muted)" }}>{t.noApiKeys}</p>
        ) : (
          keys.map((item) => (
            <div
              key={item.id}
              className={slot("row")}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.5rem",
                padding: "0.5rem",
                border: "1px solid var(--idp-border, #e2e8f0)",
                borderRadius: "var(--idp-radius, 0.5rem)",
                fontSize: "0.8125rem",
              }}
            >
              <div>
                <div style={{ fontWeight: 500 }}>
                  {item.name || item.id}{" "}
                  <Badge variant={item.enabled ? "secondary" : "outline"} className={slot("badge")}>
                    {item.enabled ? t.apiKeyEnabled : t.apiKeyDisabled}
                  </Badge>
                </div>
                {item.start && (
                  <div style={{ fontSize: "0.75rem", fontFamily: "monospace", color: "var(--idp-muted)" }}>
                    {item.start}…
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: "0.375rem" }}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleToggle(item)}
                  style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.5rem" }}
                >
                  {t.toggleApiKey}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleDelete(item.id)}
                  style={{ ...outlineButtonStyle, width: "auto", padding: "0.25rem 0.5rem", color: "#b91c1c" }}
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
