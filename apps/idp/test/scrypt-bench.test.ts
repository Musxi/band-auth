import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createTestMailSink, workerFetch } from "./helpers";

/**
 * TC-P1-21: scrypt 密码哈希基准测试（workerd 实测）。
 *
 * Better Auth 默认使用 @noble/hashes scrypt（N=16384, r=16, p=1）。
 * Workers Paid 默认单请求 CPU 上限 30,000 ms（免费版为 10 ms，这也是本系统要求 Workers Paid 的原因）。
 * 此基准通过真实 POST /sign-up/email 与 POST /sign-in/email 实测 workerd 下单次哈希耗时并输出报告。
 */
describe("TC-P1-21: workerd scrypt single hash benchmark", () => {
  it("measures sign-up hash and sign-in verify within Workers Paid budget", async () => {
    const sink = createTestMailSink();
    const benchEnv = { ...env, MAILER: sink.mailer };
    const email = "scrypt-bench@example.com";
    const password = "BenchmarkStrongPassword#2026!";

    const t0 = performance.now();
    const signUpRes = await workerFetch(benchEnv, "/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, name: "Bench User" }),
    });
    const signUpMs = performance.now() - t0;
    expect(signUpRes.status).toBe(200);

    // 验证邮箱
    const verifyMail = sink.lastFor(email);
    expect(verifyMail?.template).toBe("verify_email");
    const verifyRes = await workerFetch(benchEnv, verifyMail!.data.url);
    expect(verifyRes.status).toBeLessThan(400);

    // 登录校验 scrypt
    const t1 = performance.now();
    const signInRes = await workerFetch(benchEnv, "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const signInMs = performance.now() - t1;
    expect(signInRes.status).toBe(200);

    // 记录基准数据（Workers Paid 上限 30,000 ms，期望单次远低于 5,000 ms）
    console.log(
      `[bench-scrypt] workerd sign-up(hash)=${signUpMs.toFixed(1)}ms sign-in(verify)=${signInMs.toFixed(1)}ms budget<=5000ms (Workers Paid limit 30000ms)`,
    );
    expect(signUpMs).toBeLessThan(5_000);
    expect(signInMs).toBeLessThan(5_000);
  });
});
