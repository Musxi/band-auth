import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Users } from "lucide-react";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { safeNavigate } from "@/lib/safe-navigate";

interface DeviceSession {
  session: { id: string; token: string };
  user: { id: string; name?: string; email?: string; image?: string };
}

/**
 * prompt=select_account 的账号选择页（FR-B52）。
 * 流程：列设备会话 → set-active 切换账号 → oauth2/continue({selected:true}) 回到授权。
 * 与 ConsentPage 共用同一套 Card / Button 语言，不引入新视觉风格。
 */
export default function SelectAccountPage() {
  const oauthQuery = useMemo(() => window.location.search.replace(/^\?/, ""), []);
  const [sessions, setSessions] = useState<DeviceSession[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`${getAuthBaseUrl()}/multi-session/list-device-sessions`, {
      credentials: "include",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as DeviceSession[];
      })
      .then((data) => {
        if (alive) setSessions(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (alive) setError("无法获取已登录账号，请重新登录后再试");
      });
    return () => {
      alive = false;
    };
  }, []);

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
    <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Users className="size-5" />
          </div>
          <div>
            <h1 className="text-lg font-medium tracking-tight">选择账号</h1>
            <p className="mt-1 text-xs text-muted-foreground">统一身份 · auth.api.band</p>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-2">
            <p className="text-xs text-muted-foreground">请选择用于登录此网站的账号</p>
          </CardHeader>
          <CardContent className="space-y-2">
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
              <div
                role="alert"
                aria-live="polite"
                className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <Button
              variant="ghost"
              className="w-full"
              onClick={() => safeNavigate(`/login${window.location.search}`)}
            >
              使用其他账号
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
