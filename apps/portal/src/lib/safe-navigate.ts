const SAFE_RELATIVE_PATH = /^\/(?![\/\\])[\x21-\x7E]*$/;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/**
 * 校验跳转目标是否安全（纵深防御）：
 * - 拒绝非字符串、空字符串、控制字符；
 * - 相对路径只允许单斜杠开头的本站路径；
 * - 绝对 URL 只允许 https（本地开发允许 http://localhost 或 http://127.0.0.1），禁止 userinfo。
 */
export function isSafeNavigateUrl(raw: unknown, currentOrigin?: string): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS.test(trimmed)) return false;

  if (trimmed.startsWith("/")) {
    if (!SAFE_RELATIVE_PATH.test(trimmed)) return false;
    const decoded = trimmed.replace(/%[0-9a-fA-F]{2}/g, (m) =>
      String.fromCharCode(Number.parseInt(m.slice(1), 16)),
    );
    if (CONTROL_CHARS.test(decoded)) return false;
    try {
      const baseOrigin = new URL(currentOrigin || "https://placeholder.invalid").origin;
      const parsed = new URL(trimmed, baseOrigin);
      return parsed.origin === baseOrigin;
    } catch {
      return false;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === "https:") return true;
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return true;
  }
  return false;
}

export function safeNavigate(raw: string): boolean {
  const origin = typeof window !== "undefined" ? window.location.origin : undefined;
  if (!isSafeNavigateUrl(raw, origin)) return false;
  window.location.assign(raw);
  return true;
}
