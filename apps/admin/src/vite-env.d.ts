/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 平台认证服务地址；同源部署时留空即可 */
  readonly VITE_AUTH_BASE_URL?: string;
  /** 对外展示应用名称，默认回退 "Band Auth" */
  readonly VITE_APP_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
