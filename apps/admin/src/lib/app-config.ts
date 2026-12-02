import { normalizeAppName } from "@idp/contracts";

/**
 * 平台管理台展示配置。
 * 对外展示名称统一由环境变量 VITE_APP_NAME 控制（回退 contracts 默认展示名）。
 */
export const APP_NAME = normalizeAppName(import.meta.env?.VITE_APP_NAME);
