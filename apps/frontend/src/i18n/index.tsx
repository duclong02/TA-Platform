'use client';
// Minimal locale holder for the T-007 skeleton. T-012 replaces the translation hook with next-intl
// (ADR-0016) and adds locale resolution; components only use `useLocale` / `useTranslations`.
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import vi from '../../messages/vi.json';
import en from '../../messages/en.json';

export type Locale = 'vi' | 'en';
export const DEFAULT_LOCALE: Locale = 'vi';

type Messages = typeof vi;
const catalogues: Record<Locale, Messages> = { vi, en };

type LocaleState = { locale: Locale; setLocale: (l: Locale) => void };
const LocaleContext = createContext<LocaleState>({ locale: DEFAULT_LOCALE, setLocale: () => {} });

export function LocaleProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale;
  children: ReactNode;
}) {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const value = useMemo(() => ({ locale, setLocale }), [locale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext).locale;
}

export function useSetLocale(): (l: Locale) => void {
  return useContext(LocaleContext).setLocale;
}

export function useTranslations<N extends keyof Messages>(namespace: N) {
  const locale = useLocale();
  const ns = catalogues[locale][namespace];
  return (key: keyof Messages[N] & string): string => String(ns[key as keyof typeof ns]);
}
