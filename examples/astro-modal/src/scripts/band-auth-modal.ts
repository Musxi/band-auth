import { mountBandAuthModal, type BandAuthModalController } from "@band-auth/web";

type PageData = {
  authBaseUrl?: string;
  clientId?: string;
  bffBasePath?: string;
  initialBranding?: unknown;
  initialSession?: unknown;
};

declare global {
  interface Window {
    __astroAuthModal?: BandAuthModalController;
    __astroModalEvents?: Array<Record<string, unknown>>;
    __bandAuthAstroInstalled?: boolean;
  }
}

let modal: BandAuthModalController | null = null;
let mountedPath = "";

function readPageData(): PageData {
  const el = document.getElementById("band-auth-page-data");
  const raw = el?.textContent ?? "";
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as PageData) : {};
  } catch {
    return {};
  }
}

function recordEvent(type: string, detail?: unknown): void {
  const events = window.__astroModalEvents ?? (window.__astroModalEvents = []);
  events.push({ type, detail: detail ?? null, path: window.location.pathname, at: Date.now() });
}

function destroyModal(): void {
  if (!modal) return;
  modal.destroy();
  modal = null;
  window.__astroAuthModal = undefined;
}

function mountModal(): void {
  const path = window.location.pathname;
  if (mountedPath === path) return;
  destroyModal();
  const root = document.getElementById("auth-root");
  const data = readPageData();
  if (!root || !data.authBaseUrl || !data.clientId) {
    mountedPath = path;
    return;
  }
  modal = mountBandAuthModal(root, {
    baseUrl: data.authBaseUrl,
    bffBasePath: data.bffBasePath || "/api/auth",
    clientId: data.clientId,
    returnTo: `${path}${window.location.search}`,
    locale: "zh-CN",
    themeMode: "auto",
    hidePlatformBrand: true,
    initialBranding: data.initialBranding as never,
    initialSession: data.initialSession as never,
    onOpenChange(open) {
      recordEvent("open-change", { open });
    },
    onSuccess(detail) {
      recordEvent("success", { userId: detail.user?.id ?? null });
      const status = document.getElementById("auth-status");
      if (status) status.textContent = `已登录：${String(detail.user?.email ?? detail.user?.id ?? "")}`;
    },
    onError(detail) {
      recordEvent("error", { code: detail.code, message: detail.message });
      console.warn("[band-auth]", detail.code, detail.message);
    },
  });
  window.__astroAuthModal = modal;
  mountedPath = path;
}

function handleClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target.closest("[data-open-login]") : null;
  if (!target) return;
  event.preventDefault();
  if (!modal) {
    mountedPath = "";
    mountModal();
  }
  modal?.open();
}

/**
 * View Transitions 下模块脚本只执行一次，因此统一用 document 级事件委托 + 生命周期事件管理弹窗实例，
 * 客户端导航前后销毁并重建，避免重复挂载、残留遮罩或打开/关闭事件重复触发。
 */
export function installBandAuthModal(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__bandAuthAstroInstalled) return;
  window.__bandAuthAstroInstalled = true;
  window.__astroModalEvents = [];
  document.addEventListener("click", handleClick);
  document.addEventListener("astro:before-swap", () => {
    destroyModal();
    mountedPath = "";
  });
  document.addEventListener("astro:page-load", () => {
    mountedPath = "";
    mountModal();
  });
  if (document.readyState === "complete") {
    mountModal();
  } else {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        mountedPath = "";
        mountModal();
      },
      { once: true },
    );
  }
}
