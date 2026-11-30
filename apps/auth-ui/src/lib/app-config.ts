/**
 * 用户认证界面展示配置。
 * 对外展示名称统一由环境变量 VITE_APP_NAME 控制，默认回退 "Band Auth"，
 * 业务组件不直接硬编码品牌文案。
 */
export const APP_NAME =
  (import.meta.env.VITE_APP_NAME as string | undefined)?.trim() || "Band Auth";
