import type { IdTokenClaims } from "@band-auth/oidc-client";

export interface ServerSessionRecord {
  id: string;
  sub: string;
  sid?: string | null;
  idToken?: string;
  claims: IdTokenClaims;
  /** 空闲过期时间戳（毫秒） */
  expiresAt: number;
  /** 绝对过期上限时间戳（毫秒，可选以向后兼容旧记录） */
  absoluteExpiresAt?: number;
  /** 创建时间戳（毫秒） */
  createdAt: number;
}

export interface SlidingSessionConfig {
  /** 是否启用 BFF 服务端滑动续期，默认 `true` */
  enabled?: boolean;
  /** 空闲超时（秒），默认与 `sessionTtlSec` 一致 */
  idleTtlSec?: number;
  /** 绝对过期上限（秒），默认 30 天 */
  absoluteTtlSec?: number;
  /** 触发续期的剩余空闲寿命比例阈值（0-1），默认 `0.5` */
  renewThresholdRatio?: number;
  /** 同一会话两次持久化续期写入的最小间隔（秒），默认 `60` */
  minWriteIntervalSec?: number;
}

export interface ServerSessionStore {
  get(sessionId: string): Promise<ServerSessionRecord | null>;
  set(session: ServerSessionRecord): Promise<void>;
  delete(sessionId: string): Promise<void>;
  revokeBySid(sid: string, expectedSub?: string): Promise<number>;
  revokeBySub(sub: string): Promise<number>;
  isJtiSeen?(jti: string): Promise<boolean>;
  markJtiSeen?(jti: string, expiresAtMs: number): Promise<void>;
  pruneExpired?(nowMs?: number): Promise<{ sessions: number; jtis: number }>;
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
  /** 可选时钟源（默认 Date.now） */
  now?: () => number;
}

function assertSafeIdentifier(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return name;
}

const expiredAt = (r: ServerSessionRecord, now: number) =>
  r.expiresAt <= now || (typeof r.absoluteExpiresAt === "number" && r.absoluteExpiresAt <= now);

export function memorySessionStore(nowFn: () => number = Date.now): ServerSessionStore {
  const sessions = new Map<string, ServerSessionRecord>();
  const seenJtis = new Map<string, number>();

  const sweep = (now = nowFn()) => {
    let s = 0;
    let j = 0;
    for (const [id, item] of sessions) if (expiredAt(item, now)) { sessions.delete(id); s += 1; }
    for (const [jti, exp] of seenJtis) if (exp <= now) { seenJtis.delete(jti); j += 1; }
    return { sessions: s, jtis: j };
  };

  return {
    async get(id) {
      const r = sessions.get(id);
      if (!r) return null;
      if (expiredAt(r, nowFn())) {
        sessions.delete(id);
        return null;
      }
      return r;
    },
    async set(s) {
      sweep();
      sessions.set(s.id, s);
    },
    async delete(id) {
      sessions.delete(id);
    },
    async revokeBySid(sid, expectedSub) {
      let n = 0;
      for (const [id, item] of sessions) {
        if (item.sid === sid && (expectedSub === undefined || item.sub === expectedSub)) {
          sessions.delete(id);
          n += 1;
        }
      }
      return n;
    },
    async revokeBySub(sub) {
      let n = 0;
      for (const [id, item] of sessions) if (item.sub === sub) { sessions.delete(id); n += 1; }
      return n;
    },
    async isJtiSeen(jti) {
      const exp = seenJtis.get(jti);
      if (!exp) return false;
      if (exp <= nowFn()) {
        seenJtis.delete(jti);
        return false;
      }
      return true;
    },
    async markJtiSeen(jti, exp) {
      sweep();
      seenJtis.set(jti, exp);
    },
    async pruneExpired(now = nowFn()) {
      return sweep(now);
    },
  };
}

export function d1SessionStore(
  db: D1DatabaseLike,
  tableNameOrOptions: string | D1SessionStoreOptions = {},
): ServerSessionStore {
  const opts = typeof tableNameOrOptions === "string" ? { tableName: tableNameOrOptions } : tableNameOrOptions;
  const table = assertSafeIdentifier(opts.tableName ?? "auth_server_sessions");
  const jtiTable = assertSafeIdentifier(opts.jtiTableName ?? "auth_logout_jti");
  const nowFn = opts.now ?? Date.now;
  let hasAbs = true;

  type Row = {
    id: string;
    sub: string;
    sid: string | null;
    idToken: string | null;
    claimsJson: string;
    expiresAt: number;
    createdAt: number;
    absoluteExpiresAt?: number | null;
  };

  const withFallback = async <T>(fn: (useAbs: boolean) => Promise<T>): Promise<T> => {
    if (!hasAbs) return fn(false);
    try {
      return await fn(true);
    } catch (err) {
      if (!/no such column|absoluteExpiresAt/i.test(err instanceof Error ? err.message : String(err))) throw err;
      hasAbs = false;
      return fn(false);
    }
  };

  const cols = '"id","sub","sid","idToken","claimsJson","expiresAt","createdAt"';
  const del = (t: string, cond: string, ...args: unknown[]) =>
    db.prepare(`DELETE FROM "${t}" WHERE ${cond}`).bind(...args).run();

  return {
    async get(id) {
      const row = await withFallback((a) =>
        db.prepare(`SELECT ${cols}${a ? ',"absoluteExpiresAt"' : ""} FROM "${table}" WHERE "id" = ? LIMIT 1`).bind(id).first<Row>(),
      );
      if (!row) return null;
      const absExp = row.absoluteExpiresAt != null ? Number(row.absoluteExpiresAt) : undefined;
      const now = nowFn();
      if (Number(row.expiresAt) <= now || (absExp !== undefined && absExp <= now)) {
        await del(table, '"id" = ?', id);
        return null;
      }
      let claims: IdTokenClaims;
      try {
        claims = JSON.parse(row.claimsJson) as IdTokenClaims;
      } catch {
        await del(table, '"id" = ?', id);
        return null;
      }
      return {
        id: row.id,
        sub: row.sub,
        sid: row.sid,
        ...(row.idToken ? { idToken: row.idToken } : {}),
        claims,
        expiresAt: Number(row.expiresAt),
        ...(absExp !== undefined ? { absoluteExpiresAt: absExp } : {}),
        createdAt: Number(row.createdAt),
      };
    },

    async set(s) {
      await withFallback((a) => {
        const v = [s.id, s.sub, s.sid ?? null, s.idToken ?? null, JSON.stringify(s.claims), s.expiresAt, s.createdAt];
        const sql = `INSERT INTO "${table}" (${cols}${a ? ',"absoluteExpiresAt"' : ""}) VALUES (${a ? "?,?,?,?,?,?,?,?" : "?,?,?,?,?,?,?"}) ON CONFLICT("id") DO UPDATE SET "sub"=excluded."sub","sid"=excluded."sid","idToken"=excluded."idToken","claimsJson"=excluded."claimsJson","expiresAt"=excluded."expiresAt"${a ? `,"absoluteExpiresAt"=COALESCE(excluded."absoluteExpiresAt","${table}"."absoluteExpiresAt")` : ""}`;
        return db.prepare(sql).bind(...(a ? [...v, s.absoluteExpiresAt ?? null] : v)).run();
      });
    },

    async delete(id) {
      await del(table, '"id" = ?', id);
    },

    async revokeBySid(sid, expectedSub) {
      const res =
        expectedSub !== undefined
          ? await del(table, '"sid" = ? AND "sub" = ?', sid, expectedSub)
          : await del(table, '"sid" = ?', sid);
      return Number(res.meta?.changes ?? 0);
    },

    async revokeBySub(sub) {
      return Number((await del(table, '"sub" = ?', sub)).meta?.changes ?? 0);
    },

    async isJtiSeen(jti) {
      const row = await db
        .prepare(`SELECT "jti","expiresAt" FROM "${jtiTable}" WHERE "jti" = ? LIMIT 1`)
        .bind(jti)
        .first<{ jti: string; expiresAt: number }>();
      if (!row) return false;
      if (Number(row.expiresAt) <= nowFn()) {
        await del(jtiTable, '"jti" = ?', jti);
        return false;
      }
      return true;
    },

    async markJtiSeen(jti, exp) {
      await db
        .prepare(`INSERT INTO "${jtiTable}" ("jti","expiresAt") VALUES (?,?) ON CONFLICT("jti") DO UPDATE SET "expiresAt"=excluded."expiresAt"`)
        .bind(jti, exp)
        .run();
    },

    async pruneExpired(now = nowFn()) {
      const s = await del(table, '"expiresAt" <= ?', now);
      const j = await del(jtiTable, '"expiresAt" <= ?', now);
      return { sessions: Number(s.meta?.changes ?? 0), jtis: Number(j.meta?.changes ?? 0) };
    },
  };
}
