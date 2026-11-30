// Wave 0 SMS mock：可测限流、冷却、日量熔断；不接真实短信网关。
export function createSmsProvider({
  cooldownMs = 60_000,
  dailyLimit = 5,
  now = () => Date.now(),
} = {}) {
  const attempts = [];
  const lastSent = new Map();
  const dailyCount = new Map();

  const provider = {
    async send(phone, message = "") {
      const timestamp = now();
      const previous = lastSent.get(phone);
      if (previous !== undefined && timestamp - previous < cooldownMs) {
        const result = { ok: false, reason: "cooldown", retryAfterMs: cooldownMs - (timestamp - previous) };
        attempts.push({ phone, message, at: timestamp, ...result });
        return result;
      }
      const used = dailyCount.get(phone) ?? 0;
      if (used >= dailyLimit) {
        const result = { ok: false, reason: "daily_limit" };
        attempts.push({ phone, message, at: timestamp, ...result });
        return result;
      }
      lastSent.set(phone, timestamp);
      dailyCount.set(phone, used + 1);
      const result = { ok: true, id: `sms-${attempts.length + 1}` };
      attempts.push({ phone, message, at: timestamp, ...result });
      return result;
    },

    stats(phone) {
      const rows = phone === undefined ? attempts : attempts.filter((a) => a.phone === phone);
      return {
        attempts: rows.length,
        sent: rows.filter((a) => a.ok).length,
        rejected: rows.filter((a) => !a.ok).length,
        lastReason: rows.at(-1)?.reason ?? null,
      };
    },

    list() {
      return attempts.map((item) => ({ ...item }));
    },

    reset() {
      attempts.length = 0;
      lastSent.clear();
      dailyCount.clear();
      return provider;
    },
  };

  return provider;
}
