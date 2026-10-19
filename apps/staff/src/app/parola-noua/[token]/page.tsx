import { Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { apiInternalUrl, productName } from '../../../lib/config';
import { SetPasswordForm } from '../../invitatie/[token]/SetPasswordForm';

type Props = { params: Promise<{ token: string }> };

// Linkul e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('passwordReset');
  return {
    title: `${t('newTitle')} – ${await productName()}`,
    robots: { index: false },
    referrer: 'no-referrer',
  };
}

async function loadLink(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const res = await fetch(`${apiInternalUrl()}/auth/invitations/${token}`, { cache: 'no-store' });
  if (!res.ok) return null;
  return (await res.json()) as { name: string; email: string; purpose: 'invite' | 'reset' };
}

/** Pagina din linkul „Am uitat parola”: alegerea unei parole noi. */
export default async function NewPasswordPage({ params }: Props) {
  const { token } = await params;
  const link = await loadLink(token);
  const t = await getTranslations('passwordReset');

  return (
    <main id="continut" className="login">
      <p className="product">{await productName()}</p>
      {link ? (
        <Card className="stack">
          <h1>{t('newTitle')}</h1>
          <p>{t('newIntro', { email: link.email })}</p>
          <SetPasswordForm token={token} purpose="reset" />
        </Card>
      ) : (
        <Card className="stack">
          <h1>{t('invalidTitle')}</h1>
          <p>{t('invalidText')}</p>
          <Link href="/am-uitat-parola" className="ui-button ui-button--primary">
            {t('askAgain')}
          </Link>
        </Card>
      )}
    </main>
  );
}
