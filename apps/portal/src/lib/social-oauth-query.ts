/**
 * Preserve only the original provider-signed query as documented by Better Auth 1.7.29.
 * This selects transport context, not identity or eligibility; the server verifies
 * signature, expiry, session, consent and client policy. Never sign or rewrite it here.
 */
export function readSocialOAuthQuery(params: URLSearchParams | null): string | undefined {
  if (!params) return undefined;
  const nested = params.get("oauth_query");
  if (nested) return nested;
  const signedNames = params.getAll("ba_param");
  if (!params.has("sig") || signedNames.length === 0) return undefined;
  const signed = new Set(["sig", "ba_param", ...signedNames]);
  return new URLSearchParams([...params].filter(([key]) => signed.has(key))).toString();
}
