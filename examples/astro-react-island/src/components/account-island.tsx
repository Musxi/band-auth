import type { ReactNode } from "react";
import {
  AccountView,
  BandAuthProvider,
  type AccountViewCard,
  type BandAuthCapabilities,
  type BandAuthLocalizationOverrides,
  type BandAuthProviderProps,
} from "@band-auth/react";

export interface AccountIslandProps {
  clientId: string;
  baseUrl?: string;
  locale?: "zh-CN" | "en-US";
  themeMode?: "auto" | "light" | "dark";
  branding?: BandAuthProviderProps["brandingOverride"];
  localization?: BandAuthLocalizationOverrides;
  hiddenCards?: readonly AccountViewCard[];
  capabilities?: Partial<BandAuthCapabilities>;
  children?: ReactNode;
}

export default function AccountIsland({
  clientId,
  baseUrl = "/api/auth/band",
  locale = "zh-CN",
  themeMode = "auto",
  branding,
  localization,
  hiddenCards = ["passkeys", "apiKeys", "deleteAccount"],
  capabilities,
  children,
}: AccountIslandProps) {
  return (
    <BandAuthProvider
      baseUrl={baseUrl}
      clientId={clientId}
      locale={locale}
      themeMode={themeMode}
      brandingOverride={branding}
      localization={localization}
      capabilities={capabilities}
    >
      {children ?? <AccountView hiddenCards={hiddenCards} />}
    </BandAuthProvider>
  );
}
