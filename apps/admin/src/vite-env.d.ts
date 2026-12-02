/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AUTH_API_ORIGIN?: string;
  readonly VITE_AUTH_BASE_URL?: string;
  readonly VITE_PORTAL_ORIGIN?: string;
  readonly VITE_AUTH_UI_ORIGIN?: string;
  readonly VITE_APP_NAME?: string;
  readonly VITE_UI_LOGIN_PATH?: string;
  readonly VITE_UI_ACCOUNT_PATH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
