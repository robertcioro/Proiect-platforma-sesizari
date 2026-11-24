import { Alert, brandingStyle, ProductLogo, THEME_COOKIE, themeFromCookie } from '@sesizo/ui';
import { ThemeSwitch } from '@sesizo/ui/theme-switch';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { getMe } from '../../lib/api.server';
import { productBrand, productName } from '../../lib/config';
import { LogoutButton } from '../LogoutButton';
import { CommandPalette } from './CommandPalette';
import { StaffPalette } from './StaffPalette';
import { ReauthDialog } from './ReauthDialog';
import { SidebarNav } from './SidebarNav';
import { SidebarPanel } from './SidebarPanel';
import { SupportBanner } from './SupportBanner';

/** Cadrul aplicației de personal: meniul lateral + conținut. Doar pentru utilizatori autentificați. */
export default async function PanelLayout({ children }: { children: ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/login');
  const t = await getTranslations('shell');
  const tr = await getTranslations('roles');
  const ta = await getTranslations('app');

  return (
    // Culorile instituției (dacă le-a ales) suprascriu culorile implicite în tot panoul.
    <div className="shell" style={brandingStyle(me.institution.branding)}>
      <aside className="sidebar">
        <div className="sidebar__brand">
          {me.institution.branding.logoVersion !== null && (
            <img
              src={`/api/public/institutions/${me.institution.slug}/logo?v=${me.institution.branding.logoVersion}`}
              alt=""
              className="sidebar__logo"
            />
          )}
          <div>
            <p className="sidebar__product">
              <ProductLogo name={await productName()} hasLogo={Boolean(await productBrand())} />
            </p>
            <p className="sidebar__institution">{me.institution.name}</p>
          </div>
        </div>
        <SidebarPanel openLabel={t('menuOpen')} closeLabel={t('menuClose')}>
          <SidebarNav
            label={t('navLabel')}
            items={
              me.role === 'super_admin'
                ? [
                    { href: '/platforma', label: t('platformDashboard'), icon: <ChartIcon /> },
                    { href: '/platforma/institutii', label: t('platform'), icon: <BuildingIcon /> },
                    {
                      href: '/platforma/cereri',
                      label: t('platformRequests'),
                      icon: <InboxIcon />,
                    },
                    { href: '/platforma/sistem', label: t('platformSystem'), icon: <GearIcon /> },
                  ]
                : me.role === 'field_worker'
                  ? [{ href: '/teren', label: t('field'), icon: <ListIcon /> }]
                  : [
                      // Harta și vederea pe etape sunt tot „Sesizări” (butoanele de sus din pagină).
                      {
                        href: '/',
                        label: t('reports'),
                        icon: <ListIcon />,
                        also: ['/harta', '/coloane'],
                      },
                      ...(me.institution.features.cityMap
                        ? [{ href: '/harta/puncte', label: t('cityMap'), icon: <MapIcon /> }]
                        : []),
                      ...(me.institution.features.appointments
                        ? [
                            {
                              href: '/programari',
                              label: t('appointments'),
                              icon: <CalendarIcon />,
                            },
                          ]
                        : []),
                      ...(me.role === 'admin'
                        ? [
                            ...(me.institution.features.dashboard
                              ? [{ href: '/rapoarte', label: t('dashboard'), icon: <ChartIcon /> }]
                              : []),
                            { href: '/setari', label: t('settings'), icon: <GearIcon /> },
                          ]
                        : []),
                    ]
            }
          />
          {me.role === 'super_admin' && <CommandPalette />}
          {(me.role === 'admin' || me.role === 'operator') && (
            <StaffPalette isAdmin={me.role === 'admin'} />
          )}
          <div className="sidebar__account">
            <p className="sidebar__user">
              <span className="ui-visually-hidden">{t('signedInAs')} </span>
              {me.name}
              <span className="sidebar__role">{tr(me.role)}</span>
            </p>
            <Link href="/cont" className="sidebar__account-link">
              {t('account')}
            </Link>
            <LogoutButton label={t('logout')} />
            <ThemeSwitch
              className="sidebar__theme"
              initial={themeFromCookie((await cookies()).get(THEME_COOKIE)?.value)}
              labels={{
                legend: ta('themeLegend'),
                auto: ta('themeAuto'),
                light: ta('themeLight'),
                dark: ta('themeDark'),
              }}
            />
          </div>
        </SidebarPanel>
      </aside>
      <main id="continut" className="shell__main">
        {me.support && (
          <SupportBanner
            institution={me.institution.name}
            reason={me.support.reason}
            until={me.support.until}
          />
        )}
        {me.security.passkeyRequired && !me.support && (
          <div className="passkey-banner">
            <Alert tone="error">
              {t('passkeyRequired')} <Link href="/cont">{t('passkeyRequiredLink')}</Link>
            </Alert>
          </div>
        )}
        {children}
      </main>
      <ReauthDialog />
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

function BuildingIcon() {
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
      strokeLinejoin="round"
    >
      <path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6M9 12h.01M15 12h.01" />
    </svg>
  );
}

function ChartIcon() {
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
      strokeLinejoin="round"
    >
      <path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3" />
    </svg>
  );
}

function InboxIcon() {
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
      strokeLinejoin="round"
    >
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

function GearIcon() {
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
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

function MapIcon() {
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
      strokeLinejoin="round"
    >
      <path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6z" />
      <path d="M9 4v14M15 6v14" />
    </svg>
  );
}

function CalendarIcon() {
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
      strokeLinejoin="round"
    >
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}
