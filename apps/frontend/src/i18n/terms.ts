'use client';
// The product term for "talent" lives only in the `terms` catalogue keys (the Vietnamese word is
// waiting for the user's confirmation); messages take it as {talent}/{talents}/{talentLower}/
// {talentsLower} placeholders, so changing the term is a change to `terms.*` alone.
import { useTranslations } from 'next-intl';

export function useTerms() {
  const t = useTranslations('terms');
  return {
    talent: t('talent'),
    talents: t('talents'),
    talentLower: t('talentLower'),
    talentsLower: t('talentsLower'),
  };
}
