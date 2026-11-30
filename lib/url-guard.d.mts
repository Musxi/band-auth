export function sanitizeReturnTo(value: unknown, fallback?: string): string;
export function isSafePublicUrl(raw: string): boolean;
export function assertResolvedPublicHost(
  hostname: string,
  resolver: (host: string) => Promise<string | { address: string } | Array<string | { address: string }>>,
): Promise<void>;
