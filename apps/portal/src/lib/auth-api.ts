export {
  AUTH_BASE_URL,
  PORTAL_BASE_URL,
  SYNTHETIC_EMAIL_DOMAIN,
  getAuthBaseUrl,
  getStoredLastLoginMethod,
  isReservedSyntheticEmail,
  resolvePostLoginUrl,
  setStoredLastLoginMethod,
  translateAuthErrorCode,
  type ApiFailure,
  type ApiResult,
  type ApiSuccess,
} from "./http.ts";
