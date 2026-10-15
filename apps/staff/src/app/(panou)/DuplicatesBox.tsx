'use client';

import type { ReportStatus } from '@sesizo/shared';
import { Alert } from '@sesizo/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { ConfirmButton } from './setari/ConfirmButton';

export interface PossibleDuplicate {
  id: string;
  code: string;
  title: string;
  status: ReportStatus;
  distanceM: number;
  createdAt: string;
  supporters: number;
  hasPhoto: boolean;
}

/**
 * „Posibil duplicat”: sesizări deschise, de același tip, foarte aproape.
 * Sistemul sugerează, operatorul decide: „Îmbină” închide sesizarea curentă și o leagă de cea aleasă.
 */
export function DuplicatesBox({
  reportId,
  status,
  items,
}: {
  reportId: string;
  status: ReportStatus;
  items: PossibleDuplicate[];
}) {
  const t = useTranslations('duplicates');
  const ts = useTranslations('statuses');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  const linkTo = (id: string) => {
    const p = new URLSearchParams(params.toString());
    p.set('id', id);
    return `${pathname}?${p}`;
  };

  async function merge(intoId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/reports/${reportId}/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ intoId, expectedStatus: status }),
      });
      if (res.ok) {
        // Operatorul continuă pe sesizarea păstrată. Încărcare completă a paginii: navigarea
        // din aplicație păstra uneori caseta veche afișată (Next.js 16), deși datele erau noi.
        window.location.assign(linkTo(intoId));
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      setError(
        body.code === 'stale' || body.code === 'merge_not_possible'
          ? t(`errors.${body.code}`)
          : t('errors.unknown'),
      );
      router.refresh();
    } catch {
      setError(t('errors.unknown'));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => errorRef.current?.focus());
    }
  }

  return (
    <section className="duplicates" aria-labelledby="duplicate-titlu">
      <h3 id="duplicate-titlu" className="duplicates__title">
        {t('title', { count: items.length })}
      </h3>
      <p>{t('intro')}</p>
      {error && (
        <div ref={errorRef} tabIndex={-1}>
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      <ul className="duplicates__list">
        {items.map((d) => (
          <li key={d.id} className="duplicates__item">
            <p className="duplicates__item-title">
              <Link href={linkTo(d.id)}>{d.title}</Link>
            </p>
            <p className="row__meta">
              {d.code} · {t('distance', { distance: d.distanceM })} · {ts(d.status)} ·{' '}
              {formatDateTime(d.createdAt)}
              {d.supporters > 0 && <> · {t('supporters', { count: d.supporters })}</>}
              {d.hasPhoto && <> · {t('hasPhoto')}</>}
            </p>
            <ConfirmButton variant="secondary" disabled={busy} onConfirm={() => void merge(d.id)}>
              {t('merge', { code: d.code })}
            </ConfirmButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
