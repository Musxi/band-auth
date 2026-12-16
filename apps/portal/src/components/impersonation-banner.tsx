import { useState } from "react";
import { AlertTriangle, LogOut } from "lucide-react";
import { useBandAuth } from "@band-auth/react";
import { resolveAdminTargetUrl } from "@idp/contracts";
import { Button } from "@idp/ui";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { formatPortalMessage } from "@/lib/portal-i18n";
import { PORTAL_ROUTES } from "@/lib/routes";
import { usePortalI18n } from "@/lib/use-portal-i18n";

export function ImpersonationBanner() {
  const { session: authPayload, user } = useBandAuth();
  const { t } = usePortalI18n();
  const [stopping, setStopping] = useState(false);

  const rawImpBy =
    authPayload?.session?.impersonatedBy || authPayload?.extensions?.impersonatedBy || null;
  const impersonatedBy =
    typeof rawImpBy === "string" && rawImpBy.trim() ? rawImpBy.trim() : null;

  if (!impersonatedBy) return null;

  async function handleStop() {
    if (stopping) return;
    setStopping(true);
    try {
      const res = await fetch(`${getAuthBaseUrl()}/platform/admin/stop-impersonating`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          restoredAdminSession?: boolean;
        } | null;
        if (data?.restoredAdminSession) {
          const adminUiOrigin =
            String(import.meta.env?.VITE_ADMIN_UI_ORIGIN ?? "").trim() || getAuthBaseUrl();
          const target = resolveAdminTargetUrl("/users", {
            adminUiOrigin,
            adminBase: PORTAL_ROUTES.adminBase,
            currentOrigin: typeof window !== "undefined" ? window.location.origin : undefined,
          });
          window.location.assign(target);
          return;
        }
      }
      window.location.reload();
    } finally {
      setStopping(false);
    }
  }

  return (
    <div
      role="status"
      data-testid="impersonation-banner"
      className="sticky top-0 z-50 w-full border-b border-destructive/40 bg-destructive px-4 py-2 text-destructive-foreground shadow-sm"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 max-w-full items-center gap-2 font-medium">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-all">
            {t.impersonation.prefix}
            <code className="mx-1 break-all rounded bg-black/20 px-1 py-0.5 font-mono">
              {impersonatedBy}
            </code>
            {user?.email
              ? formatPortalMessage(t.impersonation.userSuffix, { email: user.email })
              : ""}
            {t.impersonation.suffix}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={stopping}
          onClick={() => void handleStop()}
          className="h-7 shrink-0 text-xs"
        >
          <LogOut className="mr-1 size-3.5" aria-hidden="true" />
          {stopping ? t.impersonation.stopping : t.impersonation.stopAndRestore}
        </Button>
      </div>
    </div>
  );
}
