import { AUTH_BASE_URL, normalizeAuthMessage, postAuthJson, type ApiResult } from "./http.ts";

function b64uToBytes(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = input.replaceAll("-", "+").replaceAll("_", "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToB64u(buf: ArrayBuffer | null | undefined): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let str = "";
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]!);
  return btoa(str).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export interface UserPasskeyItem {
  id: string;
  name?: string | null;
  credentialID: string;
  deviceType: string;
  backedUp: boolean;
  createdAt?: string | null;
}

export async function listUserPasskeys(): Promise<UserPasskeyItem[]> {
  try {
    const res = await fetch(`${AUTH_BASE_URL}/passkey/list-user-passkeys`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as
      | UserPasskeyItem[]
      | { passkeys?: UserPasskeyItem[] }
      | null;
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.passkeys)) return data.passkeys;
    return [];
  } catch {
    return [];
  }
}

export async function registerPasskeyCredential(name?: string): Promise<ApiResult> {
  if (typeof navigator === "undefined" || !navigator.credentials?.create) {
    return { ok: false, message: "当前浏览器不支持 WebAuthn / Passkey" };
  }
  const qs = name ? `?name=${encodeURIComponent(name)}` : "";
  const optRes = await fetch(`${AUTH_BASE_URL}/passkey/generate-register-options${qs}`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const opts = (await optRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!optRes.ok || !opts || typeof opts.challenge !== "string") {
    return {
      ok: false,
      message: normalizeAuthMessage(opts, optRes.status, "无法生成 Passkey 注册参数"),
    };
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
    credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Passkey 创建已取消" };
  }
  if (!credential) return { ok: false, message: "未获取到 Passkey 凭证" };

  const att = credential.response as AuthenticatorAttestationResponse;
  const transports = typeof att.getTransports === "function" ? att.getTransports() : undefined;
  const payload = {
    name: name?.trim() || undefined,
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
  };
  return postAuthJson("/passkey/verify-registration", payload, "Passkey 注册校验失败");
}

export async function signInWithPasskeyCredential(): Promise<ApiResult> {
  if (typeof navigator === "undefined" || !navigator.credentials?.get) {
    return { ok: false, message: "当前浏览器不支持 WebAuthn / Passkey" };
  }
  const optRes = await fetch(`${AUTH_BASE_URL}/passkey/generate-authenticate-options`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const opts = (await optRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!optRes.ok || !opts || typeof opts.challenge !== "string") {
    return {
      ok: false,
      message: normalizeAuthMessage(opts, optRes.status, "无法生成 Passkey 登录质询"),
    };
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
    credential = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Passkey 登录已取消" };
  }
  if (!credential) return { ok: false, message: "未选择 Passkey 凭证" };

  const assertion = credential.response as AuthenticatorAssertionResponse;
  const payload = {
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
  };
  return postAuthJson("/passkey/verify-authentication", payload, "Passkey 验证失败");
}

export async function deletePasskeyCredential(id: string): Promise<ApiResult> {
  return postAuthJson("/passkey/delete-passkey", { id }, "删除 Passkey 失败");
}
