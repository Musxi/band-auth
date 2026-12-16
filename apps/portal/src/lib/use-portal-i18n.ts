import { useMemo } from "react";
import {
  useLocalization,
  type BandAuthLocale,
  type BandAuthResolvedLocalization,
} from "@band-auth/react";
import { getPortalMessages, type PortalMessages } from "./portal-i18n.ts";

export interface PortalI18n {
  locale: BandAuthLocale;
  sdk: BandAuthResolvedLocalization;
  t: PortalMessages;
}

export function usePortalI18n(): PortalI18n {
  const { locale, localization } = useLocalization();
  return useMemo(
    () => ({
      locale,
      sdk: localization,
      t: getPortalMessages(locale),
    }),
    [locale, localization],
  );
}
