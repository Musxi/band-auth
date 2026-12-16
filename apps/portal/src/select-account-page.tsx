import { useCallback, useEffect, useMemo, useState } from "react";
import type { SessionPayload } from "@band-auth/js";
import { AccountSwitcher, useBandAuth } from "@band-auth/react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { AlertCircle } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalI18n } from "@/lib/use-portal-i18n";

/**
 * prompt=select_account 账号选择页（FR-B52）：
 * 复用 @band-auth/react 的 multiSession 能力（client.listDeviceSessions / setActiveSession / continueOAuthAuthorization）。
 */
export default function SelectAccountPage() {
  const { client } = useBandAuth();
  const { t } = usePortalI18n();
  const oauthQuery = useMemo(() => window.location.search.replace(/^\?/, ""), []);
  const [sessions, setSessions] = useState<SessionPayload[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await client.listDeviceSessions();
      setSessions(Array.isArray(list) ? list : []);
    } catch {
      setError(t.selectAccount.loadError);
    } finally {
      setLoading(false);
    }
  }, [client, t.selectAccount.loadError]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  async function selectAccount(item: SessionPayload) {
    const token = item.session?.token;
    const id = item.session?.id ?? token;
    if (busy || !token) return;
    setBusy(id ?? token);
    setError("");
    try {
      await client.setActiveSession({ sessionToken: token });
      const continued = await client.continueOAuthAuthorization(oauthQuery);
      const nextUrl = continued.url ?? continued.uri;
      if (!nextUrl || !safeNavigate(nextUrl)) {
        throw new Error("continue failed");
      }
    } catch {
      setError(t.selectAccount.selectError);
      setBusy(null);
    }
  }

  const loginUrl = `${withPortalPrefix(PORTAL_ROUTES.login)}${window.location.search}`;

  return (
    <AuthShell title={t.selectAccount.title}>
      <Card>
        <CardHeader className="pb-2">
          <p className="text-xs text-muted-foreground">{t.selectAccount.description}</p>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p className="py-2 text-center text-xs text-muted-foreground">{t.selectAccount.loading}</p>
          ) : (
            <>
              {sessions.map((item) => {
                const sid = item.session?.id ?? item.session?.token ?? item.user?.id ?? "";
                return (
                  <Button
                    key={sid}
                    variant="outline"
                    className="w-full justify-start"
                    disabled={busy !== null}
                    onClick={() => void selectAccount(item)}
                  >
                    <span className="flex min-w-0 flex-col items-start text-left">
                      <span className="truncate text-sm">
                        {item.user?.name || item.user?.email || t.selectAccount.unnamed}
                      </span>
                      {item.user?.email && item.user?.name && (
                        <span className="truncate text-xs text-muted-foreground">
                          {item.user.email}
                        </span>
                      )}
                    </span>
                  </Button>
                );
              })}

              {sessions.length === 0 && !error && (
                <p className="py-2 text-center text-xs text-muted-foreground">
                  {t.selectAccount.empty}
                </p>
              )}

              {error && (
                <div className="space-y-2">
                  <div
                    role="alert"
                    aria-live="polite"
                    className="flex items-start gap-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2 text-xs text-[var(--status-danger)]"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="min-h-11 w-full sm:min-h-8"
                    onClick={() => void loadSessions()}
                  >
                    {t.selectAccount.reload}
                  </Button>
                </div>
              )}

              {!oauthQuery && sessions.length > 0 && (
                <AccountSwitcher addAccountUrl={loginUrl} />
              )}
            </>
          )}

          <Button
            variant="outline"
            className="min-h-11 w-full sm:min-h-9"
            onClick={() => safeNavigate(loginUrl)}
          >
            {t.selectAccount.useAnother}
          </Button>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
