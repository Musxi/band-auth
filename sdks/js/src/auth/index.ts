export { completeSilentOidcBridge } from "./oidc-bridge.js";
export type { CompleteSilentOidcBridgeOptions, CompleteSilentOidcBridgeResult } from "./oidc-bridge.js";

export {
  AUTH_LIFECYCLE_CHANNEL_NAME,
  broadcastAuthLifecycleEvent,
  getAuthLifecycleTabId,
  subscribeAuthLifecycle,
} from "./lifecycle.js";
export type {
  AuthLifecycleEvent,
  AuthLifecycleEventType,
  BroadcastAuthLifecycleInput,
  SubscribeAuthLifecycleOptions,
  UseAuthLifecycleChannelOptions,
} from "./lifecycle.js";

export {
  collectTrustedSiteOrigins,
  extractSafeOrigin,
  navigateSafely,
  normalizeBffBasePath,
  resolveAccountLandingUrl,
  resolvePublicAssetUrl,
  resolveSafeReturnTo,
  sanitizeNavigationUrl,
} from "./safe-url.js";
export type { SanitizeNavigationUrlOptions } from "./safe-url.js";

export { AuthFlowError, createAuthFlowErrorFromResponse, normalizeAuthError, toAuthFlowError } from "./errors.js";
export type {
  AuthErrorCategory,
  AuthErrorCode,
  AuthFlowErrorInit,
  NormalizeAuthErrorOptions,
  NormalizedAuthError,
} from "./errors.js";

export { createAuthSessionState } from "./session-state.js";
export type {
  AuthSessionSnapshot,
  AuthSessionState,
  AuthSessionStateOptions,
  AuthSessionStatus,
} from "./session-state.js";

/** Keep the tenant path, dropping only the optional API route suffix. */
export function hostedLoginHref(baseUrl: string, clientId?: string): string | undefined {
  if (!/^(https?:\/\/|\/(?!\/))/.test(baseUrl)) return undefined;
  const issuer = baseUrl.replace(/\/api(?:\/auth)?\/?$/, "").replace(/\/$/, "");
  return issuer + "/login" + (clientId ? "?client_id=" + encodeURIComponent(clientId) : "");
}
