import { useEffect, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { APP_HOST, APP_NAME } from "@/lib/app-config";

interface AuthShellProps {
  title: string;
  pageTitle?: string;
  subtitle?: string;
  icon?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * 统一用户端认证页外壳：提供 <main> 语义地标、动态文档标题与一致的居中卡片排版。
 */
export function AuthShell({
  title,
  pageTitle,
  subtitle = `统一身份 · ${APP_HOST}`,
  icon,
  footer,
  children,
}: AuthShellProps) {
  useEffect(() => {
    document.title = `${pageTitle ?? title} · ${APP_NAME}`;
  }, [pageTitle, title]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-8">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            {icon ?? <ShieldCheck className="size-5" aria-hidden="true" />}
          </div>
          <div>
            <h1 className="text-lg font-medium tracking-tight">{title}</h1>
            <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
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
