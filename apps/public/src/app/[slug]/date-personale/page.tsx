import { brandingStyle, Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getAppointmentServices, getInstitution } from '../../../lib/api.server';
import { productName } from '../../../lib/config';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const institution = await getInstitution((await params).slug);
  const t = await getTranslations('privacy');
  return institution
    ? { title: `${t('title')} – ${institution.name} – ${await productName()}` }
    : {};
}

/**
 * Informarea privind datele personale (GDPR, art. 13). Model de text: înainte de folosirea
 * cu date reale trebuie verificat de juristul / DPO-ul instituției.
 */
export default async function PrivacyPage({ params }: Props) {
  const { slug } = await params;
  const institution = await getInstitution(slug);
  if (!institution) notFound();
  const t = await getTranslations('privacy');
  const product = await productName();
  const { dpoName, dpoEmail, retentionMonths } = institution.privacy;
  const sections = ['who', 'what', 'why', 'public', 'recipients', 'retention', 'rights'] as const;
  const appointments = institution.features.appointments
    ? await getAppointmentServices(slug)
    : null;

  return (
    <main id="continut" className="page stack privacy" style={brandingStyle(institution.branding)}>
      <header className="form-header">
        <Link href={`/${slug}`} className="back-link" aria-label={t('back')}>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>
        <div>
          <h1>{t('title')}</h1>
          <p className="muted">{institution.name}</p>
        </div>
      </header>

      <p className="lead">{t('intro', { institution: institution.name })}</p>

      {sections.map((s) => (
        <section key={s} className="stack-sm" aria-labelledby={`dp-${s}`}>
          <h2 id={`dp-${s}`}>{t(`${s}Title`)}</h2>
          <p>
            {t(`${s}Text`, {
              institution: institution.name,
              product,
              months: retentionMonths,
            })}
          </p>
        </section>
      ))}

      {appointments && (
        <section className="stack-sm" aria-labelledby="dp-appointments">
          <h2 id="dp-appointments">{t('appointmentsTitle')}</h2>
          <p>{t('appointmentsText', { days: appointments.retentionDays })}</p>
        </section>
      )}

      <Card className="stack">
        <h2>{t('contactTitle')}</h2>
        {dpoEmail ? (
          <p>
            {t('contactText', { name: dpoName ?? t('contactDefaultName') })}{' '}
            <a href={`mailto:${dpoEmail}`}>{dpoEmail}</a>
          </p>
        ) : (
          <p>{t('contactMissing', { institution: institution.name })}</p>
        )}
        <p>{t('complaint')}</p>
      </Card>
    </main>
  );
}
