import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Laptop, Moon, Search, Sun } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@idp/ui";
import { useTheme } from "@/components/theme-provider";

export interface CommandNavItem {
  id: string;
  label: string;
  description: string;
  keywords?: string;
}

interface CommandMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navItems: readonly CommandNavItem[];
  onSelectNav: (id: string) => void;
}

export function CommandMenu({ open, onOpenChange, navItems, onSelectNav }: CommandMenuProps) {
  const [query, setQuery] = useState("");
  const { setTheme } = useTheme();
  const selectingNavRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const normalized = query.trim().toLowerCase();

  const filteredNav = useMemo(
    () =>
      navItems.filter(
        (item) =>
          !normalized ||
          item.label.toLowerCase().includes(normalized) ||
          item.description.toLowerCase().includes(normalized) ||
          (item.keywords ?? "").toLowerCase().includes(normalized),
      ),
    [navItems, normalized],
  );

  const themeActions = useMemo(
    () =>
      [
        { key: "light" as const, label: "切换到浅色模式", icon: Sun, keywords: "light 浅色 亮色" },
        { key: "dark" as const, label: "切换到深色模式", icon: Moon, keywords: "dark 深色 暗色" },
        { key: "system" as const, label: "跟随系统主题", icon: Laptop, keywords: "system 系统 自动" },
      ].filter(
        (a) =>
          !normalized ||
          a.label.toLowerCase().includes(normalized) ||
          a.keywords.toLowerCase().includes(normalized),
      ),
    [normalized],
  );

  const hasResults = filteredNav.length > 0 || themeActions.length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-0 overflow-hidden p-0 sm:max-w-lg"
        onCloseAutoFocus={(e) => {
          if (selectingNavRef.current) {
            e.preventDefault();
            selectingNavRef.current = false;
            document.getElementById("main-content")?.focus();
          }
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>快捷命令面板</DialogTitle>
          <DialogDescription>搜索并快速跳转管理模块或切换界面主题</DialogDescription>
        </DialogHeader>
        <div className="flex items-center border-b border-border px-3 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
          <Search className="mr-2 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入模块名或操作，例如：租户、审计、深色…"
            aria-label="搜索命令或模块"
            className="h-11 border-0 px-0 shadow-none focus-visible:ring-0"
            autoFocus
          />
        </div>
        <div className="max-h-80 overflow-y-auto overscroll-contain p-2">
          {!hasResults ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              未找到匹配的模块或操作
            </div>
          ) : (
            <div className="space-y-3">
              {filteredNav.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                    导航模块
                  </div>
                  <div className="space-y-0.5">
                    {filteredNav.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          selectingNavRef.current = true;
                          onSelectNav(item.id);
                          onOpenChange(false);
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
                      >
                        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{item.label}</div>
                          <div className="truncate text-xs text-muted-foreground">
                            {item.description}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {themeActions.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                    外观主题
                  </div>
                  <div className="space-y-0.5">
                    {themeActions.map((act) => {
                      const Icon = act.icon;
                      return (
                        <button
                          key={act.key}
                          type="button"
                          onClick={() => {
                            setTheme(act.key);
                            onOpenChange(false);
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span>{act.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
