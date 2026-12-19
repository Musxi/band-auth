import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLATFORM_POLICY, parseLoginMethodsJson, resolveEffectivePolicy,
} from "../../../packages/governance/src/policy.ts";

describe("login policy resolution", () => {
  const resolve = (pool: string | null, site: string | null) => resolveEffectivePolicy({
    platform: { ...DEFAULT_PLATFORM_POLICY, loginMethods: ["email_password", "email_otp"] },
    tenant: { loginMethods: ["email_password"] },
    pool: { loginMethods: parseLoginMethodsJson(pool) },
    site: { loginMethods: parseLoginMethodsJson(site) },
  }).loginMethods;

  it("inherits missing layers and keeps only common methods", () => {
    expect(resolve(null, null)).toEqual(["email_password"]);
    expect(resolve('["email_otp","email_password"]', null)).toEqual(["email_password"]);
  });
  it("does not reopen an empty intersection through a later override", () => {
    for (const raw of ['["email_otp"]', "[]", "invalid", '["unknown"]']) {
      expect(resolve(raw, '["email_password"]')).toEqual([]);
      expect(resolve(null, raw)).toEqual([]);
    }
  });
});
