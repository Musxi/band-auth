/**
 * @band-auth/server — 统一服务端 SDK 入口。
 */

export {
  BandAuthServerError,
  encodeBasicAuthHeader,
  parseCookies,
  serializeCookie,
  signCookiePayload,
  verifyCookiePayload,
} from "./crypto.js";
export {
  createBandAuthHandlers,
  type BandAuthHandlers,
  type BandAuthServerConfig,
  type BandAuthSessionView,
} from "./handlers.js";
export {
  createManagementClient,
  type M2mAuditLogItem,
  type M2mOrganizationItem,
  type M2mUserItem,
  type ManagementClient,
  type ManagementClientConfig,
} from "./management.js";
export {
  d1SessionStore,
  memorySessionStore,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1SessionStoreOptions,
  type ServerSessionRecord,
  type ServerSessionStore,
} from "./session-store.js";
export {
  verifySmsGatewayRequest,
  type SmsGatewayPayload,
  type VerifiedSmsGatewayRequest,
} from "./sms-gateway.js";
export {
  verifyWebhook,
  type VerifiedWebhookEvent,
  type VerifyWebhookOptions,
  type WebhookHeadersLike,
  type WebhookReplayStore,
} from "./webhook.js";
export {
  issueWidgetToken,
  type IssueWidgetTokenConfig,
  type IssueWidgetTokenInput,
  type WidgetScope,
  type WidgetTokenResponse,
} from "./widget-token.js";
