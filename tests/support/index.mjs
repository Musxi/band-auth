// Wave 0 测试基础设施统一入口。
export { createD1Fixture } from "./d1-fixture.mjs";
export {
  createMailSink,
  isSyntheticEmail,
  SYNTHETIC_EMAIL_DOMAIN,
} from "./mail-sink.mjs";
export { createSmsProvider } from "./sms-provider.mjs";
export {
  createTurnstileVerifier,
  TURNSTILE_DUMMY_SITE_KEY,
  TURNSTILE_DUMMY_SECRET,
} from "./turnstile.mjs";
