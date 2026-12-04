import { useEffect, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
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
 * 统一用户端认证页外壳：提供 <main> 语义地标、动态文档标题与白标主题/Logo 渲染。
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
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-8">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          {branding.logoUrl && !icon ? (
            <img
              src={branding.logoUrl}
              alt={branding.brandName}
              className="max-h-10 max-w-[180px] object-contain"
            />
          ) : (
            <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
              {icon ?? <ShieldCheck className="size-5" aria-hidden="true" />}
            </div>
          )}
          <div>
            <h1 className="text-lg font-medium tracking-tight">{title}</h1>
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
