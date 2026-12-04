import { useEffect, useState } from "react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { AuthShell } from "@/components/auth-shell";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

interface SessionPayload {
  user?: {
    id: string;
    name?: string;
    email?: string;
  };
}

export default function HomePage() {
  const branding = useBranding();
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<SessionPayload["user"] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`${getAuthBaseUrl()}/get-session`, { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) return null;
        const ct = response.headers.get("Content-Type") ?? "";
        if (!ct.includes("application/json")) return null;
        return (await response.json().catch(() => null)) as SessionPayload | null;
      })
      .then((data) => {
        if (alive) {
          setUser(data?.user ?? null);
          setLoading(false);
        }
      })
      .catch(() => {
        if (alive) {
          setUser(null);
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  async function handleSignOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch(`${getAuthBaseUrl()}/sign-out`, {
        method: "POST",
        credentials: "include",
      });
      setUser(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title={branding.brandName} pageTitle="账号状态">
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">账号状态</div>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <p className="text-xs text-muted-foreground">正在检查登录状态…</p>
          ) : user ? (
            <>
              <div className="space-y-1 text-sm">
                <div className="font-medium">{user.name || "已登录用户"}</div>
                {user.email && (
                  <div className="text-xs text-muted-foreground">{user.email}</div>
                )}
              </div>
              <div className="space-y-2">
                <Button className="w-full" onClick={() => safeNavigate(withPortalPrefix(PORTAL_ROUTES.account))}>
                  进入账号自助中心
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={busy}
                  onClick={handleSignOut}
                >
                  {busy ? "退出中…" : "退出登录"}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">当前未登录 {branding.brandName} 账号。</p>
              <Button className="w-full" onClick={() => safeNavigate(withPortalPrefix(PORTAL_ROUTES.login))}>
                前往登录
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}
