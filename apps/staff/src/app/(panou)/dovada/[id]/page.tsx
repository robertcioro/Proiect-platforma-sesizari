import { Alert } from '@sesizo/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getReportReceipt } from '../../../../lib/api.server';
import { formatDateTime } from '../../../../lib/format';
import { qrSvg, svgDataUrl } from '../../../../lib/qr';
import { PrintButton } from '../../programari/tipar/PrintButton';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ nou?: string }> };

const UUID = /^[0-9a-f-]{36}$/;

/**
 * Dovada de înregistrare a unei sesizări primite de funcționar: o foaie pentru cetățean, cu
 * numărul, data, termenul legal și codul QR spre pagina de urmărire.
 */
export default async function ReceiptPage({ params, searchParams }: Props) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const result = await getReportReceipt(id);
  if (!result.ok) notFound();
  const r = result.data;
  const isNew = (await searchParams).nou === '1';
  const t = await getTranslations('intake');
  const qr = svgDataUrl(await qrSvg(r.trackingUrl));

  return (
    <div className="stack">
      <div className="no-print stack">
        {isNew && <Alert tone="info">{t('created', { code: r.code })}</Alert>}
        <div className="embed__actions">
          <PrintButton label={t('print')} />
          <Link href={`/?id=${id}`} className="ui-button ui-button--secondary">
            {t('openReport')}
          </Link>
          <Link href="/sesizare-noua">{t('another')}</Link>
        </div>
      </div>

      <article className="receipt">
        <p className="receipt__institution">{r.institution}</p>
        <h1 className="receipt__title">{t('receiptTitle')}</h1>
        <dl className="receipt__facts">
          <dt>{t('receiptCode')}</dt>
          <dd className="receipt__code">{r.code}</dd>
          {r.registration && (
            <>
              <dt>{t('receiptRegistration')}</dt>
              <dd>{r.registration}</dd>
            </>
          )}
          <dt>{t('receiptDate')}</dt>
          <dd>{formatDateTime(r.createdAt)}</dd>
          <dt>{t('receiptChannel')}</dt>
          <dd>{t(`channel_${r.channel}`)}</dd>
          <dt>{t('receiptCategory')}</dt>
          <dd>{r.category}</dd>
          {r.address && (
            <>
              <dt>{t('receiptAddress')}</dt>
              <dd>{r.address}</dd>
            </>
          )}
          <dt>{t('receiptDeadline')}</dt>
          <dd>{formatDateTime(r.legalDueAt)}</dd>
        </dl>
        <div className="receipt__track">
          <img className="receipt__qr" src={qr} alt={t('receiptQrAlt')} />
          <p>
            {t('receiptTrack')}
            <br />
            <span className="receipt__url">{r.trackingUrl}</span>
          </p>
        </div>
        <p className="receipt__note">{t('receiptNote')}</p>
      </article>
    </div>
  );
}
