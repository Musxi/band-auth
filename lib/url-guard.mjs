// 出站/回跳 URL 安全守卫：统一委派至 @idp/contracts/url-guard（单一真相源）。
export {
  assertResolvedPublicHost,
  isLocalhostHostname,
  isPrivateOrReservedHost,
  isSafePublicUrl,
  sanitizeReturnTo,
} from "../packages/contracts/src/url-guard.ts";
