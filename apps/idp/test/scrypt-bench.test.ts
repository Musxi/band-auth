import { env } from "cloudflare:test";
import {
  createPasswordHandler,
  PBKDF2_MIN_ITERATIONS,
  resolvePasswordHashAlgo,
  verifyPasswordPbkdf2,
} from "@idp/auth";
import { describe, expect, it } from "vitest";
import { createTestMailSink, workerFetch } from "./helpers";

/**
 * TC-P1-21: 密码哈希双模式（Free 档默认 PBKDF2-SHA256 100k vs Paid 档回退 scrypt）与零迁移双向兼容基准测试。
 *
 * - 默认模式（`PASSWORD_HASH_ALGO` 未设或 `"pbkdf2"`）：使用 Cloudflare 原生 Web Crypto `PBKDF2-SHA256`（100,000 次迭代），
 *   适配 Cloudflare Workers Free 10 ms CPU 上限；
 * - Paid 回退模式（`PASSWORD_HASH_ALGO="scrypt"`）：保留 Better Auth 官方 `@noble/hashes` scrypt（N=16384, r=16, p=1）；
 * - 双向零迁移兼容：不论当前切换为哪种生成模式，历史存量用户（PBKDF2 或 scrypt）均可无缝登录校验。
 */
describe("TC-P1-21: workerd password hash benchmark & dual-format compatibility", () => {
  it("defaults to PBKDF2-SHA256 (100k) for Workers Free compatibility and enforces per-user random salt", async () => {
    const sink = createTestMailSink();
    const freeEnv = { ...env, MAILER: sink.mailer, PLATFORM_SIGNUP_ENABLED: "true" };
    const email = "pbkdf2-bench-1@example.com";
    const password = "BenchmarkStrongPassword#2026!";

    const t0 = performance.now();
    const signUpRes = await workerFetch(freeEnv, "/sign-up/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.11",
      },
      body: JSON.stringify({ email, password, name: "PBKDF2 User 1" }),
    });
    const signUpMs = performance.now() - t0;
    expect(signUpRes.status).toBe(200);

    const storedRow = await env.DB.prepare(
      `SELECT a."password" AS password
       FROM "account" a
       INNER JOIN "user" u ON u."id" = a."userId"
       WHERE u."email" = ? AND a."providerId" = 'credential'`,
    )
      .bind(email)
      .first<{ password: string | null }>();
    expect(storedRow?.password).toBeTruthy();
    expect(storedRow!.password).not.toContain(password);
    expect(storedRow!.password).toMatch(/^pbkdf2\$sha256\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);

    // 同一明文密码注册第二个账号必须生成不同的随机盐与哈希值
    const secondSignUpRes = await workerFetch(freeEnv, "/sign-up/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.12",
      },
      body: JSON.stringify({ email: "pbkdf2-bench-2@example.com", password, name: "PBKDF2 User 2" }),
    });
    expect(secondSignUpRes.status).toBe(200);
    const storedRow2 = await env.DB.prepare(
      `SELECT a."password" AS password
       FROM "account" a
       INNER JOIN "user" u ON u."id" = a."userId"
       WHERE u."email" = ? AND a."providerId" = 'credential'`,
    )
      .bind("pbkdf2-bench-2@example.com")
      .first<{ password: string | null }>();
    expect(storedRow2?.password).toMatch(/^pbkdf2\$sha256\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(storedRow2!.password).not.toBe(storedRow!.password);

    const verifyMail = sink.lastFor(email);
    expect(verifyMail?.template).toBe("verify_email");
    const verifyRes = await workerFetch(freeEnv, verifyMail!.data.url);
    expect(verifyRes.status).toBeLessThan(400);

    const t1 = performance.now();
    const signInRes = await workerFetch(freeEnv, "/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.13",
      },
      body: JSON.stringify({ email, password }),
    });
    const signInMs = performance.now() - t1;
    expect(signInRes.status).toBe(200);

    console.log(
      `[bench-pbkdf2] workerd sign-up(hash)=${signUpMs.toFixed(1)}ms sign-in(verify)=${signInMs.toFixed(1)}ms (Free 10ms CPU compatible)`,
    );
    expect(signUpMs).toBeLessThan(5_000);
    expect(signInMs).toBeLessThan(5_000);
  });

  it("supports rolling back to Better Auth scrypt when PASSWORD_HASH_ALGO=scrypt on Workers Paid", async () => {
    const sink = createTestMailSink();
    const paidEnv = {
      ...env,
      MAILER: sink.mailer,
      PLATFORM_SIGNUP_ENABLED: "true",
      PASSWORD_HASH_ALGO: "scrypt",
    };
    const email = "scrypt-bench@example.com";
    const password = "BenchmarkStrongPassword#2026!";

    const t0 = performance.now();
    const signUpRes = await workerFetch(paidEnv, "/sign-up/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.21",
      },
      body: JSON.stringify({ email, password, name: "Scrypt User" }),
    });
    const signUpMs = performance.now() - t0;
    expect(signUpRes.status).toBe(200);

    const storedRow = await env.DB.prepare(
      `SELECT a."password" AS password
       FROM "account" a
       INNER JOIN "user" u ON u."id" = a."userId"
       WHERE u."email" = ? AND a."providerId" = 'credential'`,
    )
      .bind(email)
      .first<{ password: string | null }>();
    expect(storedRow?.password).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);

    const verifyMail = sink.lastFor(email);
    expect(verifyMail?.template).toBe("verify_email");
    const verifyRes = await workerFetch(paidEnv, verifyMail!.data.url);
    expect(verifyRes.status).toBeLessThan(400);

    const t1 = performance.now();
    const signInRes = await workerFetch(paidEnv, "/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.22",
      },
      body: JSON.stringify({ email, password }),
    });
    const signInMs = performance.now() - t1;
    expect(signInRes.status).toBe(200);

    console.log(
      `[bench-scrypt] workerd sign-up(hash)=${signUpMs.toFixed(1)}ms sign-in(verify)=${signInMs.toFixed(1)}ms budget<=5000ms (Workers Paid limit 30000ms)`,
    );
    expect(signUpMs).toBeLessThan(5_000);
    expect(signInMs).toBeLessThan(5_000);
  });

  it("verifies both PBKDF2 and scrypt accounts transparently regardless of PASSWORD_HASH_ALGO", async () => {
    const sink = createTestMailSink();
    const freeEnv = { ...env, MAILER: sink.mailer, PLATFORM_SIGNUP_ENABLED: "true" };
    const paidEnv = { ...freeEnv, PASSWORD_HASH_ALGO: "scrypt" };
    const password = "DualCompatStrongPassword#2026!";

    const pbkdf2Email = "compat-pbkdf2@example.com";
    const scryptEmail = "compat-scrypt@example.com";

    // 在 Free 模式注册 PBKDF2 账号
    const r1 = await workerFetch(freeEnv, "/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.31" },
      body: JSON.stringify({ email: pbkdf2Email, password, name: "Compat PBKDF2" }),
    });
    expect(r1.status).toBe(200);
    const v1 = await workerFetch(freeEnv, sink.lastFor(pbkdf2Email)!.data.url);
    expect(v1.status).toBeLessThan(400);

    // 在 Paid 模式注册 scrypt 账号
    const r2 = await workerFetch(paidEnv, "/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.32" },
      body: JSON.stringify({ email: scryptEmail, password, name: "Compat Scrypt" }),
    });
    expect(r2.status).toBe(200);
    const v2 = await workerFetch(paidEnv, sink.lastFor(scryptEmail)!.data.url);
    expect(v2.status).toBeLessThan(400);

    // 交叉验证：Paid(scrypt) 环境登录 Free(PBKDF2) 账号必须成功
    const cross1 = await workerFetch(paidEnv, "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.33" },
      body: JSON.stringify({ email: pbkdf2Email, password }),
    });
    expect(cross1.status).toBe(200);

    // 交叉验证：Free(PBKDF2) 环境登录 Paid(scrypt) 账号必须成功
    const cross2 = await workerFetch(freeEnv, "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.34" },
      body: JSON.stringify({ email: scryptEmail, password }),
    });
    expect(cross2.status).toBe(200);

    // 错误密码在两种模式下均必须拒绝
    const bad1 = await workerFetch(paidEnv, "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.35" },
      body: JSON.stringify({ email: pbkdf2Email, password: "WrongPassword#2026!" }),
    });
    expect(bad1.ok).toBe(false);

    const bad2 = await workerFetch(freeEnv, "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.36" },
      body: JSON.stringify({ email: scryptEmail, password: "WrongPassword#2026!" }),
    });
    expect(bad2.ok).toBe(false);
  });

  it("enforces fail-closed algo resolution, PBKDF2 min iterations, and malformed hash safety", async () => {
    expect(resolvePasswordHashAlgo()).toBe("pbkdf2");
    expect(resolvePasswordHashAlgo({ PASSWORD_HASH_ALGO: "" })).toBe("pbkdf2");
    expect(resolvePasswordHashAlgo({ PASSWORD_HASH_ALGO: " PBKDF2 " })).toBe("pbkdf2");
    expect(resolvePasswordHashAlgo({ PASSWORD_HASH_ALGO: "scrypt" })).toBe("scrypt");
    expect(resolvePasswordHashAlgo({ PASSWORD_HASH_ALGO: " SCRYPT " })).toBe("scrypt");

    expect(() => resolvePasswordHashAlgo({ PASSWORD_HASH_ALGO: "scrytp" })).toThrow();
    expect(() => resolvePasswordHashAlgo({ PASSWORD_HASH_ALGO: "argon2" })).toThrow();

    const pbkdf2Handler = createPasswordHandler("pbkdf2");
    const scryptHandler = createPasswordHandler("scrypt");
    const password = "BoundaryTestStrongPassword#2026!";
    const validPbkdf2 = await pbkdf2Handler.hash(password);
    const parts = validPbkdf2.split("$");
    expect(parts.length).toBe(5);
    expect(PBKDF2_MIN_ITERATIONS).toBe(100_000);

    // 篡改迭代次数低于安全下限（1 与 99999）必须拒绝
    const lowIter1 = `${parts[0]}$${parts[1]}$1$${parts[3]}$${parts[4]}`;
    const lowIter99k = `${parts[0]}$${parts[1]}$${PBKDF2_MIN_ITERATIONS - 1}$${parts[3]}$${parts[4]}`;
    expect(await verifyPasswordPbkdf2(lowIter1, password)).toBe(false);
    expect(await verifyPasswordPbkdf2(lowIter99k, password)).toBe(false);

    // 盐或摘要长度异常必须拒绝
    const shortSalt = `${parts[0]}$${parts[1]}$${parts[2]}$abcd$${parts[4]}`;
    const shortHash = `${parts[0]}$${parts[1]}$${parts[2]}$${parts[3]}$abcd`;
    expect(await verifyPasswordPbkdf2(shortSalt, password)).toBe(false);
    expect(await verifyPasswordPbkdf2(shortHash, password)).toBe(false);

    // 畸形哈希串或空串传入 verify 必须安全返回 false 而非抛异常触发 500
    for (const malformed of ["", "not-a-valid-hash", "deadbeef:zzzz", "pbkdf2$sha256$100000$bad"]) {
      expect(await pbkdf2Handler.verify({ hash: malformed, password })).toBe(false);
      expect(await scryptHandler.verify({ hash: malformed, password })).toBe(false);
    }
  });
});
