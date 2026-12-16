import { useState, type JSX } from "react";
import type { AccountAuthorizedSite } from "@band-auth/js";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@idp/ui/atoms";
import { useBandAuth } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { formatMessage, resolveLocalizedError } from "../i18n.js";
import {
  alertErrorStyle,
  compactOutlineButtonStyle,
  listItemRowStyle,
  panelBodyStyle,
  panelCardStyle,
  panelHeaderStyle,
} from "../styles.js";

export interface AuthorizedAppsCardProps {
  sites: AccountAuthorizedSite[];
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 已授权第三方应用站点卡片：查看授权列表并一键撤销授权。
 */
export function AuthorizedAppsCard({
  sites,
  onUpdate,
  onError,
  className,
  classNames,
}: AuthorizedAppsCardProps): JSX.Element {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const t = localization.account;
  const [busySiteId, setBusySiteId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const slot = (nameKey: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(nameKey, base, providerClassNames, classNames);

  async function handleRevoke(siteId: string) {
    if (busySiteId) return;
    setBusySiteId(siteId);
    setError("");
    try {
      await client.revokeAuthorizedSite(siteId);
      await onUpdate?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      onError?.(errObj);
    } finally {
      setBusySiteId(null);
    }
  }

  return (
    <Card data-band-auth-authorized-apps-card="" className={slot("card", className)} style={panelCardStyle}>
      <CardHeader className={slot("header")} style={panelHeaderStyle}>
        <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600 }}>
          {formatMessage(t.authorizedAppsTitle, { count: sites.length })}
        </CardTitle>
      </CardHeader>
      <CardContent className={slot("content")} style={{ ...panelBodyStyle, display: "grid", gap: "0.5rem" }}>
        {error && (
          <div role="alert" className={slot("error")} style={alertErrorStyle}>
            {error}
          </div>
        )}
        {sites.length === 0 ? (
          <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
            {t.noAuthorizedApps}
          </p>
        ) : (
          sites.map((site) => (
            <div
              key={site.siteId}
              className={slot("row")}
              style={listItemRowStyle}
            >
              <div>
                <div style={{ fontWeight: 500 }}>{site.displayName}</div>
                <div style={{ fontSize: "0.75rem", color: "var(--muted-foreground, #5B677A)" }}>
                  {site.domain || site.clientId}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busySiteId === site.siteId}
                onClick={() => void handleRevoke(site.siteId)}
                className={cn(slot("outlineButton"), slot("button"))}
                style={compactOutlineButtonStyle}
              >
                {t.revokeGrant}
              </Button>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
