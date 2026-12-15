import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import {
  EDGE_CACHE_OPERATION_TIMEOUT_MS,
  matchEdgeCache,
  storeInEdgeCache,
  withEdgeCacheTimeout,
} from "../src/public-cache";
import { clearTenantResolverCache } from "../src/tenant-resolver";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "prod",
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("边缘缓存超时与冷解析预检基线", () => {
  it("withEdgeCacheTimeout 对永不结束的任务按超时返回 fallback，并保留正常错误", async () => {
    const started = Date.now();
    const result = await withEdgeCacheTimeout(new Promise<never>(() => {}), "fallback", 20);
    expect(result).toBe("fallback");
    expect(Date.now() - started).toBeLessThan(500);

    await expect(
      withEdgeCacheTimeout(Promise.reject(new Error("cache failed")), "fallback", 50),
    ).rejects.toThrow("cache failed");
  });

  it("matchEdgeCache 在 caches.default.match 挂起时超时回退 null", async () => {
    vi.stubGlobal("caches", {
      default: {
        match: () => new Promise(() => {}),
      },
    });
    try {
      const started = Date.now();
      const hit = await matchEdgeCache(new Request("https://auth.example.test/cache-match"));
      expect(hit).toBeNull();
      expect(Date.now() - started).toBeLessThan(EDGE_CACHE_OPERATION_TIMEOUT_MS + 500);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("storeInEdgeCache 将挂起的 put Promise 收敛在有界 waitUntil 内", async () => {
    vi.stubGlobal("caches", {
      default: {
        put: () => new Promise(() => {}),
      },
    });
    try {
      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil(promise: Promise<unknown>) {
          pending.push(promise);
        },
        passThroughOnException() {},
      } as unknown as ExecutionContext;
      const response = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

      const started = Date.now();
      storeInEdgeCache(new Request("https://auth.example.test/cache-write"), response, ctx);
      expect(Date.now() - started).toBeLessThan(100);
      expect(pending).toHaveLength(1);

      await pending[0];
      const elapsed = Date.now() - started;
      expect(elapsed).toBeGreaterThanOrEqual(EDGE_CACHE_OPERATION_TIMEOUT_MS - 50);
      expect(elapsed).toBeLessThan(EDGE_CACHE_OPERATION_TIMEOUT_MS + 500);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("storeInEdgeCache 无 waitUntil 时不发起后台缓存写入", async () => {
    let putCalls = 0;
    vi.stubGlobal("caches", {
      default: {
        put: () => {
          putCalls += 1;
          return Promise.resolve();
        },
      },
    });
    try {
      const response = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
      storeInEdgeCache(new Request("https://auth.example.test/cache-no-ctx"), response);
      await Promise.resolve();
      expect(putCalls).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("冷解析等待 D1 时 OPTIONS 会等待路由解析，但预检路径不注册 waitUntil", async () => {
    clearTenantResolverCache();
    const domainQuery = createDeferred<Record<string, unknown>>();
    let corsQueries = 0;
    const fakeDb = {
      prepare() {
        return {
          bind() {
            return {
              first: () => domainQuery.promise,
              all: async () => {
                corsQueries += 1;
                return {
                  results: [{ originsJson: JSON.stringify(["https://app.example.test"]) }],
                };
              },
            };
          },
        };
      },
    } as unknown as D1Database;
    const testEnv = makeEnv({ DB: fakeDb });
    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    let settled = false;
    const requestPromise = worker
      .fetch(
        new Request("https://auth-cold.example.test/api/auth/sign-in/email", {
          method: "OPTIONS",
          headers: {
            origin: "https://app.example.test",
            "access-control-request-method": "POST",
          },
        }),
        testEnv,
        ctx,
      )
      .then((response) => {
        settled = true;
        return response;
      });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    expect(waitUntilPromises).toHaveLength(0);

    domainQuery.resolve({
      tenantId: "tenant-cold",
      tenantSlug: "cold",
      poolId: "pool-cold",
      poolSlug: "main",
      poolName: "Cold Pool",
      signupEnabled: 1,
      subScope: "pool",
      brandingJson: null,
      capabilitiesJson: null,
    });

    const response = await requestPromise;
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://app.example.test");
    expect(corsQueries).toBe(1);
    expect(waitUntilPromises).toHaveLength(0);
    clearTenantResolverCache();
  });
});
