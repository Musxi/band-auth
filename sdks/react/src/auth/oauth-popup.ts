import { broadcastAuthLifecycleEvent } from "../lifecycle-channel.js";
import { sanitizeNavigationUrl } from "../safe-url.js";

export const OAUTH_POPUP_QUERY_PARAM = "ba_popup";
export const OAUTH_POPUP_WINDOW_NAME = "band-auth-oauth";
export const OAUTH_POPUP_FEATURES = "popup=yes,width=520,height=680";

function normalizeBffBasePath(raw?: string): string {
  const trimmed = raw?.trim().replace(/\/+$/u, "") ?? "";
  if (!trimmed) return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * 构造弹窗保草稿模式下的 OAuth/SSO 回调地址：
 * - 优先使用同源 `${origin}${bffBasePath}/start?return_to=...` 走顶层导航，兼容跨根域 `SameSite=Lax`；
 * - 未配置 BFF 时回退同源带 `?ba_popup=1` 的路径。
 */
export function buildPopupOAuthCallbackUrl(options: {
  callbackURL?: string;
  bffBasePath?: string;
}): string {
  if (typeof window === "undefined") {
    return options.callbackURL || "/";
  }
  const currentOrigin = window.location.origin;
  let targetUrl: URL;
  try {
    const candidate = options.callbackURL
      ? new URL(options.callbackURL, currentOrigin)
      : new URL(window.location.href);
    targetUrl = candidate.origin === currentOrigin ? candidate : new URL(window.location.href);
  } catch {
    targetUrl = new URL(window.location.href);
  }
  targetUrl.searchParams.set(OAUTH_POPUP_QUERY_PARAM, "1");

  const normBff = normalizeBffBasePath(options.bffBasePath);
  if (normBff) {
    const returnTo = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`;
    return `${currentOrigin}${normBff}/start?return_to=${encodeURIComponent(returnTo)}`;
  }
  return targetUrl.toString();
}

/** 在用户点击同步调用栈首行打开空白弹窗，被拦截时抛出明确提示而非静默整页跳转 */
export function openOAuthPopupWindow(blockedMessage: string): Window {
  if (typeof window === "undefined" || typeof window.open !== "function") {
    throw new Error(blockedMessage);
  }
  const popup = window.open("about:blank", OAUTH_POPUP_WINDOW_NAME, OAUTH_POPUP_FEATURES);
  if (!popup) {
    throw new Error(blockedMessage);
  }
  return popup;
}

/** 安全关闭预开的弹窗（忽略 COOP 或已关闭异常） */
export function closeOAuthPopupSafely(popup: Window | null | undefined): void {
  if (!popup) return;
  try {
    popup.close();
  } catch {
    /* 跨域 COOP 策略或已关闭窗口禁止关闭时静默降级 */
  }
}

/** 校验目标 URL 后重定向弹窗，并使用 try/catch 免疫 COOP 轮询 `popup.closed` */
export function navigateAndMonitorOAuthPopup(
  popup: Window,
  rawUrl: string,
  onClosed: () => void,
): () => void {
  const safeUrl = sanitizeNavigationUrl(rawUrl, { allowExternalHttp: true });
  if (!safeUrl) {
    closeOAuthPopupSafely(popup);
    throw new Error("Blocked unsafe OAuth redirect URL");
  }
  try {
    popup.location.replace(safeUrl);
  } catch {
    popup.location.href = safeUrl;
  }
  if (typeof window === "undefined") return () => {};
  const timer = window.setInterval(() => {
    let isClosed = false;
    try {
      isClosed = Boolean(popup.closed);
    } catch {
      /* COOP 隔离下跨域期间读取 popup.closed 可能抛错，等待同源回调广播 */
      isClosed = false;
    }
    if (isClosed) {
      window.clearInterval(timer);
      onClosed();
    }
  }, 500);
  return () => window.clearInterval(timer);
}

/**
 * 弹窗回跳同源 `?ba_popup=1` 页时，纯客户端广播 `AUTH_LOGIN` 通知原标签页、移除 URL 参数并尝试关窗（零内联 JS，兼容严格 CSP）。
 */
export function completeOAuthPopupIfPresent(): boolean {
  if (typeof window === "undefined") return false;
  let url: URL;
  try {
    url = new URL(window.location.href);
  } catch {
    return false;
  }
  if (url.searchParams.get(OAUTH_POPUP_QUERY_PARAM) !== "1") return false;

  broadcastAuthLifecycleEvent({ type: "AUTH_LOGIN", reason: "oauth_popup" });
  url.searchParams.delete(OAUTH_POPUP_QUERY_PARAM);
  const cleaned = `${url.pathname}${url.search}${url.hash}`;
  try {
    window.history?.replaceState?.(null, "", cleaned || "/");
  } catch {
    /* history.replaceState 在受限文档下不可用时静默跳过 */
  }
  try {
    window.close();
  } catch {
    /* 非脚本打开窗口或受限于浏览器关窗策略时静默降级 */
  }
  return true;
}
