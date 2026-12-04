// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, Input, Label, Modal, StatusText, StepUpModal } from "@idp/ui";
import { useBandAuth, useCapabilities } from "../auth-context.js";
import {
  resolveSlotClassName,
  type BandAuthClassNameSlot,
  type BandAuthClassNames,
} from "../class-names.js";
import { useAdminLocalization } from "./admin-i18n.js";
import type { AdminComponentBaseProps } from "./admin-types.js";
import {
  isStepUpRequiredError,
  mapAdminErrorMessage,
  useAdminClient,
  type BandAuthAdminClient,
} from "./widget-client.js";

export interface UseAdminEnvOptions extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
}

export function useAdminEnv(props: UseAdminEnvOptions) {
  const { client, transport, locale, classNames: providerClassNames } = useBandAuth();
  const capabilities = useCapabilities();
  const adminClient = useAdminClient(props.transport, props.adminClient);
  const t = useAdminLocalization(props.localization);

  const slot = useCallback(
    (key: BandAuthClassNameSlot, base?: string) =>
      resolveSlotClassName(key, base, providerClassNames, props.classNames),
    [providerClassNames, props.classNames],
  );

  const formatErr = useCallback(
    (err: unknown) => mapAdminErrorMessage(err, locale),
    [locale],
  );

  return {
    client,
    transport: props.transport ?? transport,
    adminClient,
    isConsole: adminClient.transportKind === "console",
    isWidget: adminClient.transportKind === "widget",
    readOnly: Boolean(props.readOnly),
    locale,
    capabilities,
    t,
    slot,
    formatErr,
  };
}

/** 通用输入防抖 Hook，避免高频搜索输入触发连续网络请求。 */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function AdminNoticeBanner({
  error,
  notice,
}: {
  error?: string | null;
  notice?: string | null;
}) {
  if (!error && !notice) return null;
  return (
    <div className="ba:flex ba:flex-col ba:gap-2">
      {error && (
        <div
          role="alert"
          className="ba:rounded-md ba:border ba:border-destructive/40 ba:bg-destructive/10 ba:px-3.5 ba:py-2.5 ba:text-xs ba:text-destructive"
        >
          <StatusText tone="danger" label={error} />
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="ba:rounded-md ba:border ba:border-border ba:bg-muted/50 ba:px-3.5 ba:py-2.5 ba:text-xs ba:text-foreground"
        >
          <StatusText tone="nominal" label={notice} />
        </div>
      )}
    </div>
  );
}

export function AdminPaginationBar({
  page,
  pageSize,
  total,
  hasMore,
  prevLabel,
  nextLabel,
  onPrev,
  onNext,
}: {
  page: number;
  pageSize: number;
  total?: number;
  hasMore?: boolean;
  prevLabel: string;
  nextLabel: string;
  onPrev: () => void;
  onNext: () => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = total !== undefined ? Math.min(page * pageSize, total) : page * pageSize;
  const canNext = hasMore !== undefined ? hasMore : total !== undefined && page * pageSize < total;
  if (page <= 1 && !canNext) return null;

  return (
    <div className="ba:flex ba:items-center ba:justify-between ba:gap-2 ba:border-t ba:border-border ba:pt-3 ba:text-xs ba:text-muted-foreground">
      <span className="ba:font-mono ba:tabular-nums">
        {total !== undefined ? `${from}–${to} / ${total}` : `#${page}`}
      </span>
      <div className="ba:flex ba:items-center ba:gap-2">
        <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={onPrev}>
          {prevLabel}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={!canNext} onClick={onNext}>
          {nextLabel}
        </Button>
      </div>
    </div>
  );
}

export function AdminConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = true,
  requireMatch,
  matchHint,
  loading = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  requireMatch?: string;
  matchHint?: string;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const matchOk = !requireMatch || typed.trim() === requireMatch;

  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);

  return (
    <Modal
      open={open}
      title={title}
      description={description}
      onClose={() => {
        setTyped("");
        onCancel();
      }}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => {
              setTyped("");
              onCancel();
            }}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            size="sm"
            disabled={loading || !matchOk}
            onClick={() => {
              void Promise.resolve(onConfirm()).then(
                () => setTyped(""),
                () => {},
              );
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="ba:space-y-3">
        {children}
        {requireMatch && (
          <div className="ba:space-y-1.5">
            <Label className="ba:text-xs">{matchHint}</Label>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={requireMatch}
              disabled={loading}
            />
          </div>
        )}
      </div>
    </Modal>
  );
}

/**
 * 封装需要 Step-Up（6 位 TOTP）的高危操作执行器：
 * 首次直接请求；若服务端返回 `step_up_required` 则自动弹出 StepUpModal，输入后携带 `totpCode` 重试。
 */
export function useStepUpRunner(locale: "zh-CN" | "en-US" = "zh-CN") {
  const [pendingTask, setPendingTask] = useState<{
    reason?: string;
    run: (totpCode?: string) => Promise<void>;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const [stepUpBusy, setStepUpBusy] = useState(false);
  const [stepUpError, setStepUpError] = useState<string | null>(null);

  const runWithStepUp = useCallback(
    async (task: (totpCode?: string) => Promise<void>, reason?: string): Promise<boolean> => {
      try {
        await task(undefined);
        return true;
      } catch (err) {
        if (isStepUpRequiredError(err)) {
          setStepUpError(null);
          return new Promise<boolean>((resolve) => {
            setPendingTask((prev) => {
              prev?.resolve(false);
              return { reason, run: task, resolve };
            });
          });
        }
        throw err;
      }
    },
    [],
  );

  const stepUpElement = (
    <StepUpModal
      open={Boolean(pendingTask)}
      reason={pendingTask?.reason}
      loading={stepUpBusy}
      error={stepUpError}
      onCancel={() => {
        const resolver = pendingTask?.resolve;
        setPendingTask(null);
        setStepUpError(null);
        resolver?.(false);
      }}
      onSubmit={async (code) => {
        if (!pendingTask || stepUpBusy) return;
        setStepUpBusy(true);
        setStepUpError(null);
        try {
          await pendingTask.run(code);
          const resolver = pendingTask.resolve;
          setPendingTask(null);
          resolver(true);
        } catch (err) {
          setStepUpError(mapAdminErrorMessage(err, locale));
        } finally {
          setStepUpBusy(false);
        }
      }}
    />
  );

  return { runWithStepUp, stepUpElement };
}

export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export type { BandAuthClassNames };
