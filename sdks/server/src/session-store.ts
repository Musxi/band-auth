/**
 * @band-auth/server — 服务端会话存储（Memory & Cloudflare D1）。
 * 支持按 `sessionId` 读写删除，以及 Back-Channel Logout 所需的 `revokeBySid` / `revokeBySub` 与 `jti` 去重。
 */

import type { IdTokenClaims } from "@band-auth/oidc-client";

export interface ServerSessionRecord {
  id: string;
  sub: string;
  sid?: string | null;
  idToken?: string;
  claims: IdTokenClaims;
  /** 过期时间戳（毫秒） */
  expiresAt: number;
  /** 创建时间戳（毫秒） */
  createdAt: number;
}

export interface ServerSessionStore {
  get(sessionId: string): Promise<ServerSessionRecord | null>;
  set(session: ServerSessionRecord): Promise<void>;
  delete(sessionId: string): Promise<void>;
  revokeBySid(sid: string): Promise<number>;
  revokeBySub(sub: string): Promise<number>;
  isJtiSeen?(jti: string): Promise<boolean>;
  markJtiSeen?(jti: string, expiresAtMs: number): Promise<void>;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface D1SessionStoreOptions {
  /** 会话表名，默认 `auth_server_sessions` */
  tableName?: string;
  /** Back-Channel Logout jti 去重表名，默认 `auth_logout_jti` */
  jtiTableName?: string;
}

function assertSafeIdentifier(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(`非法 SQL 标识符: ${name}`);
  }
  return name;
}

/** 创建进程内内存会话存储（适用于单实例测试与本地开发）。 */
export function memorySessionStore(): ServerSessionStore {
  const sessions = new Map<string, ServerSessionRecord>();
  const seenJtis = new Map<string, number>();

  const sweepExpired = () => {
    const now = Date.now();
    for (const [id, item] of sessions) {
      if (item.expiresAt <= now) sessions.delete(id);
    }
    for (const [jti, exp] of seenJtis) {
      if (exp <= now) seenJtis.delete(jti);
    }
  };

  return {
    async get(sessionId) {
      const record = sessions.get(sessionId);
      if (!record) return null;
      if (record.expiresAt <= Date.now()) {
        sessions.delete(sessionId);
        return null;
      }
      return record;
    },

    async set(session) {
      sweepExpired();
      sessions.set(session.id, session);
    },

    async delete(sessionId) {
      sessions.delete(sessionId);
    },

    async revokeBySid(sid) {
      let count = 0;
      for (const [id, item] of sessions) {
        if (item.sid === sid) {
          sessions.delete(id);
          count += 1;
        }
      }
      return count;
    },

    async revokeBySub(sub) {
      let count = 0;
      for (const [id, item] of sessions) {
        if (item.sub === sub) {
          sessions.delete(id);
          count += 1;
        }
      }
      return count;
    },

    async isJtiSeen(jti) {
      const exp = seenJtis.get(jti);
      if (!exp) return false;
      if (exp <= Date.now()) {
        seenJtis.delete(jti);
        return false;
      }
      return true;
    },

    async markJtiSeen(jti, expiresAtMs) {
      sweepExpired();
      seenJtis.set(jti, expiresAtMs);
    },
  };
}

/** 创建 Cloudflare D1 会话存储（支持按 sid 精确吊销与 jti 防重放）。 */
export function d1SessionStore(
  db: D1DatabaseLike,
  tableNameOrOptions: string | D1SessionStoreOptions = {},
): ServerSessionStore {
  const opts =
    typeof tableNameOrOptions === "string" ? { tableName: tableNameOrOptions } : tableNameOrOptions;
  const table = assertSafeIdentifier(opts.tableName ?? "auth_server_sessions");
  const jtiTable = assertSafeIdentifier(opts.jtiTableName ?? "auth_logout_jti");

  return {
    async get(sessionId) {
      const row = await db
        .prepare(
          `SELECT "id", "sub", "sid", "idToken", "claimsJson", "expiresAt", "createdAt" FROM "${table}" WHERE "id" = ? LIMIT 1`,
        )
        .bind(sessionId)
        .first<{
          id: string;
          sub: string;
          sid: string | null;
          idToken: string | null;
          claimsJson: string;
          expiresAt: number;
          createdAt: number;
        }>();
      if (!row) return null;
      if (Number(row.expiresAt) <= Date.now()) {
        await db.prepare(`DELETE FROM "${table}" WHERE "id" = ?`).bind(sessionId).run();
        return null;
      }
      return {
        id: row.id,
        sub: row.sub,
        sid: row.sid,
        ...(row.idToken ? { idToken: row.idToken } : {}),
        claims: JSON.parse(row.claimsJson) as IdTokenClaims,
        expiresAt: Number(row.expiresAt),
        createdAt: Number(row.createdAt),
      };
    },

    async set(session) {
      await db
        .prepare(
          `INSERT INTO "${table}" ("id", "sub", "sid", "idToken", "claimsJson", "expiresAt", "createdAt")
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT("id") DO UPDATE SET
             "sub" = excluded."sub",
             "sid" = excluded."sid",
             "idToken" = excluded."idToken",
             "claimsJson" = excluded."claimsJson",
             "expiresAt" = excluded."expiresAt"`,
        )
        .bind(
          session.id,
          session.sub,
          session.sid ?? null,
          session.idToken ?? null,
          JSON.stringify(session.claims),
          session.expiresAt,
          session.createdAt,
        )
        .run();
    },

    async delete(sessionId) {
      await db.prepare(`DELETE FROM "${table}" WHERE "id" = ?`).bind(sessionId).run();
    },

    async revokeBySid(sid) {
      const res = await db.prepare(`DELETE FROM "${table}" WHERE "sid" = ?`).bind(sid).run();
      return Number(res.meta?.changes ?? 0);
    },

    async revokeBySub(sub) {
      const res = await db.prepare(`DELETE FROM "${table}" WHERE "sub" = ?`).bind(sub).run();
      return Number(res.meta?.changes ?? 0);
    },

    async isJtiSeen(jti) {
      const row = await db
        .prepare(`SELECT "jti", "expiresAt" FROM "${jtiTable}" WHERE "jti" = ? LIMIT 1`)
        .bind(jti)
        .first<{ jti: string; expiresAt: number }>();
      if (!row) return false;
      if (Number(row.expiresAt) <= Date.now()) {
        await db.prepare(`DELETE FROM "${jtiTable}" WHERE "jti" = ?`).bind(jti).run();
        return false;
      }
      return true;
    },

    async markJtiSeen(jti, expiresAtMs) {
      await db
        .prepare(
          `INSERT INTO "${jtiTable}" ("jti", "expiresAt") VALUES (?, ?)
           ON CONFLICT("jti") DO UPDATE SET "expiresAt" = excluded."expiresAt"`,
        )
        .bind(jti, expiresAtMs)
        .run();
    },
  };
}
