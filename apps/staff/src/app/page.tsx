import { Card } from '@sesizo/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getDepartments, getMe } from '../lib/api.server';
import { productName } from '../lib/config';
import { LogoutButton } from './LogoutButton';

export default async function HomePage() {
  const me = await getMe();
  if (!me) redirect('/login');
  const departments = (await getDepartments()) ?? [];
  const t = await getTranslations('home');
  const tr = await getTranslations('roles');

  return (
    <main id="continut" className="page stack">
      <header className="header">
        <p className="product">{await productName()}</p>
        <LogoutButton label={t('logout')} />
      </header>
      <h1>{t('welcome', { name: me.name })}</h1>
      <Card>
        <dl className="facts">
          <dt>{t('institution')}</dt>
          <dd>{me.institution.name}</dd>
          <dt>{t('role')}</dt>
          <dd>{tr(me.role)}</dd>
        </dl>
      </Card>
      <Card className="stack">
        <h2>{t('departments')}</h2>
        {departments.length === 0 ? (
          <p className="muted">{t('noDepartments')}</p>
        ) : (
          <ul>
            {departments.map((d) => (
              <li key={d.id}>{d.name}</li>
            ))}
          </ul>
        )}
      </Card>
      <p className="muted">{t('comingSoon')}</p>
    </main>
  );
}
