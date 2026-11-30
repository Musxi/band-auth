import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ShieldCheck } from "lucide-react";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { safeNavigate } from "@/lib/safe-navigate";

interface SessionPayload {
  user?: {
    id: string;
    name?: string;
    email?: string;
  };
}

export default function HomePage() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<SessionPayload["user"] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`${getAuthBaseUrl()}/get-session`, { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) return null;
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
    <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <ShieldCheck className="size-5" />
          </div>
          <div>
            <h1 className="text-lg font-medium tracking-tight">Zeph Auth</h1>
            <p className="mt-1 text-xs text-muted-foreground">统一身份 · auth.api.band</p>
          </div>
        </div>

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
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={busy}
                  onClick={handleSignOut}
                >
                  {busy ? "退出中…" : "退出登录"}
                </Button>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">当前未登录统一身份账号。</p>
                <Button className="w-full" onClick={() => safeNavigate("/login")}>
                  前往登录
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
