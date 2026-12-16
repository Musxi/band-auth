/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type JSX } from "react";
import type { SessionRecord } from "@band-auth/js";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@idp/ui/atoms";
import { useBandAuth } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage, resolveLocalizedError } from "../i18n.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  compactOutlineButtonStyle,
  listItemRowStyle,
  panelBodyStyle,
  panelCardStyle,
  panelHeaderStyle,
} from "../styles.js";

export interface SessionsCardProps {
  sessions: SessionRecord[];
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 活跃设备会话卡片：展示在线设备并支持撤销单个会话或下线其他设备。
 */
export function SessionsCard({
  sessions,
  onUpdate,
  onError,
  className,
  classNames,
}: SessionsCardProps): JSX.Element {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const t = localization.userProfile;

  const [busyId, setBusyId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleRevoke(item: SessionRecord) {
    setBusyId(item.id);
    setStatus(null);
    try {
      if (item.token) {
        await client.revokeSession({ token: item.token });
      } else {
        await client.revokeSession({ sessionId: item.id });
      }
      setStatus({ type: "success", text: t.sessionRevoked });
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, t.sessionRevokeFailed) });
      onError?.(errObj);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevokeOthers() {
    setBusyId("__others__");
    setStatus(null);
    try {
      await client.revokeOtherSessions();
      setStatus({ type: "success", text: t.othersRevoked });
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setStatus({ type: "error", text: resolveLocalizedError(err, localization, t.othersRevokeFailed) });
      onError?.(errObj);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card data-band-auth-sessions-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
            {formatMessage(t.activeSessionsTitle, { count: sessions.length })}
          </CardTitle>
          {sessions.length > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busyId === "__others__"}
              onClick={() => void handleRevokeOthers()}
              className={cn(slot("outlineButton"), slot("button"))}
              style={compactOutlineButtonStyle}
            >
              {t.revokeOthers}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className={slot("content")} style={{ ...panelBodyStyle, display: "grid", gap: "0.5rem" }}>
        {status && (
          <div
            role={status.type === "error" ? "alert" : "status"}
            className={slot(status.type === "error" ? "error" : "notice")}
            style={status.type === "error" ? alertErrorStyle : alertInfoStyle}
          >
            {status.text}
          </div>
        )}
        {sessions.length === 0 ? (
          <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
            {t.noSessions}
          </p>
        ) : (
          sessions.map((item) => (
            <div
              key={item.id}
              className={slot("row")}
              style={listItemRowStyle}
            >
              <span>
                {item.ipAddress || t.unknownIp}
                {item.isCurrent ? t.currentSessionBadge : ""}
              </span>
              {!item.isCurrent && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busyId === item.id}
                  onClick={() => void handleRevoke(item)}
                  className={cn(slot("outlineButton"), slot("button"))}
                  style={compactOutlineButtonStyle}
                >
                  {busyId === item.id ? t.revoking : t.revoke}
                </Button>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
