import { useEffect, type ReactNode } from "react";
import { BandAuthMark } from "@idp/ui";
import { useBranding } from "@/lib/branding";

interface AuthShellProps {
  title: string;
  pageTitle?: string;
  subtitle?: string | null;
  icon?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * 统一用户端认证页外壳：提供 L1 画布、<main> 语义地标、动态文档标题与白标/Band Auth 徽章渲染。
 */
export function AuthShell({
  title,
  pageTitle,
  subtitle,
  icon,
  footer,
  children,
}: AuthShellProps) {
  const branding = useBranding();
  const effectiveSubtitle = subtitle === undefined ? branding.subtitleHost : subtitle;

  useEffect(() => {
    const docBrand = branding.brandName;
    document.title = docBrand ? `${pageTitle ?? title} · ${docBrand}` : `${pageTitle ?? title}`;
  }, [branding.brandName, pageTitle, title]);

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-[420px] min-w-0 space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          {branding.logoUrl && !icon ? (
            <img
              src={branding.logoUrl}
              alt={branding.brandName}
              className="max-h-11 max-w-[200px] object-contain"
            />
          ) : icon ? (
            <div className="flex size-11 items-center justify-center rounded-[8px] border border-border bg-card text-primary">
              {icon}
            </div>
          ) : (
            <BandAuthMark size={44} />
          )}
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
            {effectiveSubtitle && (
              <p className="mt-1 text-xs text-muted-foreground">{effectiveSubtitle}</p>
            )}
          </div>
        </div>

        {children}

        {footer && (
          <div className="text-center text-xs text-muted-foreground">{footer}</div>
        )}
      </div>
    </main>
  );
}
