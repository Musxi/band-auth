/**
 * 统一出站/回跳 URL 与私网/IPv6 地址安全守卫（单一真相源）。
 * 供 Worker、@idp/governance、SDK 与脚本共同复用，避免多处重复维护导致规则漂移。
 */

const DEFAULT_RETURN_TO_FALLBACK = "/admin";
const PLACEHOLDER_ORIGIN = "https://placeholder.invalid";

/**
 * 清洗 returnTo：只接受本站绝对路径，拦截控制字符、编码绕过及协议相对跳转。
 */
export function sanitizeReturnTo(
  value: unknown,
  fallback: string = DEFAULT_RETURN_TO_FALLBACK,
): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  if (!/^\/(?![/\\])[\x21-\x7E]*$/.test(trimmed)) return fallback;
  if (trimmed.includes("\\") || /%5c/i.test(trimmed)) return fallback;
  const decoded = trimmed.replace(/%[0-9a-fA-F]{2}/g, (match) =>
    String.fromCharCode(Number.parseInt(match.slice(1), 16)),
  );
  if (/[\x00-\x1f\x7f\\]/.test(decoded)) return fallback;
  try {
    const parsed = new URL(trimmed, PLACEHOLDER_ORIGIN);
    if (parsed.origin !== PLACEHOLDER_ORIGIN) return fallback;
    if (/%2f|%5c/i.test(parsed.pathname)) return fallback;
    const normalized = parsed.pathname + parsed.search;
    if (
      !normalized.startsWith("/") ||
      normalized.startsWith("//") ||
      normalized.startsWith("/\\") ||
      /[\x00-\x1f\x7f\\]/.test(normalized)
    ) {
      return fallback;
    }
    return normalized;
  } catch {
    return fallback;
  }
}

export function isLocalhostHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1";
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isPrivateIpv4Octets([a, b, c]: [number, number, number, number]): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function expandIpv6Words(host: string): number[] | null {
  if (!/^[0-9a-f:]+$/i.test(host)) return null;
  const halves = host.split("::");
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] =>
    part ? part.split(":").map((word) => Number.parseInt(word, 16)) : [];
  const left = parsePart(halves[0]!);
  const right = halves.length === 2 ? parsePart(halves[1]!) : [];
  const all = [...left, ...right];
  if (all.some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff)) return null;
  if (halves.length === 1) return all.length === 8 ? all : null;
  const missing = 8 - all.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

/**
 * 判定主机名是否为回环、私有网段、云元数据、隧道段或保留地址。
 * 同时拒绝 FQDN 尾点主机名及全部 IPv4-mapped / 6to4 / Teredo / 文档保留 IPv6 段。
 */
export function isPrivateOrReservedHost(hostname: string): boolean {
  const raw = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!raw || raw.endsWith(".")) return true;

  if (
    raw === "localhost" ||
    raw.endsWith(".localhost") ||
    raw.endsWith(".local") ||
    raw.endsWith(".internal") ||
    raw === "metadata" ||
    raw === "metadata.google.internal"
  ) {
    return true;
  }

  const ipv4 = parseIpv4Octets(raw);
  if (ipv4) {
    return isPrivateIpv4Octets(ipv4);
  }

  if (raw.includes(":")) {
    if (raw === "::" || raw === "::1") return true;
    if (/^(?:0*:)*ffff:\d{1,3}(?:\.\d{1,3}){3}$/.test(raw)) return true;
    if (/::\d{1,3}(?:\.\d{1,3}){3}$/.test(raw)) return true;

    const words = expandIpv6Words(raw);
    if (!words) return true;
    const [a, b, c, d] = words as [number, number, number, number, number, number, number, number];

    if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) return true; // ::ffff:0:0/96
    if (a === 0 && b === 0) return true; // ::/32
    if (a === 0x0100 && b === 0 && c === 0 && d === 0) return true; // 0100::/64 discard
    if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((a & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (a === 0x2002) return true; // 2002::/16 6to4
    if (a === 0x2001) {
      if (b === 0x0000) return true; // 2001:0000::/32 Teredo
      if (b === 0x0002 && c === 0x0000) return true; // 2001:0002::/48 benchmarking
      if ((b & 0xfff0) === 0x0010 || (b & 0xfff0) === 0x0020) return true; // ORCHID / ORCHIDv2
      if (b === 0x0db8) return true; // 2001:db8::/32 documentation
    }
    if ((a & 0xe000) !== 0x2000) return true; // 仅放行 2000::/3 全域单播
    return false;
  }

  return false;
}

/**
 * 字符串层出站 URL 校验（不做 DNS）。
 * 拒：非 https、IPv4/IPv6 私网/环回/链路本地/映射/隧道地址、userinfo、localhost、尾点主机名。
 */
export function isSafePublicUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  return !isPrivateOrReservedHost(parsed.hostname);
}

export type DnsResolver = (
  hostname: string,
) => Promise<string | { address: string } | Array<string | { address: string }>>;

const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * 构建基于 Cloudflare DoH（https://cloudflare-dns.com/dns-query）的默认安全 DNS 解析器：
 * - IPv4/IPv6 字面量直接返回供后续公网校验；
 * - 域名并发查询 A/AAAA 记录（短超时），任意异常或空解析按 fail-closed 抛错拒绝。
 */
export function createCloudflareDohResolver(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2500,
): DnsResolver {
  return async (hostname: string): Promise<string[]> => {
    const cleanHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!cleanHost) throw new Error("DNS_EMPTY_HOST");
    if (IPV4_LITERAL_RE.test(cleanHost) || cleanHost.includes(":")) {
      return [cleanHost];
    }

    const queryType = async (rrType: "A" | "AAAA"): Promise<string[]> => {
      const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(cleanHost)}&type=${rrType}`;
      const res = await fetchImpl(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: "application/dns-json" },
      });
      try {
        if (!res.ok) {
          throw new Error(`DNS_DOH_HTTP_${res.status}`);
        }
        const payload = (await res.json()) as {
          Status?: number;
          Answer?: Array<{ type?: number; data?: string }>;
        };
        if (typeof payload?.Status === "number" && payload.Status !== 0) {
          return [];
        }
        const expectedType = rrType === "A" ? 1 : 28;
        return (payload.Answer ?? [])
          .filter((ans) => ans.type === expectedType && typeof ans.data === "string" && ans.data.trim())
          .map((ans) => ans.data!.trim());
      } finally {
        await res.body?.cancel().catch(() => {});
      }
    };

    const [v4Res, v6Res] = await Promise.allSettled([queryType("A"), queryType("AAAA")]);
    const addresses: string[] = [];
    if (v4Res.status === "fulfilled") addresses.push(...v4Res.value);
    if (v6Res.status === "fulfilled") addresses.push(...v6Res.value);

    if (addresses.length === 0) {
      throw new Error("DNS_DOH_NO_PUBLIC_RECORD");
    }
    return addresses;
  };
}

/**
 * DNS 解析后校验：防止域名解析指向私网或回环地址。
 */
export async function assertResolvedPublicHost(
  hostname: string,
  resolver: DnsResolver,
): Promise<void> {
  if (typeof resolver !== "function") throw new Error("resolver required");
  const records = await resolver(hostname);
  const list = Array.isArray(records) ? records : [records];
  if (list.length === 0) throw new Error("DNS_NO_RECORD");
  for (const record of list) {
    const address = typeof record === "string" ? record : record.address;
    const url = `https://${address.includes(":") ? `[${address}]` : address}/`;
    if (!isSafePublicUrl(url)) {
      throw new Error("DNS_RESOLVES_TO_PRIVATE");
    }
  }
}
