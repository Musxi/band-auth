import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll } from "vitest";

// Better Auth 1.7.29 / better-call 在 workerd AsyncLocalStorage 边界中通过抛出 APIError
// 实现 302 Redirect 与 4xx HTTP 控制流，虽然 router 会立即捕获并转为正常 HTTP Response，
// workerd V8 微任务调度仍会触发瞬态 unhandledRejection。
// 此处仅忽略该控制流 APIError；任何其他未处理异常均通过微任务重新抛出为 uncaughtException，
// 确保真实 bug 照常导致测试失败。
const FILTER_KEY = "__zephBetterAuthApiErrorFilterInstalled";
const g = globalThis as Record<string, unknown>;
if (!g[FILTER_KEY] && typeof process !== "undefined" && typeof process.on === "function") {
  g[FILTER_KEY] = true;
  process.on("unhandledRejection", (reason: unknown) => {
    const candidate = reason as { name?: string; statusCode?: number } | null;
    if (
      candidate &&
      typeof candidate === "object" &&
      candidate.name === "APIError" &&
      typeof candidate.statusCode === "number"
    ) {
      return;
    }
    queueMicrotask(() => {
      throw reason instanceof Error ? reason : new Error(String(reason));
    });
  });
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});
