import { useEffect, type ReactNode } from "react";
import { PortalBrandBadge, useBranding } from "@/lib/branding";

interface AuthShellProps {
  presentation?: ReturnType<typeof import("@band-auth/js").resolveLoginPresentation>;
  onLogo?: (url: string) => void;
  title: string;
  pageTitle?: string;
  subtitle?: string | null;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * 统一用户端认证页外壳：提供 L1 画布、<main> 语义地标、动态文档标题与白标/Band Auth 徽章渲染。
 */
export function AuthShell({
  presentation, onLogo, title,
  pageTitle,
  subtitle,
  footer,
  children,
}: AuthShellProps) {
  const branding = useBranding();
  const effectiveSubtitle = subtitle === undefined ? branding.subtitleHost : subtitle;

  useEffect(() => {
    const docBrand = branding.brandName;
    document.title = presentation?.hostedDocumentTitle ?? (docBrand ? `${pageTitle ?? title} · ${docBrand}` : `${pageTitle ?? title}`);
  }, [presentation?.hostedDocumentTitle, branding.brandName, pageTitle, title]);

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-[420px] min-w-0 space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <PortalBrandBadge size={44} onLogo={onLogo} alt={presentation?.logoAlt} />
          {presentation?.brandLine && <span>{presentation.brandLine}</span>}
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
            {effectiveSubtitle && (
              <p className="mt-1 text-xs text-muted-foreground">{effectiveSubtitle}</p>
            )}
            {presentation?.destination && <p className="mt-1 text-sm">{presentation.destination}</p>}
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
