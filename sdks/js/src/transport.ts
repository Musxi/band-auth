/**
 * @band-auth/js — 三态传输配置类型与统一 HttpTransport 抽象。
 * 支持：
 * - `session`：浏览器同源/跨站 Cookie 会话模式（默认）
 * - `console`：控制台会话模式
 * - `widget`：嵌入式微件 Bearer Token 模式（支持 401 widget_token_expired 自动续期重试 1 次）
 */

export type BandAuthTransport =
  | { kind: "session"; baseUrl: string; clientId?: string }
  | { kind: "console"; baseUrl: string }
  | { kind: "widget"; baseUrl: string; getToken: () => Promise<string> };

export interface HttpRequestOptions {
  signal?: AbortSignal;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  headers?: Record<string, string>;
  allowNotFoundAsNull?: boolean;
  allowUnauthorizedAsNull?: boolean;
}

export interface HttpTransport {
  readonly kind: BandAuthTransport["kind"];
  readonly baseUrl: string;
  readonly clientId?: string;
  request<T>(method: string, path: string, options?: HttpRequestOptions): Promise<T>;
}

/** 规范化基础服务地址：去除尾部多余斜杠，保留如 `/t/acme` 的租户前缀路径。 */
export function normalizeBaseUrl(rawBaseUrl: string): string {
  const trimmed = (rawBaseUrl ?? "").trim();
  if (!trimmed || trimmed === "/") return "";
  return trimmed.replace(/\/+$/, "");
}

/** 拼接端点 URL 与查询参数。 */
export function buildEndpointUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const fullPath = `${baseUrl}${normalizedPath}`;
  if (!query) return fullPath;

  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(query)) {
    if (val === undefined || val === null || val === "") continue;
    params.set(key, String(val));
  }
  const qs = params.toString();
  if (!qs) return fullPath;
  return fullPath.includes("?") ? `${fullPath}&${qs}` : `${fullPath}?${qs}`;
}
