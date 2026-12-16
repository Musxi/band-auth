import { isSafeNavigateUrl } from "./safe-navigate.ts";

/** 仅提取前端分流所需的账号中心 UI 字段（与 BrandingResponseDto 结构兼容） */
export interface AccountUiBrandingLike {
  accountUiMode?: string | null;
  customAccountUrl?: string | null;
  ui?: {
    accountMode?: string | null;
    customAccountUrl?: string | null;
  } | null;
}

const PRESERVED_ACCOUNT_PARAMS = ["client_id", "return_to", "redirect", "oauth_query"] as const;

/**
 * 解析自定义账号中心目标地址：仅当 accountUiMode=custom 且配置了安全合法的 customAccountUrl 时返回。
 * hosted / embedded 模式不跳转，仍由托管 `/account` 兜底。
 */
export function resolveCustomAccountTarget(
  branding: AccountUiBrandingLike | null | undefined,
): string | null {
  if (!branding) return null;
  const mode = branding.accountUiMode ?? branding.ui?.accountMode ?? "hosted";
  if (mode !== "custom") return null;
  const raw = (branding.customAccountUrl ?? branding.ui?.customAccountUrl ?? "").trim();
  if (!raw || !isSafeNavigateUrl(raw)) return null;
  return raw;
}

/**
 * 构造自定义账号中心跳转 URL：保留当前托管页的 client_id / return_to / redirect / oauth_query 与 hash，
 * 目标已显式携带的同名参数不被覆盖；若最终目标与当前页面完全一致则返回 null（防 302/跳转死循环）。
 */
export function buildCustomAccountRedirectUrl(
  target: string | null | undefined,
  currentHref?: string | null,
): string | null {
  if (!target) return null;
  const trimmed = target.trim();
  if (!trimmed || !isSafeNavigateUrl(trimmed)) return null;
  if (!currentHref) return trimmed;

  let current: URL;
  try {
    current = new URL(currentHref);
  } catch {
    return trimmed;
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(trimmed, current.origin);
  } catch {
    return null;
  }

  for (const key of PRESERVED_ACCOUNT_PARAMS) {
    if (targetUrl.searchParams.has(key)) continue;
    const value = current.searchParams.get(key);
    if (value) targetUrl.searchParams.set(key, value);
  }
  if (!targetUrl.hash && current.hash) {
    targetUrl.hash = current.hash;
  }

  if (
    targetUrl.origin === current.origin &&
    targetUrl.pathname === current.pathname &&
    targetUrl.search === current.search &&
    targetUrl.hash === current.hash
  ) {
    return null;
  }
  return targetUrl.toString();
}
