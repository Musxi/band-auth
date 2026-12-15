export function isAbsoluteHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** 仅接受站内相对路径，拒绝协议相对/绝对地址、控制字符与反斜杠绕过 */
export function sanitizeReturnTo(raw: string | undefined | null, fallback = "/"): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}

export function buildHostedFallbackUrl(options: {
  bffBasePath?: string;
  baseUrl?: string;
  clientId?: string;
  returnTo?: string;
}): string | null {
  const returnTo = sanitizeReturnTo(options.returnTo, "/");
  const query = `return_to=${encodeURIComponent(returnTo)}`;
  const rawBff = (options.bffBasePath ?? "").trim().replace(/\/+$/, "");
  if (rawBff) {
    const bff = rawBff.startsWith("/") ? rawBff : `/${rawBff}`;
    return `${bff}/start?${query}`;
  }
  const base = (options.baseUrl ?? "").trim().replace(/\/+$/, "");
  if (base && isAbsoluteHttpUrl(base)) {
    return `${base}/login?return_to=${encodeURIComponent(returnTo)}${options.clientId ? `&client_id=${encodeURIComponent(options.clientId)}` : ""}`;
  }
  return null;
}
