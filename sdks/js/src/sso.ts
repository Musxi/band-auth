/**
 * @band-auth/js — 企业级 SSO（OIDC / SAML 2.0）发现与登录数据层。
 */

import type { HttpTransport } from "./transport.js";

export interface SsoDiscoverInput {
  email: string;
  clientId?: string;
}

export interface SsoDiscoverResponse {
  matched: boolean;
  providerId?: string | null;
  providerType?: "oidc" | "saml" | string | null;
  domain?: string | null;
  organizationId?: string | null;
  organizationSlug?: string | null;
  displayName?: string | null;
  [key: string]: unknown;
}

export interface SsoSignInInput {
  providerId?: string;
  domain?: string;
  email?: string;
  organizationSlug?: string;
  callbackURL?: string;
  errorCallbackURL?: string;
  newUserCallbackURL?: string;
  scopes?: string[];
  loginHint?: string;
  requestSignUp?: boolean;
  providerType?: "oidc" | "saml";
}

export interface SsoSignInResponse {
  url?: string;
  redirect?: boolean;
  [key: string]: unknown;
}

export interface SsoApi {
  discover(input: SsoDiscoverInput): Promise<SsoDiscoverResponse>;
  signIn(input: SsoSignInInput): Promise<SsoSignInResponse>;
}

/** 创建企业 SSO API 集合。 */
export function createSsoApi(transport: HttpTransport): SsoApi {
  return {
    discover(input) {
      const cid = (input.clientId ?? transport.clientId)?.trim();
      return transport.request<SsoDiscoverResponse>("POST", "/platform/sso/discover", {
        body: {
          email: input.email.trim(),
          ...(cid ? { clientId: cid } : {}),
        },
      });
    },

    signIn(input) {
      return transport.request<SsoSignInResponse>("POST", "/sign-in/sso", {
        body: {
          ...(input.providerId ? { providerId: input.providerId.trim() } : {}),
          ...(input.domain ? { domain: input.domain.trim() } : {}),
          ...(input.email ? { email: input.email.trim() } : {}),
          ...(input.organizationSlug ? { organizationSlug: input.organizationSlug.trim() } : {}),
          ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
          ...(input.errorCallbackURL ? { errorCallbackURL: input.errorCallbackURL } : {}),
          ...(input.newUserCallbackURL ? { newUserCallbackURL: input.newUserCallbackURL } : {}),
          ...(input.scopes?.length ? { scopes: input.scopes } : {}),
          ...(input.loginHint ? { loginHint: input.loginHint } : {}),
          ...(input.requestSignUp !== undefined ? { requestSignUp: input.requestSignUp } : {}),
          ...(input.providerType ? { providerType: input.providerType } : {}),
        },
      });
    },
  };
}
