import { Alert, brandingStyle, Card, StatusBadge } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getInstitution, getTracking, type TrackingView } from '../../../../lib/api.server';
import { productName } from '../../../../lib/config';
import { STATUS_TONE } from '../../../../lib/status';
import { AddDetail } from './AddDetail';
import { BeforeAfter } from './BeforeAfter';
import { FeedbackBox } from './FeedbackBox';
import { ShareBox } from './ShareBox';

type Props = { params: Promise<{ slug: string; token: string }> };

// Linkul de urmărire e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('tracking');
  return {
    title: `${t('title')} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

const TZ = 'Europe/Bucharest';
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
const longDate = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: TZ,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));

type StepState = 'done' | 'current' | 'pending';
interface Step {
  label: string;
  state: StepState;
  detail: string | null;
}

/** Pașii afișați cetățeanului, în cuvinte simple (design: cetatean-urmarire.png). */
function buildSteps(v: TrackingView, t: Awaited<ReturnType<typeof getTranslations>>): Step[] {
  const lastAt = (status: TrackingView['status']) => {
    const found = [...v.steps].reverse().find((s) => s.status === status);
    return found ? shortDate(found.at) : null;
  };

  // Sesizări încheiate fără rezolvare: drum scurt, cu rezultatul final.
  if (
    v.status === 'rejected' ||
    v.status === 'redirected' ||
    (v.status === 'closed' && !lastAt('resolved'))
  ) {
    const final = v.mergedInto
      ? { label: t('stepMerged', { code: v.mergedInto.code }), at: lastAt('closed') }
      : lastAt('redirected') !== null
        ? { label: t('stepRedirected', { to: v.redirectedTo ?? '—' }), at: lastAt('redirected') }
        : lastAt('rejected') !== null
          ? { label: t('stepRejected'), at: lastAt('rejected') }
          : { label: t('stepClosed'), at: lastAt('closed') };
    return [
      { label: t('stepReceived'), state: 'done', detail: shortDate(v.createdAt) },
      { label: final.label, state: 'done', detail: final.at },
    ];
  }

  const order: Array<{ status: TrackingView['status']; label: string; pendingText?: string }> = [
    { status: 'new', label: t('stepReceived') },
    { status: 'validated', label: t('stepValidated') },
    {
      status: 'assigned',
      label: v.department
        ? t('stepAssigned', { department: v.department })
        : t('stepAssignedGeneric'),
    },
    { status: 'in_progress', label: t('stepInProgress') },
    {
      status: 'resolved',
      label: t('stepResolved'),
      pendingText: t(
        v.viewer === 'supporter' ? 'stepResolvedPendingSupporter' : 'stepResolvedPending',
      ),
    },
  ];
  const effective = v.status === 'closed' ? 'resolved' : v.status;
  const currentIndex = order.findIndex((o) => o.status === effective);

  return order.map((o, i): Step => {
    // „Echipa lucrează la remediere” e singurul pas „în desfășurare”; restul sunt momente încheiate.
    if (i === currentIndex && o.status === 'in_progress') {
      return { label: o.label, state: 'current', detail: t('now') };
    }
    // Pasul care urmează e evidențiat, cu ce se întâmplă acum (cetățeanul nu ghicește din cercuri goale).
    const prev = order[currentIndex]?.status;
    if (i === currentIndex + 1 && prev && prev !== 'in_progress') {
      const now = prev === 'new' && !v.confirmed ? 'nowConfirm' : (`nowAfter_${prev}` as const);
      return { label: o.label, state: 'current', detail: t(now) };
    }
    if (i <= currentIndex) {
      return {
        label: o.label,
        state: 'done',
        detail: o.status === 'new' ? shortDate(v.createdAt) : lastAt(o.status),
      };
    }
    return { label: o.label, state: 'pending', detail: o.pendingText ?? null };
  });
}

export default async function TrackingPage({ params }: Props) {
  const { slug, token } = await params;
  const [view, institution] = await Promise.all([getTracking(token), getInstitution(slug)]);
  // Culorile primăriei (dacă le are) suprascriu culorile implicite.
  const style = brandingStyle(institution?.branding);
  const t = await getTranslations('tracking');
  const ts = await getTranslations('statuses');
  const tf = await getTranslations('feedback');
  const td = await getTranslations('detail');

  if (!view || view.institution.slug !== slug) {
    return (
      <main id="continut" className="page stack" style={style}>
        <h1>{t('notFoundTitle')}</h1>
        <p className="lead">{t('notFoundText')}</p>
        <Link
          href={`/${slug}/am-un-cod`}
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {(await getTranslations('institution'))('haveCode')}
        </Link>
      </main>
    );
  }

  const steps = buildSteps(view, t);
  const message = view.messages[0];

  return (
    <main id="continut" className="page stack tracking" style={style}>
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
          <h1>{t(view.viewer === 'supporter' ? 'titleSupporter' : 'title')}</h1>
          <p className="muted">{t('number', { code: view.code })}</p>
          {view.registration && (
            <p className="muted">{t('registration', { registration: view.registration })}</p>
          )}
        </div>
      </header>

      {view.viewer === 'reporter' && !view.confirmed && view.status === 'new' && (
        <Alert tone="info">{t('pendingNote')}</Alert>
      )}
      {view.viewer === 'supporter' && <Alert tone="info">{t('supporterNote')}</Alert>}

      <Card className="tracking-summary">
        {view.hasPhoto ? (
          // Poza vine prin /api, cu linkul semnat (nu e publică).
          <img
            src={`/api/public/track/${token}/photo`}
            alt={t('photoAlt')}
            className="tracking-summary__photo"
          />
        ) : (
          <div
            className="tracking-summary__photo tracking-summary__photo--empty"
            aria-hidden="true"
          />
        )}
        <div className="tracking-summary__text">
          <h2 className="tracking-summary__title">{view.title}</h2>
          {view.address && <p className="muted">{view.address}</p>}
          <p className="muted">{view.institution.name}</p>
          <StatusBadge tone={STATUS_TONE[view.status]} label={ts(view.status)} />
          {view.supporters > 0 && (
            <p className="muted">{t('supporters', { count: view.supporters })}</p>
          )}
        </div>
      </Card>

      <Card className="stack">
        <h2 className="tracking__heading">{t('stepsHeading')}</h2>
        <ol className="timeline">
          {steps.map((s) => (
            <li
              key={s.label}
              className={`timeline__step timeline__step--${s.state}`}
              aria-current={s.state === 'current' ? 'step' : undefined}
            >
              <span className="timeline__marker" aria-hidden="true">
                {s.state === 'done' && (
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </span>
              <span className="timeline__text">
                <span className="timeline__label">
                  {s.label}
                  <span className="ui-visually-hidden">
                    {' '}
                    –{' '}
                    {t(s.state === 'done' ? 'done' : s.state === 'current' ? 'current' : 'pending')}
                  </span>
                </span>
                {s.detail && <span className="timeline__detail">{s.detail}</span>}
              </span>
            </li>
          ))}
        </ol>
      </Card>

      {view.mergedInto && (
        <Card className="stack">
          <h2 className="tracking__heading">{t('mergedHeading')}</h2>
          <p>{t('mergedText', { code: view.mergedInto.code })}</p>
          <Link
            href={`/${slug}/urmarire/${view.mergedInto.trackingToken}`}
            className="ui-button ui-button--primary ui-button--large ui-button--block"
          >
            {t('mergedLink', { code: view.mergedInto.code })}
          </Link>
        </Card>
      )}

      {view.hasAfterPhoto && view.hasPhoto && view.viewer === 'reporter' && (
        <Card className="stack">
          <h2 className="tracking__heading">{t('beforeAfterHeading')}</h2>
          <BeforeAfter
            beforeSrc={`/api/public/track/${token}/photo`}
            afterSrc={`/api/public/track/${token}/photo?kind=after`}
          />
        </Card>
      )}
      {view.hasAfterPhoto && !(view.hasPhoto && view.viewer === 'reporter') && (
        <Card className="stack">
          <h2 className="tracking__heading">{t('afterPhotoHeading')}</h2>
          {/* Poza „după”, de la echipa care a rezolvat problema. */}
          <img
            src={`/api/public/track/${token}/photo?kind=after`}
            alt={t('afterPhotoAlt')}
            className="tracking-after-photo"
          />
        </Card>
      )}

      {view.details.length > 0 && (
        <Card className="stack">
          <h2 className="tracking__heading">{td('addedHeading')}</h2>
          <ul className="added-details">
            {view.details.map((d) => (
              <li key={`${d.at}-${d.photo ?? 't'}`}>
                <p className="muted small">{shortDate(d.at)}</p>
                {d.text && <p>{d.text}</p>}
                {d.photo !== null && (
                  <img
                    src={`/api/public/track/${token}/photo?n=${d.photo}`}
                    alt={td('addedPhotoAlt')}
                    className="added-details__photo"
                  />
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {view.canAddDetail && <AddDetail token={token} />}
      {view.shareCode && (
        <ShareBox
          slug={slug}
          code={view.shareCode}
          title={view.title}
          institution={view.institution.name}
        />
      )}

      {view.canGiveFeedback && <FeedbackBox token={token} />}
      {/* Răspunsul deja dat rămâne vizibil (și după reîncărcarea paginii). */}
      {!view.canGiveFeedback && view.feedback && (
        <Alert>
          {view.feedback === 'satisfied' ? tf('thanksSatisfied') : tf('thanksUnsatisfied')}
        </Alert>
      )}

      <section className="message-box" aria-labelledby="mesaj-titlu">
        <h2 id="mesaj-titlu" className="message-box__title">
          {t('messageHeading')}
        </h2>
        <p>{message ? message.text : t('noMessage')}</p>
        {/* Termenul legal curge abia de la înregistrare (după confirmarea emailului). */}
        {view.confirmed && (
          <p className="message-box__deadline">
            {t('legalDeadline', { date: longDate(view.legalDeadline) })}
          </p>
        )}
      </section>

      <Link
        href={`/${slug}/sesizare-noua`}
        className="ui-button ui-button--secondary ui-button--large ui-button--block"
      >
        {t('newReport')}
      </Link>
    </main>
  );
}
