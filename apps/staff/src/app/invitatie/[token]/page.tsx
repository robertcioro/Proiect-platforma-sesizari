import { Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { apiInternalUrl, productName } from '../../../lib/config';
import { SetPasswordForm } from './SetPasswordForm';

type Props = { params: Promise<{ token: string }> };

// Linkul de invitație e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('invitation');
  return {
    title: `${t('title')} – ${await productName()}`,
    robots: { index: false },
    referrer: 'no-referrer',
  };
}

async function loadInvitation(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const res = await fetch(`${apiInternalUrl()}/auth/invitations/${token}`, { cache: 'no-store' });
  if (!res.ok) return null;
  return (await res.json()) as { name: string; email: string; institution: string };
}

export default async function InvitationPage({ params }: Props) {
  const { token } = await params;
  const invitation = await loadInvitation(token);
  const t = await getTranslations('invitation');

  return (
    <main id="continut" className="login">
      <p className="product">{await productName()}</p>
      {invitation ? (
        <Card className="stack">
          <h1>{t('title')}</h1>
          <p>{t('intro', invitation)}</p>
          <SetPasswordForm token={token} />
        </Card>
      ) : (
        <Card className="stack">
          <h1>{t('invalidTitle')}</h1>
          <p>{t('invalidText')}</p>
          <Link href="/login" className="ui-button ui-button--secondary">
            {t('goToLogin')}
          </Link>
        </Card>
      )}
    </main>
  );
}
