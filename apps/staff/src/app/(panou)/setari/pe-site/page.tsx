import { Alert, Card } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getMe } from '../../../../lib/api.server';
import { publicBaseUrl } from '../../../../lib/config';
import { qrSvg, reportFormUrl } from '../../../../lib/qr';
import { CopyField } from './CopyField';

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * „Pe site-ul primăriei”: adresa formularului, un buton gata de pus pe site-ul instituției
 * și codul QR (de tipărit pe un afiș). Fără servicii externe: totul se generează aici.
 */
export default async function OnWebsitePage() {
  const me = (await getMe())!;
  const t = await getTranslations('embed');
  const portal = await publicBaseUrl();
  if (!portal) return <Alert tone="info">{t('noPortal')}</Alert>;

  const url = reportFormUrl(portal, me.institution.slug);
  const color = me.institution.branding.actionColor;
  // Butonul folosește culoarea primăriei; fără ea, ia culorile site-ului unde e pus.
  const style =
    color && HEX.test(color)
      ? `display:inline-block;padding:12px 22px;border-radius:999px;background:${color};color:#ffffff;font-weight:700;text-decoration:none`
      : 'display:inline-block;padding:12px 22px;border-radius:999px;border:2px solid currentColor;font-weight:700;text-decoration:none';
  const snippet = `<a href="${url}" style="${style}">${t('buttonText')}</a>`;
  const svg = await qrSvg(url);
  const copy = { copyLabel: t('copy'), copiedLabel: t('copied') };

  return (
    <div className="stack embed">
      <Card className="stack">
        <h2>{t('linkTitle')}</h2>
        <p className="muted">{t('linkIntro')}</p>
        <CopyField label={t('linkLabel')} value={url} {...copy} />
      </Card>

      <Card className="stack">
        <h2>{t('buttonTitle')}</h2>
        <p className="muted">{t('buttonIntro')}</p>
        <div className="embed__preview" aria-label={t('previewLabel')} role="group">
          {/* Previzualizare: exact codul de mai jos, cu stilul lui. */}
          <span dangerouslySetInnerHTML={{ __html: snippet }} />
        </div>
        <CopyField label={t('codeLabel')} value={snippet} multiline {...copy} />
        <p className="muted small">{t('buttonHelp')}</p>
      </Card>

      <Card className="stack">
        <h2>{t('qrTitle')}</h2>
        <p className="muted">{t('qrIntro')}</p>
        <div className="embed__qr" role="img" aria-label={t('qrAlt', { url })}>
          <span dangerouslySetInnerHTML={{ __html: svg }} />
        </div>
        <div className="embed__actions">
          <Link href="/afis-qr" className="ui-button ui-button--primary">
            {t('poster')}
          </Link>
          <a
            href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
            download={`cod-qr-${me.institution.slug}.svg`}
            className="ui-button ui-button--secondary"
          >
            {t('download')}
          </a>
        </div>
      </Card>
    </div>
  );
}
