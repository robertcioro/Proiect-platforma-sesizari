import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getOnboarding, getOnboardingTemplates } from '../../../../../lib/api.server';
import { publicBaseUrl } from '../../../../../lib/config';
import { OnboardingWizard } from '../Wizard';

type Props = { params: Promise<{ id: string }> };

/** Asistentul, reluat de unde a rămas (pașii se salvează pe parcurs). */
export default async function ImplementationPage({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const t = await getTranslations('onboarding');
  const [state, templates, publicUrl] = await Promise.all([
    getOnboarding(id),
    getOnboardingTemplates(),
    publicBaseUrl(),
  ]);
  if (!state.ok || !templates.ok) notFound();
  return (
    <>
      <div className="page-head">
        <Link href="/platforma/institutii" className="back-link-text">
          ← {t('backToPlatform')}
        </Link>
        <h1>{t('titleFor', { name: state.data.name })}</h1>
        <p className="muted">{state.data.launchedAt ? t('statusLaunched') : t('statusDraft')}</p>
      </div>
      <OnboardingWizard state={state.data} templates={templates.data} publicUrl={publicUrl} />
    </>
  );
}
