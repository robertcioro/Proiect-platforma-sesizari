'use client';

import { Button } from '@sesizo/ui';
import { useTranslations } from 'next-intl';

/**
 * Codurile de recuperare, arătate o singură dată: lista, „Descarcă” (fișier text) și „Tipărește”
 * (doar codurile, fără restul paginii).
 */
export function RecoveryCodesList({ codes, email }: { codes: string[]; email: string }) {
  const t = useTranslations('recovery');

  function download() {
    const text = [t('fileTitle', { email }), '', ...codes, '', t('fileHint'), ''].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'coduri-recuperare.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  function print() {
    document.body.classList.add('print-recovery');
    window.print();
    document.body.classList.remove('print-recovery');
  }

  return (
    <div className="stack recovery-codes">
      <p className="recovery-codes__print-title">{t('fileTitle', { email })}</p>
      <ol className="recovery-codes__list" aria-label={t('listLabel')}>
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="recovery-codes__actions">
        <Button variant="secondary" onClick={download}>
          {t('download')}
        </Button>
        <Button variant="secondary" onClick={print}>
          {t('print')}
        </Button>
      </div>
    </div>
  );
}
