import { BandAuthErrorCode, parseIdpError } from "./errors.js";
import {
  buildEndpointUrl,
  normalizeBaseUrl,
  type BandAuthTransport,
  type HttpRequestOptions,
  type HttpTransport,
} from "./transport.js";
import type { IdpClientOptions } from "./types.js";

export { buildEndpointUrl, normalizeBaseUrl, type HttpRequestOptions, type HttpTransport };
export { parseIdpError };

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

function resolveTransport(options: IdpClientOptions): BandAuthTransport {
  if (options.transport) {
    return options.transport;
  }
  return {
    kind: "session",
    baseUrl: options.baseUrl ?? "",
    clientId: options.clientId,
  };
}

function isWidgetTokenExpired(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return (
    record.code === BandAuthErrorCode.widget_token_expired ||
    record.error === BandAuthErrorCode.widget_token_expired
  );
}

/**
 * 创建 HTTP 传输实例。
 * - `session` / `console` 模式：携带 `credentials: "include"`（可通过 options.credentials 覆盖）；
 * - `widget` 模式：通过 `getToken()` 注入 `Authorization: Bearer <token>`，不强依 Cookie，
 *   并在遇到 `401` 且错误码为 `widget_token_expired` 时自动再调用一次 `getToken()` 重试 1 次。
 */
export function createHttpTransport(options: IdpClientOptions, invalidate?: () => void): HttpTransport {
  const transport = resolveTransport(options);
  const baseUrl = normalizeBaseUrl(transport.baseUrl);
  const clientId =
    options.clientId ?? (transport.kind === "session" ? transport.clientId : undefined);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("@band-auth/js requires a fetch implementation");
  }

  const defaultCredentials: RequestCredentials | undefined =
    transport.kind === "widget" ? options.credentials : (options.credentials ?? "include");
  const defaultHeaders = options.headers ?? {};

  const executeFetch = async (
    method: string,
    targetUrl: string,
    reqOptions: HttpRequestOptions,
    bearerToken?: string,
  ): Promise<{ response: Response; parsed: unknown }> => {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...defaultHeaders,
      ...(reqOptions.headers ?? {}),
    };

    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }

    let bodyStr: string | undefined;
    if (reqOptions.body !== undefined) {
      headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
      bodyStr = JSON.stringify(reqOptions.body);
    }

    const init: RequestInit = {
      method: method.toUpperCase(),
      headers,
      cache: "no-store",
      ...(reqOptions.signal ? { signal: reqOptions.signal } : {}),
      ...(defaultCredentials !== undefined ? { credentials: defaultCredentials } : {}),
      ...(bodyStr !== undefined ? { body: bodyStr } : {}),
    };

    const response = await fetchImpl(targetUrl, init);
    const parsed = await safeParseResponseBody(response);
    return { response, parsed };
  };

  return {
    kind: transport.kind,
    baseUrl,
    clientId,
    async request<T>(
      method: string,
      path: string,
      reqOptions: HttpRequestOptions = {},
    ): Promise<T> {
      const login = path.startsWith("/sign-in/") || path === "/phone-number/verify" ||
        path === "/passkey/verify-authentication" || path === "/one-tap/callback";
      const scoped = login || path === "/email-otp/send-verification-otp" ||
        path === "/phone-number/send-otp" || path === "/passkey/generate-authenticate-options";
      const query = scoped && clientId && transport.kind === "session"
        ? { ...reqOptions.query, client_id: clientId } : reqOptions.query;
      const targetUrl = buildEndpointUrl(baseUrl, path, query);

      let token =
        transport.kind === "widget" ? (await transport.getToken())?.trim() || undefined : undefined;
      let { response, parsed } = await executeFetch(method, targetUrl, reqOptions, token);

      // widget 模式下收到 401 且错误码为 widget_token_expired 时，刷新 token 并自动重试 1 次
      if (transport.kind === "widget" && response.status === 401 && isWidgetTokenExpired(parsed)) {
        token = (await transport.getToken())?.trim() || undefined;
        ({ response, parsed } = await executeFetch(method, targetUrl, reqOptions, token));
      }

      if (response.status === 401 && reqOptions.allowUnauthorizedAsNull) {
        return null as T;
      }
      if (response.status === 404 && reqOptions.allowNotFoundAsNull) {
        return null as T;
      }

      if (!response.ok) {
        const error = parseIdpError(response.status, parsed);
        if (scoped && (error.code === "LOGIN_METHOD_DISABLED" || error.code === "CLIENT_UNAVAILABLE")) invalidate?.();
        throw error;
      }

      if (login || path === "/multi-session/set-active" || path === "/sign-out" ||
          path === "/two-factor/verify-totp" || path === "/two-factor/verify-backup-code") invalidate?.();
      return parsed as T;
    },
  };
}
