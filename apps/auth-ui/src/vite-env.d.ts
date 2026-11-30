/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 平台认证服务地址；生产为 https://auth.api.band */
  readonly VITE_AUTH_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
