/**
 * @band-auth/js — 手机号验证码（Phone OTP）数据层。
 */

import type { HttpTransport } from "./transport.js";
import type { AuthSessionResult } from "./types.js";

export interface SendPhoneOtpInput {
  phoneNumber: string;
}

export interface VerifyPhoneOtpInput {
  phoneNumber: string;
  code: string;
  disableSession?: boolean;
  updatePhoneNumber?: boolean;
}

export interface PhoneApi {
  sendPhoneOtp(input: SendPhoneOtpInput): Promise<{ status?: boolean; message?: string }>;
  verifyPhoneOtp(input: VerifyPhoneOtpInput): Promise<AuthSessionResult>;
}

/** 创建手机号 OTP 接口集合。 */
export function createPhoneApi(transport: HttpTransport): PhoneApi {
  return {
    sendPhoneOtp(input: SendPhoneOtpInput) {
      return transport.request<{ status?: boolean; message?: string }>(
        "POST",
        "/phone-number/send-otp",
        {
          body: { phoneNumber: input.phoneNumber.trim() },
        },
      );
    },

    verifyPhoneOtp(input: VerifyPhoneOtpInput) {
      return transport.request<AuthSessionResult>("POST", "/phone-number/verify", {
        body: {
          phoneNumber: input.phoneNumber.trim(),
          code: input.code.trim(),
          ...(input.disableSession !== undefined ? { disableSession: input.disableSession } : {}),
          ...(input.updatePhoneNumber !== undefined
            ? { updatePhoneNumber: input.updatePhoneNumber }
            : {}),
        },
      });
    },
  };
}
