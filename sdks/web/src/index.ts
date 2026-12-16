import { createBandAuthModalElement, defineBandAuthElements } from "./element.js";
import type { BandAuthModalController, BandAuthModalOptions } from "./types.js";

export { defineBandAuthElements, BandAuthSigninModalElement } from "./element.js";
export type {
  BandAuthModalAppearance,
  BandAuthModalBrandingConfigLike,
  BandAuthModalBrandingResponseLike,
  BandAuthModalController,
  BandAuthModalErrorDetail,
  BandAuthModalLocale,
  BandAuthModalOptions,
  BandAuthModalSessionPayloadLike,
  BandAuthModalSuccessDetail,
  BandAuthModalThemeMode,
  BandAuthModalView,
} from "./types.js";
export { buildHostedFallbackUrl, sanitizeReturnTo } from "./errors.js";

/** 将 `<band-auth-signin-modal>` 挂载到目标容器；选择器未命中时抛出明确错误 */
export function mountBandAuthModal(
  target: Element | string,
  options: BandAuthModalOptions = {},
): BandAuthModalController {
  if (typeof document === "undefined") {
    throw new Error("mountBandAuthModal requires a DOM environment");
  }
  const host =
    typeof target === "string" ? document.querySelector<Element>(target) : target;
  if (!host) {
    throw new Error(`mountBandAuthModal: target not found (${String(target)})`);
  }
  const element = createBandAuthModalElement();
  element.configure(options);
  host.appendChild(element);
  const controller: BandAuthModalController = {
    element,
    open: () => element.open(),
    close: () => element.close(),
    destroy: () => {
      element.destroy();
      element.remove();
    },
    refreshSession: () => element.refreshSession(),
    signOut: () => element.signOut(),
    openSessionExpired: () => element.openSessionExpired(),
  };
  if (options.autoOpen) controller.open();
  return controller;
}

if (typeof window !== "undefined" && typeof customElements !== "undefined") {
  defineBandAuthElements();
}
