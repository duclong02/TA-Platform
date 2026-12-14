'use client';
// The product term for "talent" lives only in the `terms` catalogue keys (the Vietnamese word is
// waiting for the user's confirmation); messages take it as {talents}/{talentLower}/{talentsLower}
// placeholders, so changing the term is a change to `terms.*` alone. There is deliberately no
// capitalised singular "Talent" key: it is part of the brand "TA Talent Hub", and the E2E language
// scan (tests/e2e/src/catalogue.ts) would see the brand as an untranslated English string.
import { useTranslations } from 'next-intl';

export function useTerms() {
  const t = useTranslations('terms');
  return {
    talents: t('talents'),
    talentLower: t('talentLower'),
    talentsLower: t('talentsLower'),
  };
}
