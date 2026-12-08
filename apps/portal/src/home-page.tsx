import { useEffect } from "react";
import { useSession } from "@band-auth/react";
import { PortalBrandLoader } from "@/components/portal-brand-loader";
import { resolveAuthenticatedLandingUrl } from "@/lib/admin-access";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";

/**
 * 门户根入口分流页：
 * 未登录直接跳转登录页；已登录静默核验角色后直达管理控制台（管理员）或账号自助中心（普通用户）。
 */
export default function HomePage() {
  const branding = useBranding();
  const { loaded, isAuthenticated } = useSession();

  useEffect(() => {
    if (!loaded) return;
    if (!isAuthenticated) {
      const search = typeof window !== "undefined" ? window.location.search : "";
      window.location.replace(`${withPortalPrefix(PORTAL_ROUTES.login)}${search}`);
      return;
    }
    if (!branding.loaded) return;

    let cancelled = false;
    void (async () => {
      const target = await resolveAuthenticatedLandingUrl(branding.hidePlatformBrand);
      if (!cancelled) {
        window.location.replace(target);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loaded, isAuthenticated, branding.loaded, branding.hidePlatformBrand]);

  return (
    <main className="min-h-svh bg-background">
      <PortalBrandLoader />
    </main>
  );
}
