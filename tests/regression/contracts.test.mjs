// 平台自有纯函数回归（D3 / 可靠性层）。
// Node 22 可直接 import TypeScript（类型剥离），无需额外 loader。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ZephError,
  isZephError,
  assertPreviewRequestedBy,
  resolveActorUserId,
} from "../../packages/contracts/src/index.ts";
import { nextRetryDelay, logoutTokenPolicy } from "../../packages/events/src/index.ts";

// ---------------------------------------------------------------------------
// pairwise 反查（P0-1）
// ---------------------------------------------------------------------------
const deriver = { derive: (userId, sector) => `sub:${sector}.${userId}` };

test("TC-CONTRACT-sub-lookup: 命中返回 user_id（支持 tenant 与 site sector）", () => {
  assert.equal(
    resolveActorUserId("sub:site-a.example.u1", [
      { userId: "u0", sector: "site-a.example" },
      { userId: "u1", sector: "site-a.example" },
    ], deriver),
    "u1",
  );
  assert.equal(
    resolveActorUserId("sub:tenant-tlpu.u2", [
      { userId: "u1", sector: "tenant-tlpu" },
      { userId: "u2", sector: "tenant-tlpu" },
    ], deriver),
    "u2",
  );
});

test("TC-CONTRACT-sub-lookup: 未命中 / 超上限返回 null", () => {
  assert.equal(resolveActorUserId("sub:site-a.example.missing", [{ userId: "u1", sector: "site-a.example" }], deriver), null);
  const tooMany = Array.from({ length: 11 }, (_, i) => ({ userId: `u${i}`, sector: "site-a.example" }));
  assert.equal(resolveActorUserId("sub:site-a.example.u0", tooMany, deriver), null);
});

// ---------------------------------------------------------------------------
// outbox 重试与 logout token 语义（FR-B42/B43）
// ---------------------------------------------------------------------------
test("TC-CONTRACT-outbox: 重试退避节奏", () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(nextRetryDelay), [0, 60_000, 300_000, 1_500_000, null]);
});

test("TC-CONTRACT-backchannel: 只有会话级撤销带 sid", () => {
  assert.deepEqual(logoutTokenPolicy("session_revoked"), {
    scope: "single_session",
    includeSid: true,
  });
  for (const type of ["account_deleted", "account_banned", "session_revoked", "tenant_blocked", "authorization_revoked"]) {
    const policy = logoutTokenPolicy(type);
    assert.equal(policy.includeSid, type === "session_revoked");
  }
});

// ---------------------------------------------------------------------------
// 错误与预演身份守卫（P2）
// ---------------------------------------------------------------------------
test("TC-CONTRACT-error: isZephError 跨包实例可识别", () => {
  const real = new ZephError("forbidden", "no access");
  assert.equal(isZephError(real), true);
  // 模拟另一份打包产物：instanceof 会失败，但结构守卫仍能识别
  const foreign = Object.assign(new Error("no access"), {
    name: "ZephError",
    code: "forbidden",
    toBody: () => ({ error: "forbidden", errorDescription: "no access" }),
  });
  assert.equal(foreign instanceof ZephError, false);
  assert.equal(isZephError(foreign), true);
  assert.equal(isZephError(new Error("plain")), false);
  assert.equal(isZephError(null), false);
});

test("TC-CONTRACT-preview: requestedBy 与 actorSub 必须一致", () => {
  const ticket = {
    id: "t1",
    issuer: "https://auth.api.band",
    clientId: "site-a",
    redirectUri: "https://site-a.example/cb",
    requestedBy: "admin-1",
    status: "pending",
    createdAt: "2026-11-30T00:00:00.000Z",
  };
  assert.doesNotThrow(() => assertPreviewRequestedBy(ticket, "admin-1"));
  assert.throws(() => assertPreviewRequestedBy(ticket, "admin-2"), ZephError);
  assert.throws(() => assertPreviewRequestedBy(ticket, ""), ZephError);
  const legacy = { ...ticket, requestedBy: undefined };
  assert.doesNotThrow(() => assertPreviewRequestedBy(legacy, "admin-2"));
});
