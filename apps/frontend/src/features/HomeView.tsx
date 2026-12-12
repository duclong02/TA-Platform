'use client';
import { useTranslations } from '@/i18n';

export function HomeView() {
  const t = useTranslations('home');
  return <h1>{t('title')}</h1>;
}
