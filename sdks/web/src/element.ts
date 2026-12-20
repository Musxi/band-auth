import { buildHostedFallbackUrl, sanitizeReturnTo } from "./errors.js";
import type {
  BandAuthModalAppearance,
  BandAuthModalBootstrapHandle,
  BandAuthModalBootstrapOptions,
  BandAuthModalBrandingResponseLike,
  BandAuthModalErrorDetail,
  BandAuthModalOptions,
  BandAuthModalSessionPayloadLike,
  BandAuthModalSuccessDetail,
} from "./types.js";

const TAG_NAME = "band-auth-signin-modal";
const OBSERVED_ATTRIBUTES = [
  "open",
  "base-url",
  "client-id",
  "bff-base-path",
  "return-to",
  "redirect-to",
  "callback-url",
  "token",
  "locale",
  "view",
  "theme-mode",
  "hide-platform-brand",
  "close-on-backdrop",
  "csp-nonce",
] as const;

interface BootstrapModule {
  mountBandAuthModalRuntime(options: BandAuthModalBootstrapOptions): BandAuthModalBootstrapHandle;
}

let bootstrapModulePromise: Promise<BootstrapModule> | null = null;
const loadBootstrapModule = (): Promise<BootstrapModule> =>
  (bootstrapModulePromise ??= import("./modal-bootstrap.js").catch((error) => {
    bootstrapModulePromise = null;
    throw error;
  }));

const HTMLElementBase: typeof HTMLElement = (
  typeof HTMLElement !== "undefined" ? HTMLElement : class {}
) as unknown as typeof HTMLElement;

const LOADER_CSS = `:host{display:contents}.ba-web-root{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px}.ba-web-card{background:var(--card,#fff);color:var(--foreground,#0f172a);border-radius:var(--radius-md,12px);box-shadow:0 24px 64px #0f172a3d;padding:24px;width:100%;max-width:26rem;box-sizing:border-box;display:flex;flex-direction:column;gap:12px;align-items:center;text-align:center}.kf{width:28px;height:28px;border-radius:50%;border:3px solid #0f766e40;border-top-color:var(--primary,#0f766e);animation:kf .9s linear infinite}.ba-web-title{font-weight:600;margin:0}.ba-web-msg{font-size:.8125rem;margin:0;color:var(--muted-foreground,#64748b)}.ba-web-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}.ba-web-btn{border:1px solid var(--border,#e2e7f0);background:none;color:inherit;border-radius:6px;padding:8px 14px;font-size:.8125rem;cursor:pointer;text-decoration:none}.ba-web-btn-primary{background:var(--primary,#0f766e);color:var(--primary-foreground,#fff);border-color:transparent}@keyframes kf{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.kf{animation:none}}@media(max-width:640px){.ba-web-root{align-items:flex-end;padding:0}.ba-web-card{border-radius:16px 16px 0 0;max-width:100%;padding:24px 18px max(18px,env(safe-area-inset-bottom))}}`;

function parseBooleanAttribute(raw: string | null, defaultValue: boolean): boolean {
  return raw === null ? defaultValue : !["false", "0", "off"].includes(raw.trim().toLowerCase());
}

export class BandAuthSigninModalElement extends HTMLElementBase {
  static get observedAttributes(): readonly string[] {
    return OBSERVED_ATTRIBUTES;
  }

  private options: BandAuthModalOptions = {};
  private shadow: ShadowRoot | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private placeholderEl: HTMLDivElement | null = null;
  private containerEl: HTMLDivElement | null = null;
  private handle: BandAuthModalBootstrapHandle | null = null;
  private loading = false;
  private openState = false;
  private destroyed = false;
  private epoch = 0;
  private showPlaceholderOnLoad = false;
  private recoveryOnLoad = false;

  connectedCallback(): void {
    if (this.hasAttribute("open") && !this.openState && !this.destroyed) this.open();
  }

  attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void {
    if (name === "open") {
      if (newValue !== null && !this.openState) {
        this.open();
      } else if (newValue === null && this.openState && !this.internalClose) {
        this.closeInternal({ reflect: false, notify: true });
      }
      return;
    }
    this.syncAttributeToOptions(name, newValue);
    this.handle?.updateOptions();
  }

  get initialBranding(): BandAuthModalBrandingResponseLike | null | undefined {
    return this.options.initialBranding;
  }

  set initialBranding(value: BandAuthModalBrandingResponseLike | null | undefined) {
    this.options.initialBranding = value;
    this.handle?.updateOptions();
  }

  get initialSession(): BandAuthModalSessionPayloadLike | null | undefined {
    return this.options.initialSession;
  }

  set initialSession(value: BandAuthModalSessionPayloadLike | null | undefined) {
    this.options.initialSession = value;
    this.handle?.updateOptions();
  }

  get appearance(): BandAuthModalAppearance | undefined {
    return this.options.appearance;
  }

  set appearance(value: BandAuthModalAppearance | undefined) {
    this.options.appearance = value;
    this.handle?.updateOptions();
  }

  get copy(): Record<string, string> | undefined {
    return this.options.copy;
  }

  set copy(value: Record<string, string> | undefined) {
    this.options.copy = value;
    this.handle?.updateOptions();
  }

  configure(options: Partial<BandAuthModalOptions> & {
    onOpenChange?: (open: boolean) => void;
    onSuccess?: (detail: BandAuthModalSuccessDetail) => void;
    onError?: (detail: BandAuthModalErrorDetail) => void;
  }): void {
    const previous = this.options;
    this.options = { ...previous, ...options };
    this.handle?.updateOptions();
  }

  private syncAttributeToOptions(name: string, value: string | null): void {
    const o = this.options as Record<string, unknown>;
    const key = name === "callback-url" ? "callbackURL" : name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    if (name === "locale" || name === "theme-mode") {
      const allowed = name === "locale" ? ["zh-CN", "en-US"] : ["auto", "light", "dark"];
      o[key] = value !== null && allowed.includes(value) ? value : undefined;
      return;
    }
    if (name === "hide-platform-brand" || name === "close-on-backdrop") {
      o[key] = parseBooleanAttribute(value, name === "hide-platform-brand" || name === "close-on-backdrop");
      return;
    }
    o[key] = value ?? undefined;
    if (name === "csp-nonce") this.applyNonce();
  }

  getOptions(): BandAuthModalOptions {
    return { ...this.options };
  }

  private ensureShadow(): ShadowRoot {
    if (this.shadow) {
      this.ensureShadowNodes();
      return this.shadow;
    }
    const shadow = this.attachShadow({ mode: "open" });
    this.shadow = shadow;
    this.ensureShadowNodes();
    return shadow;
  }

  private ensureShadowNodes(): void {
    const shadow = this.shadow;
    if (!shadow) return;
    if (!this.styleEl) {
      this.styleEl = document.createElement("style");
      this.styleEl.setAttribute("data-band-web-loader", "");
      this.styleEl.textContent = LOADER_CSS;
      shadow.appendChild(this.styleEl);
    }
    if (!this.containerEl) {
      this.containerEl = document.createElement("div");
      this.containerEl.setAttribute("data-band-modal-root", "");
      this.containerEl.id = "band-auth-modal-root";
      this.containerEl.tabIndex = -1;
      this.containerEl.style.display = "none";
      shadow.appendChild(this.containerEl);
    }
    if (!this.placeholderEl) {
      this.placeholderEl = document.createElement("div");
      this.placeholderEl.setAttribute("data-band-web-placeholder", "");
      this.placeholderEl.style.display = "none";
      shadow.appendChild(this.placeholderEl);
    }
    this.applyNonce();
  }

  private applyNonce(): void {
    const nonce = this.options.cspNonce;
    if (!this.styleEl) return;
    if (nonce) this.styleEl.nonce = nonce;
    else this.styleEl.removeAttribute("nonce");
  }

  private contextForFallback(): { bffBasePath?: string; baseUrl?: string; clientId?: string; returnTo?: string } {
    return {
      bffBasePath: this.options.bffBasePath ?? "/api/auth",
      baseUrl: this.options.baseUrl,
      clientId: this.options.clientId,
      returnTo: sanitizeReturnTo(this.options.returnTo, "/"),
    };
  }

  private renderPlaceholder(mode: "loading" | "error", error?: BandAuthModalErrorDetail): void {
    const el = this.placeholderEl;
    if (!el) return;
    el.textContent = "";
    el.style.display = "block";
    const en = this.options.locale === "en-US";
    const root = document.createElement("div");
    root.className = "ba-web-root";
    const card = document.createElement("div");
    card.className = "ba-web-card";
    card.tabIndex = -1;
    card.setAttribute("role", mode === "error" ? "alertdialog" : "status");
    card.setAttribute("aria-live", mode === "error" ? "assertive" : "polite");
    if (mode === "loading") {
      card.setAttribute("aria-busy", "true");
      card.innerHTML = `<div class="kf" aria-hidden="true"></div><p class="ba-web-msg">${en ? "Loading sign-in…" : "正在加载登录…"}</p>`;
    } else {
      card.innerHTML = `<p class="ba-web-title">${en ? "Unable to load sign-in" : "登录组件加载失败"}</p><p class="ba-web-msg">${en ? "Check your connection and retry." : "请检查网络后重试。"}</p><div class="ba-web-actions"><button type="button" class="ba-web-btn ba-web-btn-primary" data-band-web-retry>${en ? "Retry" : "重试"}</button><a class="ba-web-btn" data-band-web-fallback>${en ? "Hosted login" : "前往托管登录页"}</a></div>`;
      card.querySelector<HTMLButtonElement>("[data-band-web-retry]")?.addEventListener("click", () => {
        this.loading = false;
        void this.startLoading();
      });
      const link = card.querySelector<HTMLAnchorElement>("[data-band-web-fallback]");
      const url = error?.hostedFallbackUrl ?? buildHostedFallbackUrl(this.contextForFallback());
      if (url && link) link.href = url;
      else link?.remove();
    }
    root.appendChild(card);
    el.appendChild(root);
    queueMicrotask(() => (mode === "error" ? card.querySelector<HTMLElement>("[data-band-web-retry]") : card)?.focus());
  }

  private hidePlaceholder(): void {
    if (!this.placeholderEl) return;
    this.placeholderEl.style.display = "none";
    this.placeholderEl.textContent = "";
  }

  private pendingLogout?: Promise<void>;

  private async ensureBootstrap(): Promise<BandAuthModalBootstrapHandle> {
    if (this.destroyed) throw new Error("BandAuth modal element was destroyed");
    if (this.handle) return this.handle;
    const shadow = this.ensureShadow();
    const container = this.containerEl!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const mod = await Promise.race([
      loadBootstrapModule(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Modal module loading timed out")), 5000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (this.handle) return this.handle;
    if (this.destroyed) throw new Error("BandAuth modal element was destroyed");
    const handle = mod.mountBandAuthModalRuntime({
      host: this,
      container,
      getOptions: () => this.getOptions(),
      onOpenChange: (next) => this.handleRuntimeOpenChange(next),
      onSuccess: (detail) => this.handleSuccess(detail),
      onError: (detail) => this.handleError(detail),
    });
    this.handle = handle;
    this.containerEl!.style.display = "block";
    shadow.appendChild(container);
    return handle;
  }

  private handleRuntimeOpenChange(next: boolean): void {
    if (!next && this.openState) {
      this.closeInternal({ reflect: true, notify: true });
    }
  }

  private handleSuccess(detail: BandAuthModalSuccessDetail): void {
    const options = this.options;
    this.dispatchEvent(new CustomEvent("success", { detail, bubbles: true, composed: true }));
    options.onSuccess?.(detail);
    this.closeInternal({ reflect: true, notify: true });
  }

  private handleError(detail: BandAuthModalErrorDetail): void {
    this.dispatchEvent(new CustomEvent("error", { detail, bubbles: true, composed: true }));
    this.options.onError?.(detail);
  }

  private async startLoading(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    const epoch = this.epoch;
    this.ensureShadow();
    this.hidePlaceholder();
    this.renderPlaceholder("loading");
    try {
      const handle = await this.ensureBootstrap();
      if (epoch !== this.epoch || this.destroyed) return;
      this.loading = false;
      this.hidePlaceholder();
      if (this.showPlaceholderOnLoad) {
        this.showPlaceholderOnLoad = false;
        this.openState = true;
      }
      handle.setOpen(this.openState);
      if (this.recoveryOnLoad) {
        this.recoveryOnLoad = false;
        handle.openSessionExpired();
      }
    } catch (error) {
      if (epoch !== this.epoch || this.destroyed) return;
      this.loading = false;
      const detail: BandAuthModalErrorDetail = {
        name: "ModalLoaderError",
        message: error instanceof Error ? error.message : String(error),
        code: "modal_chunk_load_failed",
        category: "network",
        retryable: true,
        i18nKey: "errors.network",
        hostedFallbackUrl: buildHostedFallbackUrl(this.contextForFallback()),
      };
      this.renderPlaceholder("error", detail);
      this.handleError(detail);
    }
  }

  open(): void {
    this.openInternal(false);
  }

  private openInternal(recovery: boolean): void {
    if (this.destroyed) this.destroyed = false;
    this.recoveryOnLoad = recovery;
    const wasOpen = this.openState;
    this.openState = true;
    if (!this.hasAttribute("open")) this.setAttribute("open", "");
    if (!wasOpen) this.notifyOpenChange(true);
    this.ensureShadow();
    if (this.handle) {
      this.hidePlaceholder();
      this.handle.updateOptions();
      this.handle.setOpen(true);
      if (recovery) {
        this.recoveryOnLoad = false;
        this.handle.openSessionExpired();
      }
      return;
    }
    this.showPlaceholderOnLoad = true;
    void this.startLoading();
  }

  private internalClose = false;
  close(): void {
    this.closeInternal({ reflect: true, notify: true });
  }

  private closeInternal(opts: { reflect: boolean; notify: boolean }): void {
    const wasOpen = this.openState;
    this.openState = false;
    this.showPlaceholderOnLoad = false;
    this.recoveryOnLoad = false;
    if (opts.reflect && this.hasAttribute("open")) {
      this.internalClose = true;
      try {
        this.removeAttribute("open");
      } finally {
        this.internalClose = false;
      }
    }
    this.handle?.setOpen(false);
    this.hidePlaceholder();
    if (wasOpen && opts.notify) this.notifyOpenChange(false);
  }

  private notifyOpenChange(open: boolean): void {
    const detail = { open };
    this.dispatchEvent(new CustomEvent("open-change", { detail, bubbles: true, composed: true }));
    this.options.onOpenChange?.(open);
  }

  async refreshSession(): Promise<void> {
    const handle = await this.ensureBootstrap();
    await handle.refreshSession();
  }

  async signOut(): Promise<void> {
    this.pendingLogout ??= this.ensureBootstrap()
      .then((handle) => handle.signOut())
      .finally(() => { this.pendingLogout = undefined; });
    return this.pendingLogout;
  }

  async openSessionExpired(): Promise<void> {
    this.openInternal(true);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.epoch += 1;
    this.loading = false;
    this.showPlaceholderOnLoad = false;
    try {
      this.handle?.destroy();
    } finally {
      this.handle = null;
      this.openState = false;
      if (this.hasAttribute("open")) {
        this.internalClose = true;
        try {
          this.removeAttribute("open");
        } finally {
          this.internalClose = false;
        }
      }
      if (this.shadow) {
        this.shadow.textContent = "";
      }
      this.styleEl = null;
      this.placeholderEl = null;
      this.containerEl = null;
    }
  }
}

export function defineBandAuthElements(): void {
  if (typeof customElements === "undefined") return;
  if (customElements.get(TAG_NAME)) return;
  customElements.define(TAG_NAME, BandAuthSigninModalElement);
}

export function createBandAuthModalElement(): BandAuthSigninModalElement {
  defineBandAuthElements();
  if (typeof document === "undefined") {
    throw new Error("band-auth-signin-modal requires a DOM environment");
  }
  return document.createElement(TAG_NAME) as BandAuthSigninModalElement;
}
