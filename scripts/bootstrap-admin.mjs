#!/usr/bin/env node
/**
 * 首个平台超级管理员离线安全引导脚本。
 *
 * 用法：
 *   node scripts/bootstrap-admin.mjs --email admin@example.com [--db idp-db] [--config apps/idp/wrangler.deploy.jsonc]
 *
 * 安全设计：
 * - 纯离线生成带外 `wrangler d1 execute` 提权命令，不在脚本内直连数据库，留给运维人工核验；
 * - 严格校验邮箱、D1 数据库名与配置路径格式，拒绝单引号/分号/空白等 SQL 与 Shell 注入字符，并进行 SQL 字面量转义；
 * - 提权 SQL 强制附加 `emailVerified = 1` 条件，杜绝未验证邮箱被误提权；
 * - 提示提权后立即登录 `/admin/` 完成强制 TOTP（2FA）绑定。
 */

const DEFAULT_DB_NAME = "idp-db";
const DEFAULT_CONFIG_PATH = "apps/idp/wrangler.deploy.jsonc";

/** 严格白名单邮箱正则：仅允许常见安全字符，显式排除引号、分号、反斜杠、空白与控制字符 */
const SAFE_EMAIL_RE =
  /^[a-z0-9._%+-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** 与 scripts/render-wrangler.mjs 保持一致的 D1 数据库名白名单 */
const SAFE_DB_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/** 允许的配置文件相对/绝对路径白名单（排除 Shell 元字符） */
const SAFE_CONFIG_PATH_RE = /^[a-zA-Z0-9._/-]{1,200}$/;

function printUsage(stream = process.stdout) {
  stream.write(
    [
      "用法：",
      "  node scripts/bootstrap-admin.mjs --email <管理员邮箱> [--db <D1数据库名>] [--config <wrangler配置路径>]",
      "",
      "参数说明：",
      "  --email <email>    必填，已完成注册并验证邮箱（emailVerified = 1）的管理员真实邮箱",
      `  --db <d1-name>     可选，Cloudflare D1 数据库名称，默认 ${DEFAULT_DB_NAME}`,
      `  --config <path>    可选，wrangler 配置文件路径，默认 ${DEFAULT_CONFIG_PATH}`,
      "  -h, --help         显示本帮助信息",
      "",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  let email = "";
  let db = DEFAULT_DB_NAME;
  let config = DEFAULT_CONFIG_PATH;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--email" || arg === "--db" || arg === "--config") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`参数 ${arg} 缺少取值`);
      }
      i += 1;
      if (arg === "--email") email = next;
      else if (arg === "--db") db = next;
      else config = next;
      continue;
    }
    if (arg.startsWith("--email=")) {
      email = arg.slice("--email=".length);
      continue;
    }
    if (arg.startsWith("--db=")) {
      db = arg.slice("--db=".length);
      continue;
    }
    if (arg.startsWith("--config=")) {
      config = arg.slice("--config=".length);
      continue;
    }
    throw new Error(`不支持的参数：${arg}`);
  }

  return { email, db, config, help };
}

function validateAndNormalizeEmail(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("缺少必填参数 --email <管理员邮箱>");
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized.length > 254) {
    throw new Error("邮箱长度超过 254 字符上限");
  }
  if (/[\x00-\x1f\x7f\s'"`;\\]/.test(normalized)) {
    throw new Error("邮箱包含非法字符（禁止空白、控制字符、引号、分号或反斜杠）");
  }
  if (!SAFE_EMAIL_RE.test(normalized)) {
    throw new Error(`邮箱格式非法：${raw}`);
  }
  const [localPart, domainPart] = normalized.split("@");
  if (
    !localPart ||
    !domainPart ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..") ||
    domainPart.includes("..")
  ) {
    throw new Error(`邮箱格式非法（存在连续点或首尾点）：${raw}`);
  }
  if (domainPart === "no-reply.idp.internal" || domainPart.endsWith(".idp.internal")) {
    throw new Error("禁止对系统内部合成邮箱（*.idp.internal）授予平台超级管理员权限");
  }
  return normalized;
}

function validateDbName(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!SAFE_DB_NAME_RE.test(trimmed)) {
    throw new Error("D1 数据库名称格式非法（仅允许 1-64 位字母、数字、下划线或连字符）");
  }
  return trimmed;
}

function validateConfigPath(raw) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!SAFE_CONFIG_PATH_RE.test(trimmed) || trimmed.includes("..")) {
    throw new Error("wrangler 配置文件路径包含非法字符或越级路径（..）");
  }
  return trimmed;
}

/** SQL 字符串字面量转义（单引号双写，作为正则白名单之后的纵深防御） */
function escapeSqlLiteral(value) {
  return value.replaceAll("'", "''");
}

/** 将 SQL 命令安全包装为 POSIX Shell 单引号参数 */
function quoteShellArg(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[bootstrap-admin] 参数错误：${err instanceof Error ? err.message : String(err)}`);
    printUsage(process.stderr);
    process.exit(1);
  }

  if (parsed.help) {
    printUsage(process.stdout);
    process.exit(0);
  }

  let email;
  let dbName;
  let configPath;
  try {
    email = validateAndNormalizeEmail(parsed.email);
    dbName = validateDbName(parsed.db);
    configPath = validateConfigPath(parsed.config);
  } catch (err) {
    console.error(`[bootstrap-admin] 校验失败：${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const sqlEmail = escapeSqlLiteral(email);
  const checkSql = `SELECT "id", "email", "emailVerified", "role" FROM "user" WHERE lower("email") = '${sqlEmail}' LIMIT 2;`;
  const promoteSql = `UPDATE "user" SET "role" = 'super_admin' WHERE lower("email") = '${sqlEmail}' AND "emailVerified" = 1;`;

  const remoteCheckCmd = `npx wrangler d1 execute ${dbName} --remote --config ${configPath} --command ${quoteShellArg(checkSql)}`;
  const remotePromoteCmd = `npx wrangler d1 execute ${dbName} --remote --config ${configPath} --command ${quoteShellArg(promoteSql)}`;
  const localPromoteCmd = `npx wrangler d1 execute ${dbName} --local --config ${configPath} --command ${quoteShellArg(promoteSql)}`;

  console.log("========================================================================");
  console.log("  平台首个超级管理员（super_admin）带外安全引导命令");
  console.log("========================================================================");
  console.log(`目标管理员邮箱：${email}`);
  console.log(`目标 D1 数据库：${dbName}`);
  console.log(`Wrangler 配置 ：${configPath}`);
  console.log("");
  console.log("【前置条件】");
  console.log("1. 请先在门户注册页完成该邮箱的账号注册，并点击验证邮件完成邮箱验证（emailVerified = 1）。");
  console.log("2. 建议先执行只读查询确认仅命中目标账号且 emailVerified = 1：");
  console.log(`   ${remoteCheckCmd}`);
  console.log("");
  console.log("【生产环境带外提权命令（仅对 emailVerified = 1 的该邮箱授予 super_admin）】");
  console.log(`   ${remotePromoteCmd}`);
  console.log("");
  console.log("【本地开发 D1 提权参考命令（--local）】");
  console.log(`   ${localPromoteCmd}`);
  console.log("");
  console.log("【提权后强制安全步骤】");
  console.log("1. 再次执行上方只读查询，确认 role 已更新为 super_admin 且影响行数为 1。");
  console.log("2. 立即访问目标域名的 /admin/ 登录管理台并绑定 2FA（TOTP）：");
  console.log("   系统强制要求管理员完成 TOTP 绑定后方可执行任何后台写操作。");
  console.log("3. 生产建议至少配置两位 super_admin，以满足版本发布双人审批隔离规则。");
  console.log("========================================================================");
}

main();
