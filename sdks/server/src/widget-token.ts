/**
 * @band-auth/server — 签发 15 分钟短期 Embeddable Widget Token（`POST /platform/widgets/token`）。
 */

import {
  BandAuthServerError,
  encodeBasicAuthHeader,
  normalizeBaseUrl,
} from "./crypto.js";

export type WidgetScope =
  | "widgets:users:read"
  | "widgets:users:manage"
  | "widgets:claims:write"
  | "widgets:orgs:manage"
  | "widgets:sso:manage"
  | "widgets:audit:read";

export interface IssueWidgetTokenConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}

export interface IssueWidgetTokenInput {
  actorSub: string;
  scopes?: WidgetScope[];
}

export interface WidgetTokenResponse {
  token: string;
  tokenType: "Bearer";
  expiresIn: number;
  expiresAt: string;
  scopes: WidgetScope[];
  poolId: string;
  siteId: string;
}

/** 服务端代表当前管理员（`actorSub`）向平台签发 15 分钟短期 Widget Token。 */
export async function issueWidgetToken(
  config: IssueWidgetTokenConfig,
  input: IssueWidgetTokenInput,
): Promise<WidgetTokenResponse> {
  if (!input.actorSub?.trim()) {
    throw new BandAuthServerError("invalid_request", "签发 Widget 令牌必须提供 actorSub", 400);
  }
  const fetchImpl = config.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("@band-auth/server requires a fetch implementation");
  }

  const url = `${normalizeBaseUrl(config.baseUrl)}/platform/widgets/token`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: encodeBasicAuthHeader(config.clientId, config.clientSecret),
    },
    body: JSON.stringify({
      actorSub: input.actorSub.trim(),
      ...(input.scopes ? { scopes: input.scopes } : {}),
    }),
  });

  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const code =
      typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.code === "string"
          ? payload.code
          : `http_${res.status}`;
    const message =
      typeof payload?.errorDescription === "string"
        ? payload.errorDescription
        : typeof payload?.message === "string"
          ? payload.message
          : `签发 Widget Token 失败 (${res.status})`;
    throw new BandAuthServerError(code, message, res.status);
  }

  return payload as unknown as WidgetTokenResponse;
}
