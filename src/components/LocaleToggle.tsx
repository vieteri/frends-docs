'use client';

import { useLocale, useT } from '@/i18n/I18nProvider';
import type { Locale } from '@/i18n/define';
import { Segmented } from './ui';

export function LocaleToggle({ className }: { className?: string }) {
  const { locale, setLocale } = useLocale();
  const t = useT('common');
  return (
    <Segmented<Locale>
      size="sm"
      label={t('language')}
      value={locale}
      onChange={setLocale}
      className={className}
      options={[
        { value: 'fi', label: 'FI', title: 'Suomi' },
        { value: 'en', label: 'EN', title: 'English' },
      ]}
    />
  );
}
