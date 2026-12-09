import { IdpError } from "./errors.js";
import type { HttpTransport } from "./transport.js";
import type { AuthSessionResult, PasskeyCredentialsAdapter } from "./types.js";

function b64uToBytes(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = input.replaceAll("-", "+").replaceAll("_", "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToB64u(buf: ArrayBuffer | null | undefined): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let str = "";
  for (let i = 0; i < bytes.length; i += 1) {
    str += String.fromCharCode(bytes[i]!);
  }
  return btoa(str).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function resolveCredentialsAdapter(custom?: PasskeyCredentialsAdapter): PasskeyCredentialsAdapter | undefined {
  if (custom) return custom;
  if (typeof navigator !== "undefined" && navigator.credentials) {
    return navigator.credentials;
  }
  return undefined;
}

function assertWebAuthnError(code: string, message: string): never {
  throw new IdpError({
    status: 400,
    code,
    error: code,
    message,
    errorDescription: message,
  });
}

let activeConditionalController: AbortController | null = null;

/** 中止当前挂起的 Conditional Passkey 自动填充请求 */
export function abortPendingPasskeyRequest(): void {
  if (activeConditionalController) {
    try {
      activeConditionalController.abort();
    } finally {
      activeConditionalController = null;
    }
  }
}

export async function performPasskeyAuthentication(
  transport: HttpTransport,
  customCredentials?: PasskeyCredentialsAdapter,
  options?: { autoFill?: boolean; signal?: AbortSignal },
): Promise<AuthSessionResult> {
  abortPendingPasskeyRequest();

  const creds = resolveCredentialsAdapter(customCredentials);
  if (!creds?.get) {
    assertWebAuthnError("webauthn_unsupported", "当前运行时不支持 WebAuthn / Passkey 登录");
  }

  let controller: AbortController | null = null;
  let onExternalAbort: (() => void) | null = null;
  if (options?.autoFill) {
    controller = new AbortController();
    activeConditionalController = controller;
    if (options.signal) {
      onExternalAbort = () => controller?.abort();
      if (options.signal.aborted) {
        controller.abort();
      } else {
        options.signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }
  }

  const effectiveSignal = controller?.signal ?? options?.signal;

  try {
    if (effectiveSignal?.aborted) {
      const abortErr = new Error("Passkey request aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    const opts = await transport.request<Record<string, unknown>>(
      "GET",
      "/passkey/generate-authenticate-options",
    );
    if (effectiveSignal?.aborted) {
      const abortErr = new Error("Passkey request aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    if (!opts || typeof opts.challenge !== "string") {
      assertWebAuthnError("passkey_options_invalid", "无法生成 Passkey 登录质询参数");
    }

    const allowList = Array.isArray(opts.allowCredentials)
      ? (opts.allowCredentials as Array<Record<string, unknown>>)
      : [];

    const publicKey: PublicKeyCredentialRequestOptions = {
      ...(opts as unknown as PublicKeyCredentialRequestOptions),
      challenge: b64uToBytes(opts.challenge) as BufferSource,
      ...(allowList.length > 0
        ? {
            allowCredentials: allowList.map((item) => ({
              ...(item as unknown as PublicKeyCredentialDescriptor),
              id: b64uToBytes(String(item.id ?? "")) as BufferSource,
            })),
          }
        : {}),
    };

    let credential: PublicKeyCredential | null;
    try {
      credential = (await creds.get({
        publicKey,
        ...(options?.autoFill ? { mediation: "conditional" as CredentialMediationRequirement } : {}),
        ...(effectiveSignal ? { signal: effectiveSignal } : {}),
      })) as PublicKeyCredential | null;
    } catch (err) {
      if (
        options?.autoFill &&
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "NotAllowedError")
      ) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : "Passkey 登录已取消";
      assertWebAuthnError("passkey_cancelled", msg);
    }
    if (!credential) {
      assertWebAuthnError("passkey_empty", "未选择 Passkey 凭证");
    }

    const assertion = credential.response as AuthenticatorAssertionResponse;
    return await transport.request<AuthSessionResult>("POST", "/passkey/verify-authentication", {
      body: {
        response: {
          id: credential.id,
          rawId: bytesToB64u(credential.rawId),
          type: credential.type,
          authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
          response: {
            clientDataJSON: bytesToB64u(assertion.clientDataJSON),
            authenticatorData: bytesToB64u(assertion.authenticatorData),
            signature: bytesToB64u(assertion.signature),
            ...(assertion.userHandle ? { userHandle: bytesToB64u(assertion.userHandle) } : {}),
          },
        },
      },
    });
  } finally {
    if (onExternalAbort && options?.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
    if (controller && activeConditionalController === controller) {
      activeConditionalController = null;
    }
  }
}

export async function performPasskeyRegistration(
  transport: HttpTransport,
  customCredentials?: PasskeyCredentialsAdapter,
  name?: string,
): Promise<Record<string, unknown>> {
  const creds = resolveCredentialsAdapter(customCredentials);
  if (!creds?.create) {
    assertWebAuthnError("webauthn_unsupported", "当前运行时不支持 WebAuthn / Passkey 注册");
  }

  const cleanName = name?.trim();
  const opts = await transport.request<Record<string, unknown>>(
    "GET",
    "/passkey/generate-register-options",
    {
      query: cleanName ? { name: cleanName } : undefined,
    },
  );
  if (!opts || typeof opts.challenge !== "string") {
    assertWebAuthnError("passkey_options_invalid", "无法生成 Passkey 注册参数");
  }

  const userObj = (opts.user ?? {}) as Record<string, unknown>;
  const excludeList = Array.isArray(opts.excludeCredentials)
    ? (opts.excludeCredentials as Array<Record<string, unknown>>)
    : [];

  const publicKey: PublicKeyCredentialCreationOptions = {
    ...(opts as unknown as PublicKeyCredentialCreationOptions),
    challenge: b64uToBytes(opts.challenge) as BufferSource,
    user: {
      ...(userObj as unknown as PublicKeyCredentialUserEntity),
      id: b64uToBytes(String(userObj.id ?? "")) as BufferSource,
    },
    excludeCredentials: excludeList.map((item) => ({
      ...(item as unknown as PublicKeyCredentialDescriptor),
      id: b64uToBytes(String(item.id ?? "")) as BufferSource,
    })),
  };

  let credential: PublicKeyCredential | null;
  try {
    credential = (await creds.create({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Passkey 创建已取消";
    assertWebAuthnError("passkey_cancelled", msg);
  }
  if (!credential) {
    assertWebAuthnError("passkey_empty", "未获取到 Passkey 凭证");
  }

  const att = credential.response as AuthenticatorAttestationResponse;
  const transports = typeof att.getTransports === "function" ? att.getTransports() : undefined;

  return transport.request<Record<string, unknown>>("POST", "/passkey/verify-registration", {
    body: {
      name: cleanName || undefined,
      response: {
        id: credential.id,
        rawId: bytesToB64u(credential.rawId),
        type: credential.type,
        authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
        response: {
          clientDataJSON: bytesToB64u(att.clientDataJSON),
          attestationObject: bytesToB64u(att.attestationObject),
          ...(transports ? { transports } : {}),
        },
      },
    },
  });
}
