// Wave 0 邮件 outbox sink：FR-B57 邮件闭环的合成邮箱零发信断言入口。
// 合成邮箱保留域与 PRD v2.4 §B37a 一致：@no-reply.zeph-auth.internal。
export const SYNTHETIC_EMAIL_DOMAIN = "@no-reply.zeph-auth.internal";

export function isSyntheticEmail(email) {
  return String(email ?? "").trim().toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN);
}

export function createMailSink({ now = () => Date.now() } = {}) {
  const messages = [];
  let calls = 0;

  const sink = {
    // 返回 skipped=synthetic 表示平台层拦截，未调用真实发信服务、未进入 outbox。
    async send(message) {
      const to = message?.to ?? message?.email ?? "";
      if (isSyntheticEmail(to)) {
        return { ok: false, skipped: "synthetic", calls };
      }
      calls++;
      const entry = { ...message, to, sentAt: now(), id: `mail-${messages.length + 1}` };
      messages.push(entry);
      return { ok: true, id: entry.id, calls };
    },

    list() {
      return messages.map((message) => ({ ...message }));
    },

    forAddress(address) {
      return messages.filter((message) => message.to === address).map((message) => ({ ...message }));
    },

    callCount() {
      return calls;
    },

    assertNeverSentTo(address) {
      const found = sink.forAddress(address);
      if (found.length) throw new Error(`[mail-sink] unexpected mail to ${address}: ${found.length}`);
    },

    clear() {
      messages.length = 0;
      calls = 0;
      return sink;
    },
  };

  return sink;
}
