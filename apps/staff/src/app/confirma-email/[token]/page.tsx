import { Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { apiInternalUrl, productName } from '../../../lib/config';
import { ConfirmEmailButton } from './ConfirmEmailButton';

type Props = { params: Promise<{ token: string }> };

// Linkul e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('emailChange');
  return {
    title: `${t('title')} – ${await productName()}`,
    robots: { index: false },
    referrer: 'no-referrer',
  };
}

async function loadLink(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const res = await fetch(`${apiInternalUrl()}/auth/email-change/${token}`, { cache: 'no-store' });
  if (!res.ok) return null;
  return (await res.json()) as { name: string; newEmail: string };
}

/**
 * Pagina din linkul trimis pe adresa nouă. Deschiderea ei nu schimbă nimic (unele programe de
 * email deschid singure linkurile); schimbarea se face doar la apăsarea butonului.
 */
export default async function ConfirmEmailPage({ params }: Props) {
  const { token } = await params;
  const link = await loadLink(token);
  const t = await getTranslations('emailChange');

  return (
    <main id="continut" className="login">
      <p className="product">{await productName()}</p>
      {link ? (
        <Card className="stack">
          <h1>{t('title')}</h1>
          <p>{t('intro', { name: link.name, email: link.newEmail })}</p>
          <ConfirmEmailButton token={token} />
        </Card>
      ) : (
        <Card className="stack">
          <h1>{t('invalidTitle')}</h1>
          <p>{t('invalidText')}</p>
          <Link href="/login" className="ui-button ui-button--primary">
            {t('toLogin')}
          </Link>
        </Card>
      )}
    </main>
  );
}
