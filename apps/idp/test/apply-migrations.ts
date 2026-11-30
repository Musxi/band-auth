import { applyD1Migrations, env } from "cloudflare:test";
import { afterAll, afterEach, beforeAll } from "vitest";

// Better Auth 1.7.29 / better-call 在 workerd AsyncLocalStorage 边界中通过抛出 APIError
// 实现 302 Redirect 与 4xx HTTP 控制流，虽然 router 会立即捕获并转为正常 HTTP Response，
// workerd V8 微任务调度仍会触发瞬态 unhandledRejection。
// 此处仅忽略 3xx/4xx 控制流 APIError；任何 5xx APIError 或其他未处理异常均记录到队列中，
// 在 afterEach / afterAll 中显式抛出，确保真实 bug 100% 导致对应测试失败且 vitest 以非 0 退出。
const FILTER_KEY = "__zephBetterAuthApiErrorFilterInstalled";
const QUEUE_KEY = "__zephUnexpectedRejections";
const g = globalThis as Record<string, unknown>;

function getUnexpectedQueue(): unknown[] {
  if (!Array.isArray(g[QUEUE_KEY])) {
    g[QUEUE_KEY] = [];
  }
  return g[QUEUE_KEY] as unknown[];
}

function isExpectedBetterAuthControlFlowError(reason: unknown): boolean {
  if (!reason || typeof reason !== "object") return false;
  const candidate = reason as { name?: unknown; statusCode?: unknown };
  return (
    candidate.name === "APIError" &&
    typeof candidate.statusCode === "number" &&
    candidate.statusCode >= 300 &&
    candidate.statusCode < 500
  );
}

if (!g[FILTER_KEY] && typeof process !== "undefined" && typeof process.on === "function") {
  g[FILTER_KEY] = true;
  process.on("unhandledRejection", (reason: unknown) => {
    if (isExpectedBetterAuthControlFlowError(reason)) {
      return;
    }
    getUnexpectedQueue().push(reason);
  });
}

function flushUnexpectedRejections(): void {
  const queue = getUnexpectedQueue();
  if (queue.length === 0) return;
  const first = queue.shift();
  queue.length = 0;
  throw first instanceof Error ? first : new Error(`Unexpected unhandledRejection: ${String(first)}`);
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

afterEach(() => {
  flushUnexpectedRejections();
});

afterAll(() => {
  flushUnexpectedRejections();
});
