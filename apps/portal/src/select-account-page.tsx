import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { Users } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

interface DeviceSession {
  session: { id: string; token: string };
  user: { id: string; name?: string; email?: string; image?: string };
}

/**
 * prompt=select_account 的账号选择页（FR-B52）。
 */
export default function SelectAccountPage() {
  const oauthQuery = useMemo(() => window.location.search.replace(/^\?/, ""), []);
  const [sessions, setSessions] = useState<DeviceSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const loadSessions = useCallback(() => {
    let alive = true;
    setLoading(true);
    setError("");
    fetch(`${getAuthBaseUrl()}/multi-session/list-device-sessions`, {
      credentials: "include",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const ct = response.headers.get("Content-Type") ?? "";
        if (!ct.includes("application/json")) throw new Error("NOT_JSON");
        return (await response.json()) as DeviceSession[];
      })
      .then((data) => {
        if (alive) {
          setSessions(Array.isArray(data) ? data : []);
          setLoading(false);
        }
      })
      .catch(() => {
        if (alive) {
          setError("无法获取已登录账号，请检查网络或重新登录");
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => loadSessions(), [loadSessions]);

  async function selectAccount(session: DeviceSession) {
    if (busy || !session.session?.token) return;
    setBusy(session.session.id);
    setError("");
    try {
      const headers = { "Content-Type": "application/json" };
      const active = await fetch(`${getAuthBaseUrl()}/multi-session/set-active`, {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({ sessionToken: session.session.token }),
      });
      if (!active.ok) throw new Error("set-active failed");

      const continued = await fetch(`${getAuthBaseUrl()}/oauth2/continue`, {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({ selected: true, oauth_query: oauthQuery }),
      });
      const payload = (await continued.json().catch(() => null)) as
        | { redirect?: boolean; url?: string }
        | null;
      if (!continued.ok || !payload?.url || !safeNavigate(payload.url)) {
        throw new Error("continue failed");
      }
    } catch {
      setError("选择账号失败，请重试或使用其他账号登录");
      setBusy(null);
    }
  }

  return (
    <AuthShell
      title="选择账号"
      icon={<Users className="size-5" aria-hidden="true" />}
    >
      <Card>
        <CardHeader className="pb-2">
          <p className="text-xs text-muted-foreground">请选择用于登录此网站的账号</p>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p className="py-2 text-center text-xs text-muted-foreground">
              正在获取已登录账号…
            </p>
          ) : (
            <>
              {sessions.map((item) => (
                <Button
                  key={item.session.id}
                  variant="outline"
                  className="w-full justify-start"
                  disabled={busy !== null}
                  onClick={() => selectAccount(item)}
                >
                  <span className="flex min-w-0 flex-col items-start text-left">
                    <span className="truncate text-sm">
                      {item.user.name || item.user.email || "未命名账号"}
                    </span>
                    {item.user.email && item.user.name && (
                      <span className="truncate text-xs text-muted-foreground">
                        {item.user.email}
                      </span>
                    )}
                  </span>
                </Button>
              ))}

              {sessions.length === 0 && !error && (
                <p className="py-2 text-center text-xs text-muted-foreground">
                  当前没有已登录账号
                </p>
              )}

              {error && (
                <div className="space-y-2">
                  <div
                    role="alert"
                    aria-live="polite"
                    className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                  >
                    {error}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    onClick={loadSessions}
                  >
                    重新加载
                  </Button>
                </div>
              )}
            </>
          )}

          <Button
            variant="outline"
            className="w-full"
            onClick={() => safeNavigate(`${withPortalPrefix(PORTAL_ROUTES.login)}${window.location.search}`)}
          >
            使用其他账号
          </Button>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
