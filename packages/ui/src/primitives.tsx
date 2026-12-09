import React from "react";
import { AlertCircle, CheckCircle2, Clock, RefreshCw, ShieldCheck, X } from "lucide-react";
import { acquireBodyScrollLock, cn } from "./utils.ts";

export interface MetadataItem {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}

/**
 * 去胶囊化静态元数据行：使用清晰分隔符 `·` 呈现无边框文本信息。
 */
export function MetadataRow({
  items,
  className,
}: {
  items: MetadataItem[];
  className?: string;
}) {
  const visible = items.filter(
    (item) => item.value !== null && item.value !== undefined && item.value !== "",
  );
  if (visible.length === 0) return null;
  return (
    <div
      className={cn(
        "flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground",
        className,
      )}
    >
      {visible.map((item, idx) => (
        <React.Fragment key={`${item.label}-${idx}`}>
          {idx > 0 && (
            <span aria-hidden="true" className="text-border select-none">
              ·
            </span>
          )}
          <span className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-1">
            <span className="shrink-0">{item.label}</span>
            <span
              className={cn(
                "break-all text-foreground/90 font-medium",
                item.mono && "font-mono tabular-nums text-[11px]",
              )}
            >
              {item.value}
            </span>
          </span>
        </React.Fragment>
      ))}
    </div>
  );
}

export type StatusTone = "nominal" | "warning" | "danger" | "neutral";

/**
 * 语义状态文本指示器：始终以明确图标 + 文本传达状态，绝不采用彩色胶囊或仅靠色相区分。
 */
export function StatusText({
  tone,
  label,
  className,
}: {
  tone: StatusTone;
  label: string;
  className?: string;
}) {
  const toneClasses: Record<StatusTone, string> = {
    nominal: "text-[var(--status-success)]",
    warning: "text-[var(--status-warning)]",
    danger: "text-[var(--status-danger)]",
    neutral: "text-muted-foreground",
  };
  const Icon =
    tone === "nominal"
      ? CheckCircle2
      : tone === "danger"
        ? AlertCircle
        : tone === "warning"
          ? Clock
          : ShieldCheck;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0",
        toneClasses[tone],
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" stroke="currentColor" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

/**
 * 交互式分段筛选器：1px divide-x 紧贴式分段器，保持单行不折行。
 */
export function SegmentedTabs<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex divide-x divide-border overflow-hidden rounded-[6px] border border-border bg-card",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors duration-[160ms] ease-[var(--motion-ease)] whitespace-nowrap shrink-0 cursor-pointer",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <span>{opt.label}</span>
            {typeof opt.count === "number" && (
              <span className="font-mono tabular-nums text-[11px] opacity-75">{opt.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * L3 铭牌顶条：用于业务面板顶部，承载标题、状态徽标与右侧单行操作区。
 */
export function PanelHeader({
  title,
  description,
  status,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  status?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "bg-[var(--surface-header)] border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-3",
        className,
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h3 className="text-sm font-semibold text-foreground tracking-tight truncate">{title}</h3>
          {status}
        </div>
        {description && (
          <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/**
 * 1px hairlineGrid 容器：用 1px border 间隙取代嵌套圆角子卡片。
 */
export function HairlineGrid({
  columns = "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
  className,
  children,
}: {
  columns?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid gap-px bg-border overflow-hidden rounded-[8px] border border-border [&>*]:bg-card",
        columns,
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * 统一区块标题栏：扁平排版 + 1px 底部分割线 + 右侧单行操作区。
 */
export function SectionHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-4 border-b border-border",
        className,
      )}
    >
      <div className="space-y-1 min-w-0">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
        {description && (
          <p className="text-sm text-muted-foreground leading-relaxed">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/**
 * 统一数据状态面板：覆盖加载骨架、空状态引导与错误原地重试。
 */
export function StatePanel({
  mode,
  title,
  description,
  actionLabel,
  onAction,
  skeletonRows = 4,
}: {
  mode: "loading" | "empty" | "error";
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  skeletonRows?: number;
}) {
  if (mode === "loading") {
    return (
      <div className="space-y-2 py-4" aria-busy="true" aria-label="数据加载中">
        {Array.from({ length: skeletonRows }).map((_, idx) => (
          <div
            key={idx}
            className="h-10 w-full rounded-[6px] bg-muted/70 animate-pulse border border-border/50"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-[8px] border border-border bg-card px-6 py-10 text-center">
      {mode === "error" && (
        <AlertCircle className="size-5 text-destructive" aria-hidden="true" />
      )}
      <div className="space-y-1 max-w-md">
        <p className="text-sm font-semibold text-foreground">
          {title ?? (mode === "error" ? "数据加载失败" : "暂无记录")}
        </p>
        {description && (
          <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
        )}
      </div>
      {onAction && (
        <button
          type="button"
          onClick={onAction}
          className="inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-[6px] border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors duration-[160ms] whitespace-nowrap shrink-0 cursor-pointer"
        >
          {mode === "error" && <RefreshCw className="size-3.5" aria-hidden="true" />}
          <span>{actionLabel ?? (mode === "error" ? "重新加载" : "立即创建")}</span>
        </button>
      )}
    </div>
  );
}

/**
 * 通用轻量模态框原语：供双应用复用的聚焦确认框与二次验证框。
 */
const FOCUSABLE_SELECTOR =
  'input:not([disabled]), button:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

const openModalStack: symbol[] = [];

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const titleId = React.useId();
  const descId = React.useId();
  const dialogRef = React.useRef<HTMLDivElement | null>(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const modalToken = Symbol("modal");
    openModalStack.push(modalToken);
    const prevFocused = document.activeElement as HTMLElement | null;
    const releaseScrollLock = acquireBodyScrollLock();

    const container = dialogRef.current;
    if (container && !container.contains(document.activeElement)) {
      const firstInput = container.querySelector<HTMLElement>("input:not([disabled]), textarea:not([disabled])");
      const firstFocusable = firstInput ?? container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      firstFocusable?.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (openModalStack[openModalStack.length - 1] !== modalToken) return;
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        if (openModalStack[openModalStack.length - 1] !== modalToken) return;
        const nodes = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (nodes.length === 0) {
          e.preventDefault();
          return;
        }
        const first = nodes[0]!;
        const last = nodes[nodes.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      const idx = openModalStack.lastIndexOf(modalToken);
      if (idx !== -1) openModalStack.splice(idx, 1);
      document.removeEventListener("keydown", handleKeyDown);
      releaseScrollLock();
      prevFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md overflow-hidden rounded-[8px] border border-border bg-card text-card-foreground shadow-lg"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border bg-[var(--surface-header)] px-5 py-4">
          <div className="space-y-1">
            <h3 id={titleId} className="text-base font-semibold text-foreground">
              {title}
            </h3>
            {description && (
              <p id={descId} className="text-xs text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="rounded-[6px] p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors duration-[160ms] cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 共享高危操作 6 位 TOTP 二次验证弹窗。
 */
export function StepUpModal({
  open,
  reason,
  loading,
  error,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  reason?: string | null;
  loading?: boolean;
  error?: string | null;
  onSubmit: (code: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [code, setCode] = React.useState("");

  React.useEffect(() => {
    if (!open) setCode("");
  }, [open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.replace(/\s+/g, "");
    if (!cleaned) return;
    void onSubmit(cleaned);
  };

  return (
    <Modal
      open={open}
      title="高危操作二次验证（Step-Up）"
      description={
        reason || "请输入验证器应用生成的 6 位动态口令以继续此操作，通过后 5 分钟内有效。"
      }
      onClose={onCancel}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="stepup-totp-input" className="block text-xs font-medium text-foreground">
            6 位 TOTP 验证码
          </label>
          <input
            id="stepup-totp-input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="w-full rounded-[6px] border border-input bg-card px-3 py-2 text-center font-mono text-lg tracking-[0.28em] tabular-nums text-foreground transition-[color,border-color,box-shadow] duration-[160ms] focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring"
            autoFocus
          />
        </div>
        {error && (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="inline-flex min-h-10 sm:min-h-9 items-center justify-center rounded-[6px] border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-accent transition-colors duration-[160ms] whitespace-nowrap shrink-0 cursor-pointer"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={loading || code.trim().length < 6}
            className="inline-flex min-h-10 sm:min-h-9 items-center justify-center rounded-[6px] bg-primary px-4 py-2 text-xs font-medium text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:opacity-90 disabled:opacity-50 transition-opacity duration-[160ms] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? "验证中…" : "确认并继续"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
