import { useEffect, useState } from "react";
import { Button, StatePanel } from "@idp/ui";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Laptop,
  Link2,
  LogOut,
  ShieldCheck,
  Trash2,
  User,
} from "lucide-react";
import {
  AccountApiError,
  accountApi,
  getAuthBaseUrl,
  listUserPasskeys,
  type AccountProfileResponse,
  type UserPasskeyItem,
} from "@/lib/auth-api";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { DeletionPanel } from "@/components/account/deletion-panel";
import { DevicesAndGrantsPanel, MethodsPanel } from "@/components/account/methods-and-devices-panel";
import { PasswordAnd2faPanel } from "@/components/account/password-and-2fa-panel";
import { ProfileAndEmailPanel } from "@/components/account/profile-and-email-panel";
import { formatDateTime, type AccountBanner, type AccountTab } from "@/components/account/types";

const ACCOUNT_TABS: Array<{ id: AccountTab; label: string; icon: typeof User }> = [
  { id: "profile", label: "资料与邮箱", icon: User },
  { id: "security", label: "密码与 2FA", icon: KeyRound },
  { id: "methods", label: "登录方式", icon: Link2 },
  { id: "devices", label: "设备与授权", icon: Laptop },
  { id: "deletion", label: "注销账号", icon: Trash2 },
];

export default function AccountPage() {
  const branding = useBranding();
  const [profile, setProfile] = useState<AccountProfileResponse | null>(null);
  const [passkeys, setPasskeys] = useState<UserPasskeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [activeTab, setActiveTab] = useState<AccountTab>("profile");
  const [banner, setBanner] = useState<AccountBanner | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    document.title = `账号自助中心 · ${branding.brandName}`;
    if (window.location.hash === "#deletion") {
      setActiveTab("deletion");
    }
  }, [branding.brandName]);

  async function loadProfile() {
    setLoading(true);
    setLoadError("");
    const loginReturnTarget = `${withPortalPrefix(PORTAL_ROUTES.login)}?return_to=${encodeURIComponent(
      withPortalPrefix(PORTAL_ROUTES.account),
    )}`;
    try {
      const sessRes = await fetch(`${getAuthBaseUrl()}/get-session`, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const sessPayload = (await sessRes.json().catch(() => null)) as { user?: { id?: string } } | null;
      if (!sessPayload?.user?.id) {
        safeNavigate(loginReturnTarget);
        return;
      }

      const [data, pkList] = await Promise.all([
        accountApi.getProfile(),
        listUserPasskeys().catch(() => []),
      ]);
      setProfile(data);
      setPasskeys(pkList);
    } catch (err) {
      if (err instanceof AccountApiError && err.status === 401) {
        safeNavigate(loginReturnTarget);
        return;
      }
      setLoadError(err instanceof Error ? err.message : "加载账号信息失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadProfile();
  }, []);

  async function handleCancelDeletion() {
    setBanner(null);
    setDeleteBusy(true);
    try {
      await accountApi.cancelDeletion();
      setBanner({ type: "success", text: "已成功撤销账号注销申请，账号恢复正常状态" });
      await loadProfile();
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "撤销注销失败" });
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleSignOut() {
    await fetch(`${getAuthBaseUrl()}/sign-out`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    safeNavigate(withPortalPrefix(PORTAL_ROUTES.login));
  }

  const secondaryText = profile?.user.isSyntheticEmail
    ? "合成占位邮箱（零发信）"
    : profile?.user.email || branding.subtitleHost || "";

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-6 sm:py-8">
      <div className="mx-auto w-full max-w-3xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={branding.brandName}
                className="h-9 max-w-[120px] shrink-0 object-contain"
              />
            ) : (
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight">账号自助中心</h1>
              <p className="truncate text-xs text-muted-foreground">
                {profile?.user.name || `${branding.brandName} 账号`}
                {secondaryText ? ` · ${secondaryText}` : ""}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => safeNavigate(withPortalPrefix("/"))}>
              返回首页
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleSignOut()}>
              <LogOut className="mr-1.5 size-3.5" aria-hidden="true" />
              退出登录
            </Button>
          </div>
        </header>

        {banner && (
          <div
            role={banner.type === "error" ? "alert" : "status"}
            aria-live="polite"
            className={`flex items-start gap-2 rounded-md border px-3.5 py-2.5 text-xs ${
              banner.type === "error"
                ? "border-destructive/40 bg-destructive/10 text-destructive"
                : "border-border bg-card text-foreground"
            }`}
          >
            {banner.type === "error" ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        {profile?.deletionRequest && (
          <div
            data-testid="deletion-cooling-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                你的账号已进入注销冷静期，预计删除时间：
                <strong>{formatDateTime(profile.deletionRequest.scheduledDeleteAt)}</strong>
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={deleteBusy}
              onClick={() => void handleCancelDeletion()}
            >
              {deleteBusy ? "处理中…" : "立即撤销注销"}
            </Button>
          </div>
        )}

        {loading && !profile ? (
          <StatePanel mode="loading" skeletonRows={3} />
        ) : loadError ? (
          <StatePanel
            mode="error"
            title="加载账号信息失败"
            description={loadError}
            actionLabel="重试加载"
            onAction={() => void loadProfile()}
          />
        ) : profile ? (
          <>
            <nav
              aria-label="自助中心功能导航"
              className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-card p-1.5"
            >
              {ACCOUNT_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setBanner(null);
                    }}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {activeTab === "profile" && (
              <ProfileAndEmailPanel profile={profile} onBanner={setBanner} onReload={loadProfile} />
            )}
            {activeTab === "security" && (
              <PasswordAnd2faPanel
                profile={profile}
                passkeys={passkeys}
                onBanner={setBanner}
                onReload={loadProfile}
              />
            )}
            {activeTab === "methods" && (
              <MethodsPanel profile={profile} onBanner={setBanner} onReload={loadProfile} />
            )}
            {activeTab === "devices" && (
              <DevicesAndGrantsPanel profile={profile} onBanner={setBanner} onReload={loadProfile} />
            )}
            {activeTab === "deletion" && (
              <DeletionPanel
                profile={profile}
                deleteBusy={deleteBusy}
                onCancelDeletion={handleCancelDeletion}
                onBanner={setBanner}
                onReload={loadProfile}
              />
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
