import { IdpError, type IdpApiErrorPayload, type IdpClientOptions } from "./types.js";

export interface HttpTransport {
  readonly baseUrl: string;
  readonly clientId?: string;
  request<T>(
    method: string,
    path: string,
    options?: {
      query?: Record<string, string | number | boolean | undefined | null>;
      body?: unknown;
      headers?: Record<string, string>;
      allowNotFoundAsNull?: boolean;
      allowUnauthorizedAsNull?: boolean;
    },
  ): Promise<T>;
}

/**
 * 规范化基础服务地址：去除尾部多余斜杠，保留如 /t/acme 的租户前缀路径。
 */
export function normalizeBaseUrl(rawBaseUrl: string): string {
  const trimmed = (rawBaseUrl ?? "").trim();
  if (!trimmed || trimmed === "/") return "";
  return trimmed.replace(/\/+$/, "");
}

/**
 * 拼接端点 URL 与查询参数。
 */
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

/**
 * 统一解析后端标准错误体 `{ code, error, message, errorDescription }`。
 */
export function parseIdpError(status: number, payload: unknown): IdpError {
  const obj =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as IdpApiErrorPayload & Record<string, unknown>)
      : null;

  const rawCode = typeof obj?.code === "string" && obj.code.trim() ? obj.code.trim() : undefined;
  const rawError = typeof obj?.error === "string" && obj.error.trim() ? obj.error.trim() : undefined;
  const rawDesc =
    typeof obj?.errorDescription === "string" && obj.errorDescription.trim()
      ? obj.errorDescription.trim()
      : typeof obj?.error_description === "string" && obj.error_description.trim()
        ? obj.error_description.trim()
        : undefined;
  const rawMessage =
    typeof obj?.message === "string" && obj.message.trim() ? obj.message.trim() : undefined;
  const requestId =
    typeof obj?.requestId === "string" && obj.requestId.trim() ? obj.requestId.trim() : undefined;

  const code = rawCode ?? rawError ?? `http_${status}`;
  const error = rawError ?? rawCode ?? `http_${status}`;
  const message = rawDesc ?? rawMessage ?? rawError ?? rawCode ?? `Request failed (HTTP ${status})`;

  return new IdpError({
    status,
    code,
    error,
    message,
    errorDescription: rawDesc,
    requestId,
    payload: obj,
  });
}

async function safeParseResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return response.json().catch(() => null);
  }
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

export function createHttpTransport(options: IdpClientOptions): HttpTransport {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("@idp/js requires a fetch implementation");
  }
  const defaultCredentials: RequestCredentials = options.credentials ?? "include";
  const defaultHeaders = options.headers ?? {};

  return {
    baseUrl,
    clientId: options.clientId,
    async request<T>(
      method: string,
      path: string,
      reqOptions: {
        query?: Record<string, string | number | boolean | undefined | null>;
        body?: unknown;
        headers?: Record<string, string>;
        allowNotFoundAsNull?: boolean;
        allowUnauthorizedAsNull?: boolean;
      } = {},
    ): Promise<T> {
      const targetUrl = buildEndpointUrl(baseUrl, path, reqOptions.query);
      const headers: Record<string, string> = {
        Accept: "application/json",
        ...defaultHeaders,
        ...(reqOptions.headers ?? {}),
      };

      let bodyStr: string | undefined;
      if (reqOptions.body !== undefined) {
        headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
        bodyStr = JSON.stringify(reqOptions.body);
      }

      const response = await fetchImpl(targetUrl, {
        method: method.toUpperCase(),
        credentials: defaultCredentials,
        headers,
        ...(bodyStr !== undefined ? { body: bodyStr } : {}),
      });

      const parsed = await safeParseResponseBody(response);

      if (response.status === 401 && reqOptions.allowUnauthorizedAsNull) {
        return null as T;
      }
      if (response.status === 404 && reqOptions.allowNotFoundAsNull) {
        return null as T;
      }

      if (!response.ok) {
        throw parseIdpError(response.status, parsed);
      }

      return parsed as T;
    },
  };
}
