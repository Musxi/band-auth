/**
 * 共享 HTML 标题安全转义与应用名规范化辅助函数，供前端构建脚本复用。
 */
import { DEFAULT_APP_NAME, sanitizeOptionalAppName } from "./index.ts";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function resolveViteAppName(
  processAppName?: string,
  envAppName?: string,
): string {
  const raw = processAppName !== undefined ? processAppName : envAppName;
  return sanitizeOptionalAppName(raw) ?? DEFAULT_APP_NAME;
}
