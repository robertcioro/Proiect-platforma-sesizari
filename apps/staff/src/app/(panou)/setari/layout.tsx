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
          { href: '/setari', label: t('tabUsers'), hint: t('hintUsers') },
          { href: '/setari/departamente', label: t('tabDepartments'), hint: t('hintDepartments') },
          { href: '/setari/categorii', label: t('tabCategories'), hint: t('hintCategories') },
          { href: '/setari/sabloane', label: t('tabTemplates'), hint: t('hintTemplates') },
          { href: '/setari/aspect', label: t('tabBranding'), hint: t('hintBranding') },
          { href: '/setari/date-personale', label: t('tabPrivacy'), hint: t('hintPrivacy') },
          ...(me.institution.features.appointments
            ? [
                {
                  href: '/setari/programari',
                  label: t('tabAppointments'),
                  hint: t('hintAppointments'),
                },
              ]
            : []),
          ...(me.institution.features.registry
            ? [{ href: '/setari/registru', label: t('tabRegistry'), hint: t('hintRegistry') }]
            : []),
          { href: '/setari/pe-site', label: t('tabWebsite'), hint: t('hintWebsite') },
          { href: '/setari/jurnal', label: t('tabAudit'), hint: t('hintAudit') },
        ]}
      />
      {children}
    </div>
  );
}
