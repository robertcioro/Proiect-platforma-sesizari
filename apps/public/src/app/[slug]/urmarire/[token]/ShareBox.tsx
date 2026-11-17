'use client';

import { Alert, Button, Card } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

/**
 * „Distribuie”: linkul public al sesizării (pagina „Mă afectează și pe mine”), ca vecinii să o
 * susțină. Nu se trimite linkul personal de urmărire (are poza și adresa autorului).
 */
export function ShareBox({
  slug,
  code,
  title,
  institution,
}: {
  slug: string;
  code: string;
  title: string;
  institution: string;
}) {
  const t = useTranslations('share');
  const [url, setUrl] = useState(`/${slug}/sustine/${encodeURIComponent(code)}`);
  const [canShare, setCanShare] = useState(false);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  // Adresa completă și meniul telefonului se află doar în browser.
  useEffect(() => {
    setUrl(`${window.location.origin}/${slug}/sustine/${encodeURIComponent(code)}`);
    setCanShare(typeof navigator.share === 'function');
  }, [slug, code]);

  const text = t('text', { title, institution });

  async function share() {
    try {
      await navigator.share({ title: t('shareTitle'), text, url });
    } catch {
      // Închis de persoană: nimic de făcut.
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  }

  return (
    <Card className="stack share-box">
      <h2 className="tracking__heading">{t('heading')}</h2>
      <p className="muted">{t('intro')}</p>
      {canShare && (
        <Button size="large" block onClick={() => void share()}>
          {t('share')}
        </Button>
      )}
      <div className="share-box__links">
        <a
          className="ui-button ui-button--secondary"
          href={`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('whatsapp')}
        </a>
        <a
          className="ui-button ui-button--secondary"
          href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('facebook')}
        </a>
        <Button variant="secondary" onClick={() => void copy()}>
          {t('copy')}
        </Button>
      </div>
      {copied && (
        <Alert tone={copied === 'ok' ? 'info' : 'error'}>
          {copied === 'ok' ? t('copied') : t('copyFailed', { url })}
        </Alert>
      )}
    </Card>
  );
}
