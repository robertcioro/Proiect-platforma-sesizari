import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { getMe } from '../../lib/api.server';
import { productName } from '../../lib/config';
import { LogoutButton } from '../LogoutButton';

/** Cadrul aplicației de personal: meniul lateral + conținut. Doar pentru utilizatori autentificați. */
export default async function PanelLayout({ children }: { children: ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/login');
  const t = await getTranslations('shell');
  const tr = await getTranslations('roles');

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar__brand">
          <p className="sidebar__product">{await productName()}</p>
          <p className="sidebar__institution">{me.institution.name}</p>
        </div>
        <nav aria-label={t('navLabel')}>
          <ul className="sidebar__nav">
            <li>
              {me.role === 'field_worker' ? (
                <Link href="/teren" className="sidebar__link" aria-current="page">
                  <ListIcon />
                  {t('field')}
                </Link>
              ) : (
                <Link href="/" className="sidebar__link" aria-current="page">
                  <ListIcon />
                  {t('reports')}
                </Link>
              )}
            </li>
          </ul>
        </nav>
        <div className="sidebar__account">
          <p className="sidebar__user">
            <span className="ui-visually-hidden">{t('signedInAs')} </span>
            {me.name}
            <span className="sidebar__role">{tr(me.role)}</span>
          </p>
          <LogoutButton label={t('logout')} />
        </div>
      </aside>
      <main id="continut" className="shell__main">
        {children}
      </main>
    </div>
  );
}

function ListIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
    </svg>
  );
}
