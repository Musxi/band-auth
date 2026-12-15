export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  size?: "normal" | "compact" | "flexible";
  theme?: "light" | "dark" | "auto";
  language?: string;
  callback?: (token: string) => void;
  "error-callback"?: (code?: string) => void;
  "expired-callback"?: () => void;
  "timeout-callback"?: (code?: string) => void;
  "unsupported-callback"?: () => void;
  retry?: "auto" | "never";
  "retry-interval"?: number;
  "refresh-expired"?: "auto" | "manual" | "never";
  "refresh-timeout"?: "auto" | "manual" | "never";
}

export interface TurnstileWindowApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  remove?: (widgetId: string) => void;
  reset?: (widgetId: string) => void;
  ready?: (callback: () => void) => void;
}

export const TURNSTILE_SCRIPT_ID = "band-auth-turnstile-script";
export const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let loadPromise: Promise<TurnstileWindowApi> | null = null;

export function getTurnstileApi(): TurnstileWindowApi | null {
  if (typeof window === "undefined") return null;
  const api = (window as unknown as { turnstile?: TurnstileWindowApi }).turnstile;
  return api && typeof api.render === "function" ? api : null;
}

export function loadTurnstileScript(): Promise<TurnstileWindowApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("Turnstile requires a browser"));
  const existingApi = getTurnstileApi();
  if (existingApi) return Promise.resolve(existingApi);
  if (typeof document === "undefined") return Promise.reject(new Error("Turnstile requires document"));
  const existingScript = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
  if (loadPromise && existingScript) return loadPromise;

  const promise = new Promise<TurnstileWindowApi>((resolve, reject) => {
    const script = existingScript ?? document.createElement("script");
    if (!existingScript) {
      script.id = TURNSTILE_SCRIPT_ID;
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = script.defer = true;
    }

    const cleanup = () => {
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", fail);
    };
    const fail = () => {
      cleanup();
      if (loadPromise === promise) loadPromise = null;
      script.remove();
      reject(new Error("Turnstile script failed"));
    };
    const onLoad = () => {
      // 脚本 load 事件即 api.js 执行完成；Cloudflare 禁止对 async/defer 脚本调用 turnstile.ready()
      const api = getTurnstileApi();
      if (!api) return fail();
      cleanup();
      resolve(api);
    };

    script.addEventListener("load", onLoad);
    script.addEventListener("error", fail);
    if (!existingScript) document.head.appendChild(script);
  });

  loadPromise = promise;
  return promise;
}

/** 超时或脚本失败后清理当前脚本与单例 Promise，允许下一次重试重新注入。 */
export function resetTurnstileScriptLoader(): void {
  loadPromise = null;
  if (typeof document !== "undefined") {
    (document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null)?.remove();
  }
}
