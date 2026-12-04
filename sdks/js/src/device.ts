/**
 * @band-auth/js — RFC 8628 设备授权流（Device Authorization Grant）数据层。
 */

import type { HttpTransport } from "./transport.js";
import type { AuthSessionResult } from "./types.js";

export interface DeviceCodeInput {
  clientId?: string;
  client_id?: string;
  scope?: string;
  userId?: string;
  user_id?: string;
}

export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

export interface DevicePollTokenInput {
  deviceCode?: string;
  device_code?: string;
  clientId?: string;
  client_id?: string;
}

export interface DeviceInfoResponse {
  user_code?: string;
  userCode?: string;
  client_id?: string;
  clientId?: string;
  scope?: string;
  status?: string;
}

export interface DeviceApi {
  requestCode(input?: DeviceCodeInput): Promise<DeviceCodeResponse>;
  pollToken(input: DevicePollTokenInput): Promise<AuthSessionResult>;
  getInfo(input: string | { userCode: string }): Promise<DeviceInfoResponse>;
  approve(input: string | { userCode: string }): Promise<{ success: boolean }>;
  deny(input: string | { userCode: string }): Promise<{ success: boolean }>;
}

/** 创建设备授权流 API 集合。 */
export function createDeviceApi(transport: HttpTransport): DeviceApi {
  return {
    requestCode(input = {}) {
      const clientId = (input.client_id ?? input.clientId ?? transport.clientId)?.trim();
      const userId = (input.user_id ?? input.userId)?.trim();
      return transport.request<DeviceCodeResponse>("POST", "/device/code", {
        body: {
          ...(clientId ? { client_id: clientId } : {}),
          ...(input.scope ? { scope: input.scope } : {}),
          ...(userId ? { user_id: userId } : {}),
        },
      });
    },

    pollToken(input) {
      const deviceCode = (input.device_code ?? input.deviceCode ?? "").trim();
      const clientId = (input.client_id ?? input.clientId ?? transport.clientId)?.trim();
      return transport.request<AuthSessionResult>("POST", "/device/token", {
        body: {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: deviceCode,
          ...(clientId ? { client_id: clientId } : {}),
        },
      });
    },

    getInfo(input) {
      const userCode = (typeof input === "string" ? input : input.userCode).trim();
      return transport.request<DeviceInfoResponse>("GET", "/device", {
        query: { user_code: userCode },
      });
    },

    approve(input) {
      const userCode = (typeof input === "string" ? input : input.userCode).trim();
      return transport.request<{ success: boolean }>("POST", "/device/approve", {
        body: { userCode },
      });
    },

    deny(input) {
      const userCode = (typeof input === "string" ? input : input.userCode).trim();
      return transport.request<{ success: boolean }>("POST", "/device/deny", {
        body: { userCode },
      });
    },
  };
}
