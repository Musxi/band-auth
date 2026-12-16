/** 仅接受站内相对路径，拒绝协议相对/绝对地址、控制字符与反斜杠绕过 */
export function sanitizeReturnTo(raw: string | undefined | null, fallback = "/"): string {
  if (typeof raw !== "string") return fallback;
  const v = raw.trim();
  return !v || v[0] !== "/" || v[1] === "/" || v[1] === "\\" || /[\u0000-\u001f\u007f]/.test(v) ? fallback : v;
}

export function buildHostedFallbackUrl(options: {
  bffBasePath?: string;
  baseUrl?: string;
  clientId?: string;
  returnTo?: string;
}): string | null {
  const returnTo = sanitizeReturnTo(options.returnTo, "/");
  const query = `return_to=${encodeURIComponent(returnTo)}`;
  const rawBff = (options.bffBasePath ?? "").trim();
  if (rawBff) {
    if (/^(?:\/\/|\/\\|[a-z][a-z0-9+.-]*:|.*[\\\u0000-\u001f\u007f])/i.test(rawBff)) return null;
    const path = rawBff.replace(/\/+$/, "");
    return `${path[0] === "/" ? path : `/${path}`}/start?${query}`;
  }
  const base = (options.baseUrl ?? "").trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(base)) {
    return `${base}/login?${query}${options.clientId ? `&client_id=${encodeURIComponent(options.clientId)}` : ""}`;
  }
  return null;
}
