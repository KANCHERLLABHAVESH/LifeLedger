import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { DateFormatPreference } from '@/lib/supabase/database.types';
import { getNotificationPreferences } from '@/lib/supabase/services/notifications';
import { getAccountProfile } from '@/lib/supabase/services/profile';
import { getWarrantyStatus, remainingWarrantyDays, type WarrantyStatus } from '@/lib/warranties/logic';
import { calendarToday, formatAmountForDisplay, formatDateForDisplay, formatDateTimeForDisplay, todayDateOnly } from './model';

export type RegionalSettings = { preferredCurrency: string | null; dateFormat: DateFormatPreference; timeZone: string | null };

type RegionalState = RegionalSettings & {
  loaded: boolean;
  refresh: () => Promise<void>;
  formatDate: (value: string | null | undefined) => string;
  formatAmount: (amount: number, recordCurrency: string | null) => { text: string; assumed: boolean };
  /** Timestamp with time of day, in the user's time zone. */
  formatDateTime: (value: string | null | undefined) => string;
  /** Today's date (YYYY-MM-DD) in the user's time zone. */
  todayDateOnly: () => string;
  /** Warranty status and days remaining, measured from today in the user's time zone. */
  warrantyStatus: (expiryDate: string | null) => WarrantyStatus;
  daysRemaining: (expiryDate: string | null) => number | null;
};

function buildHelpers(settings: RegionalSettings) {
  return {
    formatDate: (date: string | null | undefined) => formatDateForDisplay(date, settings.dateFormat, settings.timeZone),
    formatAmount: (amount: number, currency: string | null) => formatAmountForDisplay(amount, currency, settings.preferredCurrency),
    formatDateTime: (date: string | null | undefined) => formatDateTimeForDisplay(date, settings.dateFormat, settings.timeZone),
    todayDateOnly: () => todayDateOnly(settings.timeZone),
    warrantyStatus: (expiry: string | null) => getWarrantyStatus(expiry, calendarToday(settings.timeZone)),
    daysRemaining: (expiry: string | null) => expiry ? remainingWarrantyDays(expiry, calendarToday(settings.timeZone)) : null,
  };
}

const DEFAULTS: RegionalSettings = { preferredCurrency: null, dateFormat: 'system', timeZone: null };

const RegionalContext = createContext<RegionalState>({
  ...DEFAULTS, loaded: false, refresh: async () => undefined, ...buildHelpers(DEFAULTS),
});

/** Loads the signed-in user's display preferences. Mounted only inside the authenticated area. */
export function RegionalSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<RegionalSettings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    const [profile, preferences] = await Promise.all([getAccountProfile(), getNotificationPreferences()]);
    setSettings({
      preferredCurrency: profile.data?.profile.preferred_currency ?? null,
      dateFormat: profile.data?.profile.date_format ?? 'system',
      timeZone: preferences.data?.timezone ?? null,
    });
    setLoaded(true);
  }, []);

  useEffect(() => { void refresh().catch(() => setLoaded(true)); }, [refresh]);

  const value = useMemo<RegionalState>(() => ({
    ...settings, loaded, refresh, ...buildHelpers(settings),
  }), [settings, loaded, refresh]);

  return <RegionalContext.Provider value={value}>{children}</RegionalContext.Provider>;
}

export function useRegionalSettings(): RegionalState {
  return useContext(RegionalContext);
}
