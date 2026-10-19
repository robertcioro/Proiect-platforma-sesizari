import { Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { productName } from '../../lib/config';
import { ForgotForm } from './ForgotForm';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('passwordReset');
  return { title: `${t('forgotTitle')} – ${await productName()}` };
}

export default async function ForgotPasswordPage() {
  const t = await getTranslations('passwordReset');
  return (
    <main id="continut" className="login">
      <p className="product">{await productName()}</p>
      <Card className="stack">
        <h1>{t('forgotTitle')}</h1>
        <p>{t('forgotIntro')}</p>
        <ForgotForm />
        <Link href="/login">{t('backToLogin')}</Link>
      </Card>
    </main>
  );
}
