import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { getMe } from '../../../lib/api.server';
import { SettingsTabs } from './SettingsTabs';

/** Secțiunea „Setări”: doar pentru administratorii instituției. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const me = await getMe();
  if (me?.role !== 'admin') redirect('/');
  const t = await getTranslations('settings');
  return (
    <div className="settings stack">
      <h1>{t('title')}</h1>
      <SettingsTabs
        label={t('tabsLabel')}
        tabs={[
          { href: '/setari', label: t('tabUsers') },
          { href: '/setari/departamente', label: t('tabDepartments') },
          { href: '/setari/categorii', label: t('tabCategories') },
          { href: '/setari/sabloane', label: t('tabTemplates') },
          { href: '/setari/aspect', label: t('tabBranding') },
          { href: '/setari/date-personale', label: t('tabPrivacy') },
          ...(me.institution.features.appointments
            ? [{ href: '/setari/programari', label: t('tabAppointments') }]
            : []),
          ...(me.institution.features.registry
            ? [{ href: '/setari/registru', label: t('tabRegistry') }]
            : []),
          { href: '/setari/jurnal', label: t('tabAudit') },
        ]}
      />
      {children}
    </div>
  );
}
