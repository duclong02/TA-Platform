'use client';
// ADR-0016 (option A, T-012 spike): next-intl used client-side only. No locale in the URL, no
// next-intl plugin or middleware (static export, ADR-0003). The locale lives in app state:
// signed-in -> account language; before sign-in -> localStorage -> `vi` (FE-001 AC1).
import { NextIntlClientProvider } from 'next-intl';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import vi from '../../messages/vi.json';
import en from '../../messages/en.json';

export { useFormatter, useLocale, useTranslations } from 'next-intl';
export { useTerms } from './terms';

export const LOCALES = ['vi', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'vi';
/** D-09: dates are shown in Asia/Ho_Chi_Minh. */
export const TIME_ZONE = 'Asia/Ho_Chi_Minh';
export const LOCALE_STORAGE_KEY = 'tahub.locale';

declare module 'next-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof vi;
  }
}

export const catalogues: Record<Locale, typeof vi> = { vi, en };

const isLocale = (v: unknown): v is Locale => v === 'vi' || v === 'en';

/** Resolution order of ADR-0016: account language, then the stored choice, then Vietnamese. */
export function resolveLocale({
  account,
  stored,
}: {
  account?: string | null;
  stored?: string | null;
}): Locale {
  if (isLocale(account)) return account;
  if (isLocale(stored)) return stored;
  return DEFAULT_LOCALE;
}

export function readStoredLocale(): string | null {
  try {
    return globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY) ?? null;
  } catch {
    return null; // storage blocked (e.g. private mode): fall back to the default
  }
}

function storeLocale(locale: Locale): void {
  try {
    globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // ignore: the choice then lasts for this page only
  }
}

type LocaleControl = { setLocale: (l: Locale) => void };
const LocaleControlContext = createContext<LocaleControl>({ setLocale: () => {} });

export function useSetLocale(): (l: Locale) => void {
  return useContext(LocaleControlContext).setLocale;
}

export function LocaleProvider({
  initialLocale,
  accountLanguage,
  onLocaleChange,
  children,
}: {
  /** Skip resolution and start with this locale (tests). */
  initialLocale?: Locale;
  /** The signed-in user's saved language (`Session.user.language`), when known. */
  accountLanguage?: Locale | null;
  /** Called after the user switches language (the sign-in slice saves it, INT-011.1). */
  onLocaleChange?: (l: Locale) => void;
  children: ReactNode;
}) {
  // The static HTML is rendered in the default locale; the stored choice is applied after mount.
  const [locale, setLocaleState] = useState<Locale>(initialLocale ?? DEFAULT_LOCALE);

  // A layout effect, not a passive one: the account language is applied in the same commit as the
  // session change. A passive effect could run after a switch the user made in between and undo
  // it (switch to en, its answer commits, switch back to vi before the effect ran -> stuck on en
  // until the next answer, or for good if that save fails).
  useLayoutEffect(() => {
    if (initialLocale) return;
    setLocaleState(resolveLocale({ account: accountLanguage, stored: readStoredLocale() }));
  }, [initialLocale, accountLanguage]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const control = useMemo<LocaleControl>(
    () => ({
      setLocale(next) {
        setLocaleState(next);
        storeLocale(next);
        onLocaleChange?.(next);
      },
    }),
    [onLocaleChange],
  );

  return (
    <LocaleControlContext.Provider value={control}>
      <NextIntlClientProvider locale={locale} messages={catalogues[locale]} timeZone={TIME_ZONE}>
        {children}
      </NextIntlClientProvider>
    </LocaleControlContext.Provider>
  );
}
