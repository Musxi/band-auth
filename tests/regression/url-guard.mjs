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

/**
 * 字符串层出站 URL 校验（不做 DNS）。
 * 拒：非 http(s)、IPv4/IPv6 私网/环回/链路本地/映射地址、userinfo、localhost。
 * 域名需在 fetch 前再做 DNS 解析校验（见 assertResolvedPublicHost）。
 */
export function isSafePublicUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;

  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return false;

  if (host.includes(":")) {
    // IPv6 literal：保守策略——只放行明确的全域单播 2000::/3
    if (host.startsWith("::ffff:")) {
      const mapped = mappedIpv4(host);
      return mapped ? !isPrivateIpv4(mapped) : false; // 十六进制映射形式一律拒
    }
    if (host === "::1") return false;
    if (/^fe[89ab][0-9a-f]:/i.test(host)) return false; // link-local
    if (/^f[cd][0-9a-f]{2}:/i.test(host)) return false; // unique-local
    if (/^ff[0-9a-f]{2}:/i.test(host)) return false; // multicast
    if (/^2001:(db8|0):/i.test(host)) return false; // documentation
    // 仅 2000::/3 为全局单播；其余（含 ::、2001:db8 等）拒绝
    return /^2[0-9a-f][0-9a-f]:/i.test(host);
  }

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
    if (!isSafePublicUrl(`http://${address.includes(":") ? `[${address}]` : address}/`)) {
      throw new Error("DNS_RESOLVES_TO_PRIVATE");
    }
  }
}
