// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { BandAuthError, BandAuthErrorCode } from "@band-auth/js";
import type { BandAuthLocale } from "../i18n.js";

const ERROR_TEXT_ZH: Record<string, string> = {
  step_up_required: "此高危操作需要完成 6 位 TOTP 二次验证（Step-Up）",
  STEP_UP_REQUIRED: "此高危操作需要完成 6 位 TOTP 二次验证（Step-Up）",
  two_factor_required: "请先绑定管理员 TOTP 双因素认证后再执行写操作",
  widget_token_expired: "Widget 访问令牌已过期，正在尝试自动续期",
  unauthorized: "会话或令牌已失效，请重新登录或刷新令牌",
  forbidden: "当前账号或令牌缺少执行此操作的权限",
  pool_mismatch: "目标资源不属于当前用户池，已拦截跨池操作",
  tenant_mismatch: "目标资源不属于当前租户，已拦截跨租户操作",
  identity_tombstoned: "该邮箱处于注销冷静期墓碑期内，暂不可重新创建",
  invalid_origin: "当前请求来源 Origin 不在允许白名单内",
  capability_disabled: "当前用户池未启用该项功能能力",
  conflict: "资源已存在或当前状态冲突",
  not_found: "未找到目标记录或服务端未开放该端点",
  rate_limited: "操作过于频繁，请稍后再试",
  RATE_LIMITED: "操作过于频繁，请稍后再试",
};

/** 将后端错误对象或错误码映射为可读提示文案。 */
export function mapAdminErrorMessage(error: unknown, locale: BandAuthLocale = "zh-CN"): string {
  if (error instanceof BandAuthError) {
    if (locale === "zh-CN" && ERROR_TEXT_ZH[error.code]) {
      return error.message && error.message !== error.code
        ? `${ERROR_TEXT_ZH[error.code]}（${error.message}）`
        : ERROR_TEXT_ZH[error.code]!;
    }
    return error.message || error.code;
  }
  if (error instanceof Error) {
    return error.message || (locale === "en-US" ? "Operation failed" : "操作失败");
  }
  return locale === "en-US" ? "Unknown error" : "未知错误";
}

/** 判断错误是否要求管理员完成 Step-Up TOTP 二次验证。 */
export function isStepUpRequiredError(error: unknown): boolean {
  if (!(error instanceof BandAuthError)) return false;
  return (
    error.code === BandAuthErrorCode.step_up_required ||
    error.code === "STEP_UP_REQUIRED" ||
    error.error === BandAuthErrorCode.step_up_required ||
    error.error === "STEP_UP_REQUIRED"
  );
}
