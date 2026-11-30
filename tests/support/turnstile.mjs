// Wave 0 Turnstile dummy：成功、失败、超时、缺失四条路径都可测。
// site key 与项目 smoke 使用同一 Cloudflare 官方 dummy。
export const TURNSTILE_DUMMY_SITE_KEY = "1x0000000000000000000000000000000AA";
export const TURNSTILE_DUMMY_SECRET = "1x0000000000000000000000000000000AA";

export function createTurnstileVerifier({ hostname = "localhost" } = {}) {
  return {
    async verify(token) {
      if (!token) {
        return { success: false, "error-codes": ["missing-input-response"] };
      }
      if (token === "timeout") {
        const error = new Error("turnstile verification timeout");
        error.code = "ETIMEDOUT";
        throw error;
      }
      if (token === "fail") {
        return { success: false, "error-codes": ["invalid-input-response"] };
      }
      return { success: true, hostname, challenge_ts: "2026-01-01T00:00:00.000Z" };
    },

    assertVerified(result) {
      if (!result?.success) {
        throw new Error(`[turnstile] verification failed: ${JSON.stringify(result?.["error-codes"] ?? [])}`);
      }
      return result;
    },
  };
}
