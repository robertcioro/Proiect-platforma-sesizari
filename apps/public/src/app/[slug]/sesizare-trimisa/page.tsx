import { brandingStyle, Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution, getTracking } from '../../../lib/api.server';
import { getCitizenMe } from '../../../lib/citizen.server';
import { productName } from '../../../lib/config';
import { CopyButton } from './CopyButton';

// Bucățelele de confetti: poziții și întârzieri fixe (fără aleator, pagina arată la fel).
const CONFETTI = Array.from({ length: 24 }, (_, i) => ({
  left: `${(i * 41) % 100}%`,
  delay: `${((i % 8) * 0.07).toFixed(2)}s`,
  color: ['var(--color-action)', '#e8641b', '#0b6b5d', '#7a3fc4', '#f2b705'][i % 5],
}));

function Confetti() {
  return (
    <div className="confetti" aria-hidden="true">
      {CONFETTI.map((c, i) => (
        <span key={i} style={{ left: c.left, animationDelay: c.delay, background: c.color }} />
      ))}
    </div>
  );
}

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ nr?: string | string[]; t?: string | string[] }>;
};

const CODE = /^SZ-\d{4}-\d{6}$/;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('confirmation');
  return { title: `${t('title')} – ${await productName()}`, robots: { index: false } };
}

export default async function ConfirmationPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { nr, t: tokenParam } = await searchParams;
  const code = typeof nr === 'string' && CODE.test(nr) ? nr : null;
  const token =
    typeof tokenParam === 'string' && /^[A-Za-z0-9_-]{43}$/.test(tokenParam) ? tokenParam : null;
  const [institution, tracking, citizen] = await Promise.all([
    getInstitution(slug),
    token ? getTracking(token) : null,
    getCitizenMe(),
  ]);
  if (!institution || !code) notFound();
  // Numărul de înregistrare vine din API (prin linkul de urmărire), nu din adresa paginii.
  const registration = tracking?.code === code ? tracking.registration : null;
  const t = await getTranslations('confirmation');
  // Trimisă fără cod: sesizarea așteaptă clicul pe „Confirmă” din email.
  const pending = tracking?.code === code && !tracking.confirmed;

  const steps = [
    ...(pending ? [{ title: t('pendingStepTitle'), text: t('pendingStepText') }] : []),
    { title: t('step1Title'), text: t('step1Text') },
    { title: t('step2Title'), text: t('step2Text') },
    { title: t('step3Title'), text: t('step3Text') },
  ];

  return (
    <main
      id="continut"
      className="page stack confirmation"
      style={brandingStyle(institution.branding)}
    >
      {!pending && <Confetti />}
      <div className="confirmation__check" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="40"
          height="40"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
      <h1 className="confirmation__title">{t(pending ? 'pendingTitle' : 'title')}</h1>
      <p className="confirmation__intro">
        {t(pending ? 'pendingIntro' : 'intro', { name: institution.name })}
      </p>
      {pending && (
        <Card className="stack pending-box">
          <h2 className="next-steps__title">{t('pendingBoxTitle')}</h2>
          <p>{t('pendingBoxText')}</p>
          <p className="muted">{t('pendingBoxHint')}</p>
        </Card>
      )}

      <Card className="code-card">
        <div>
          <p className="code-card__label">{t('codeLabel')}</p>
          <p className="code-card__code">{code}</p>
          {registration && (
            <p className="code-card__registration">{t('registration', { registration })}</p>
          )}
        </div>
        <CopyButton text={code} label={t('copy')} doneLabel={t('copied')} />
      </Card>
      <p className="muted">{t('codeHint')}</p>

      <Card className="stack">
        <h2 className="next-steps__title">{t('nextHeading')}</h2>
        <ol className="next-steps">
          {steps.map((s, i) => (
            <li key={s.title}>
              <span className="next-steps__number" aria-hidden="true">
                {i + 1}
              </span>
              <span>
                <strong>{s.title}</strong>
                <span className="muted next-steps__text">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      {!pending && <p className="muted">{t('emailSent')}</p>}
      {token && (
        <Link
          href={`/${slug}/urmarire/${token}`}
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('track')}
        </Link>
      )}
      {/* Trimisă fără cont: un îndemn scurt (opțional) să-și facă unul, cu ce câștigă. */}
      {!citizen && (
        <Card className="stack account-nudge">
          <h2 className="next-steps__title">{t('accountTitle')}</h2>
          <ul className="account-nudge__list">
            <li>{t('accountBenefitAll')}</li>
            <li>{t('accountBenefitFaster')}</li>
            <li>{t('accountBenefitLinked')}</li>
          </ul>
          <Link
            href="/cont/inregistrare"
            className="ui-button ui-button--secondary ui-button--block"
          >
            {t('accountCreate')}
          </Link>
          <p className="muted small">
            {t('accountOptional')} <Link href="/cont/intra">{t('accountHave')}</Link>
          </p>
        </Card>
      )}
      <Link
        href={`/${slug}/sesizare-noua`}
        className="ui-button ui-button--secondary ui-button--large ui-button--block"
      >
        {t('another')}
      </Link>
      <Link href={`/${slug}`} className="change-link confirmation__back">
        {t('backToInstitution')}
      </Link>
    </main>
  );
}
