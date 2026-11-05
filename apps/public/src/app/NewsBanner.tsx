'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

export interface NewsItem {
  key: string;
  title: string;
  href: string;
}

const STORAGE_KEY = 'sesizo.news.seen';

function readSeen(): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/**
 * Banda de vești (doar pentru cine e în cont): „Sesizarea ta a fost rezolvată”, cu link spre
 * pagina de urmărire (unde omul își dă părerea). O vede o singură dată: după „Închide” sau
 * după ce o deschide, browserul ține minte (doar pe acest dispozitiv).
 */
export function NewsBanner({ items }: { items: NewsItem[] }) {
  const t = useTranslations('account.news');
  const [item, setItem] = useState<NewsItem | null>(null);

  useEffect(() => {
    const seen = readSeen();
    setItem(items.find((i) => !seen.includes(i.key)) ?? null);
  }, [items]);

  if (!item) return null;
  const markSeen = () => {
    try {
      const seen = readSeen();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...seen, item.key].slice(-200)));
    } catch {
      // Fără localStorage (navigare privată): vestea apare din nou data viitoare.
    }
  };
  return (
    <aside className="news-banner" aria-label={t('label')}>
      <span className="news-banner__icon" aria-hidden="true">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
      <p className="news-banner__text">
        {t('resolved', { title: item.title })}{' '}
        <Link href={item.href} onClick={markSeen}>
          {t('look')}
        </Link>
      </p>
      <button
        type="button"
        className="news-banner__close"
        aria-label={t('close')}
        onClick={() => {
          markSeen();
          setItem(null);
        }}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </aside>
  );
}
