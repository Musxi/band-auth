// 出站/回跳 URL 安全守卫（源自租户端审核 B-1 与 B-10）
// 纯函数，无第三方依赖，供 Worker 与 SDK 共用。

const ADMIN_PATH = "/admin";
const PLACEHOLDER_ORIGIN = "https://placeholder.invalid";

/**
 * 清洗 returnTo：只接受本站绝对路径。
 *
 * 关键：不能只拦 \n \r \\。WHATWG URL 解析会删除所有 Tab 与换行，
 * `/\t/evil.com` 会被浏览器解析成 `https://evil.com/`（已复现的开放重定向）。
 * 因此先用白名单正则拒绝所有控制字符/空白，再用 URL 二次解析校验 origin。
 */
export function sanitizeReturnTo(value, fallback = ADMIN_PATH) {
  if (typeof value !== "string") return fallback;
  const t = value.trim();
  if (!t) return fallback;
  // 单个 / 开头，不能是 // 或 /\；其余必须是可打印 ASCII（0x21-0x7E）
  if (!/^\/(?![\/\\])[\x21-\x7E]*$/.test(t)) return fallback;
  // %09 / %0a 等编码形式本身可通过上面的正则，但下游一旦 decodeURIComponent
  // 就会重现 Tab/换行绕过。解码后再查一次控制字符。
  const decoded = t.replace(/%[0-9a-fA-F]{2}/g, (m) =>
    String.fromCharCode(Number.parseInt(m.slice(1), 16)),
  );
  if (/[\x00-\x1f\x7f]/.test(decoded)) return fallback;
  try {
    const u = new URL(t, PLACEHOLDER_ORIGIN);
    if (u.origin !== PLACEHOLDER_ORIGIN) return fallback;
    return u.pathname + u.search;
  } catch {
    return fallback;
  }
}

const PRIVATE_IPV4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // CGNAT
  /^198\.(18|19)\./, // benchmarking
  /^192\.0\.0\./,
  /^192\.0\.2\./,
  /^198\.51\.100\./,
  /^203\.0\.113\./,
  /^224\./,
  /^240\./,
  /^255\./,
];

function isPrivateIpv4(ip) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return true;
  const octets = ip.split(".").map(Number);
  if (octets.some((n) => n > 255)) return true;
  return PRIVATE_IPV4.some((re) => re.test(ip));
}

function mappedIpv4(inner) {
  const match = inner.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return match ? match[1] : null;
}

/** 把 IPv6 文本展开为 8 个 16-bit word；非法或带 zone id 一律返回 null。 */
function expandIpv6(host) {
  if (!/^[0-9a-f:]+$/i.test(host)) return null;
  const halves = host.split("::");
  if (halves.length > 2) return null;
  const parse = (part) =>
    part ? part.split(":").map((word) => Number.parseInt(word, 16)) : [];
  const left = parse(halves[0]);
  const right = halves.length === 2 ? parse(halves[1]) : [];
  const all = [...left, ...right];
  if (all.some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff)) return null;
  if (halves.length === 1) return all.length === 8 ? all : null;
  const missing = 8 - all.length;
  if (missing < 1) return null; // "::" 必须至少压缩一个 0 段
  return [...left, ...Array(missing).fill(0), ...right];
}

/**
 * IPv6 出站 host 判定。
 * 用展开后的 word 做前缀匹配，避免 `/^2../:` 这类字符串正则把
 * `2001:0db8::1`、`3fff::1` 或压缩写法误判。
 */
function isSafePublicIpv6(host) {
  const mapped = mappedIpv4(host);
  if (mapped) return !isPrivateIpv4(mapped); // ::ffff:a.b.c.d 按 IPv4 规则
  if (/::\d+\.\d+\.\d+\.\d+$/.test(host)) return false; // IPv4-compatible 等其他映射形式
  const words = expandIpv6(host);
  if (!words) return false;
  const [a, b] = words;
  if (words.slice(0, 5).every((word) => word === 0) && b === 0xffff) return false; // 十六进制 ipv4-mapped
  if (a === 0 && b === 0) return false; // :: / ::1 / ::2 等
  if ((a & 0xfe00) === 0xfc00) return false; // fc00::/7 unique-local
  if ((a & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((a & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (a === 0x2001 && b === 0x0db8) return false; // 2001:db8::/32 documentation
  if ((a & 0xe000) === 0x2000) return true; // 2000::/3 全域单播
  return false;
}

/**
 * 字符串层出站 URL 校验（不做 DNS）。
 * Consumers: tests/regression/security.test.mjs、IdP 出站回执/盲匹配调用方。
 * 拒：非 https、IPv4/IPv6 私网/环回/链路本地/映射地址、userinfo、localhost。
 * 域名需在 fetch 前再做 DNS 解析校验（见 assertResolvedPublicHost）。
 */
export function isSafePublicUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  if (u.username || u.password) return false;

  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return false;

  if (host.includes(":")) return isSafePublicIpv6(host);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return !isPrivateIpv4(host);
  return true;
}

/**
 * DNS 解析后校验：防 `127.0.0.1.nip.io` 这类域名指向私网。
 * resolver 由调用方注入（如 (host) => dns.promises.lookup(host, {all:true})），
 * 便于测试且不绑定具体 DNS 实现。
 */
export async function assertResolvedPublicHost(hostname, resolver) {
  if (typeof resolver !== "function") throw new Error("resolver required");
  const records = await resolver(hostname);
  const list = Array.isArray(records) ? records : [records];
  if (list.length === 0) throw new Error("DNS_NO_RECORD");
  for (const record of list) {
    const address = typeof record === "string" ? record : record.address;
    if (!isSafePublicUrl(`https://${address.includes(":") ? `[${address}]` : address}/`)) {
      throw new Error("DNS_RESOLVES_TO_PRIVATE");
    }
  }
}
