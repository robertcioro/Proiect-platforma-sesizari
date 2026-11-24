import { Alert, Card } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getMe } from '../../../../lib/api.server';
import { publicBaseUrl } from '../../../../lib/config';
import { qrSvg, reportFormUrl, svgDataUrl } from '../../../../lib/qr';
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
  // Același stil pentru previzualizare (obiect React) și pentru codul de copiat (text).
  const style: Record<string, string> = {
    display: 'inline-block',
    padding: '12px 22px',
    'border-radius': '999px',
    ...(color && HEX.test(color)
      ? { background: color, color: '#ffffff' }
      : { border: '2px solid currentColor' }),
    'font-weight': '700',
    'text-decoration': 'none',
  };
  const css = Object.entries(style)
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
  const reactStyle = Object.fromEntries(
    Object.entries(style).map(([k, v]) => [
      k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()),
      v,
    ]),
  );
  const snippet = `<a href="${url}" style="${css}">${t('buttonText')}</a>`;
  const qr = svgDataUrl(await qrSvg(url));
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
          {/* Previzualizare: același link și același stil ca în codul de mai jos. */}
          <a href={url} style={reactStyle} target="_blank" rel="noopener">
            {t('buttonText')}
          </a>
        </div>
        <CopyField label={t('codeLabel')} value={snippet} multiline {...copy} />
        <p className="muted small">{t('buttonHelp')}</p>
      </Card>

      <Card className="stack">
        <h2>{t('qrTitle')}</h2>
        <p className="muted">{t('qrIntro')}</p>
        <img className="embed__qr" src={qr} alt={t('qrAlt', { url })} />
        <div className="embed__actions">
          <Link href="/afis-qr" className="ui-button ui-button--primary">
            {t('poster')}
          </Link>
          <a
            href={qr}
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
