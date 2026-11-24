import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMe } from '../../../lib/api.server';
import { publicBaseUrl } from '../../../lib/config';
import { qrSvg, reportFormUrl } from '../../../lib/qr';
import { PrintButton } from '../programari/tipar/PrintButton';

/** Afișul de tipărit (A4): numele primăriei, îndemnul și codul QR spre formularul de sesizare. */
export default async function QrPosterPage() {
  const me = await getMe();
  const portal = await publicBaseUrl();
  if (me?.role !== 'admin' || !portal) notFound();
  const t = await getTranslations('embed');
  const url = reportFormUrl(portal, me.institution.slug);
  const svg = await qrSvg(url);

  return (
    <div className="stack">
      <div className="no-print embed__actions">
        <Link href="/setari/pe-site">{t('backToSettings')}</Link>
        <PrintButton label={t('print')} />
      </div>
      <article className="poster">
        <p className="poster__institution">{me.institution.name}</p>
        <h1 className="poster__title">{t('posterTitle')}</h1>
        <p className="poster__lead">{t('posterLead')}</p>
        <div className="poster__qr" role="img" aria-label={t('qrAlt', { url })}>
          <span dangerouslySetInnerHTML={{ __html: svg }} />
        </div>
        <p className="poster__url">{url.replace(/^https?:\/\//, '')}</p>
        <p className="poster__note">{t('posterNote')}</p>
      </article>
    </div>
  );
}
