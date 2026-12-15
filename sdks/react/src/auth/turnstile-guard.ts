export interface TurnstileCapabilityState {
  captcha: boolean;
  turnstileSiteKey: string | null;
}

export function isTurnstileRequired(capabilities: TurnstileCapabilityState): boolean {
  return Boolean(capabilities.captcha && capabilities.turnstileSiteKey);
}

export function focusTurnstileRegion(): void {
  const region = typeof document !== "undefined"
    ? document.querySelector<HTMLElement>("[data-band-auth-turnstile]")
    : null;
  region?.scrollIntoView?.({ block: "center" });
  region?.focus({ preventScroll: true });
}
