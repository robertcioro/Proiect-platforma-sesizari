'use client';

import { TextField } from '@sesizo/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import type { InstitutionSummary } from '../lib/api.server';
import { normalizeForSearch, readRemembered, type Remembered } from '../lib/remembered';

export function InstitutionPicker({
  institutions,
  initialQuery = '',
}: {
  institutions: InstitutionSummary[];
  /** Căutarea venită din adresă (?q=…), ex. din caseta de pe site-ul de prezentare. */
  initialQuery?: string;
}) {
  const t = useTranslations('picker');
  const [query, setQuery] = useState(initialQuery);
  const [remembered, setRemembered] = useState<Remembered | null>(null);

  // Citit după afișare (localStorage există doar în browser).
  useEffect(() => {
    const r = readRemembered();
    if (r && institutions.some((i) => i.slug === r.slug)) setRemembered(r);
  }, [institutions]);

  const filtered = useMemo(() => {
    const q = normalizeForSearch(query);
    return q ? institutions.filter((i) => normalizeForSearch(i.name).includes(q)) : institutions;
  }, [institutions, query]);

  return (
    <div className="stack">
      {remembered && (
        <section aria-label={t('lastChoice')} className="stack">
          <Link
            href={`/${remembered.slug}`}
            className="ui-button ui-button--primary ui-button--large ui-button--block"
          >
            {t('continueTo', { name: remembered.name })}
          </Link>
        </section>
      )}

      <TextField
        label={t('search')}
        hint={t('searchHint')}
        type="search"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {/* Numărul de rezultate e anunțat de cititoarele de ecran pe măsură ce se scrie. */}
      <p className="muted" role="status" aria-live="polite">
        {t('results', { count: filtered.length })}
      </p>

      {filtered.length === 0 ? (
        <p>{t('noResults')}</p>
      ) : (
        <ul className="institution-list">
          {filtered.map((i) => (
            <li key={i.slug}>
              <Link href={`/${i.slug}`} className="institution-link">
                {i.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
