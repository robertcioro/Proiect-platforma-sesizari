'use client';

import { TextField } from '@sesizo/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { InstitutionListItem } from '../lib/api.server';
import { normalizeForSearch, readRemembered, type Remembered } from '../lib/remembered';

// „Lângă tine”: primăria cu centrul hărții la cel mult 30 km.
const NEAR_KM = 30;

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

type Locate =
  { state: 'idle' | 'busy' | 'denied' | 'none' } | { state: 'found'; slug: string; name: string };

export function InstitutionPicker({
  institutions,
  initialQuery = '',
}: {
  institutions: InstitutionListItem[];
  /** Căutarea venită din adresă (?q=…), ex. din caseta de pe site-ul de prezentare. */
  initialQuery?: string;
}) {
  const t = useTranslations('picker');
  const [query, setQuery] = useState(initialQuery);
  const [remembered, setRemembered] = useState<Remembered | null>(null);
  const [locate, setLocate] = useState<Locate>({ state: 'idle' });
  const statusRef = useRef<HTMLParagraphElement>(null);

  // Citit după afișare (localStorage există doar în browser).
  useEffect(() => {
    const r = readRemembered();
    if (r && institutions.some((i) => i.slug === r.slug)) setRemembered(r);
  }, [institutions]);

  const nearSlug = locate.state === 'found' ? locate.slug : null;
  const filtered = useMemo(() => {
    const q = normalizeForSearch(query);
    const list = q
      ? institutions.filter((i) => normalizeForSearch(i.name).includes(q))
      : institutions;
    // Primăria de lângă tine urcă prima.
    return nearSlug
      ? [...list].sort((a, b) => Number(b.slug === nearSlug) - Number(a.slug === nearSlug))
      : list;
  }, [institutions, query, nearSlug]);

  /** Locația se folosește doar aici, în browser: nu pleacă spre server. */
  function findNear() {
    if (!('geolocation' in navigator)) return setLocate({ state: 'denied' });
    setLocate({ state: 'busy' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const best = institutions
          .filter((i) => i.center)
          .map((i) => ({ i, d: distanceKm(me, i.center!) }))
          .sort((a, b) => a.d - b.d)[0];
        setLocate(
          best && best.d <= NEAR_KM
            ? { state: 'found', slug: best.i.slug, name: best.i.name }
            : { state: 'none' },
        );
        requestAnimationFrame(() => statusRef.current?.focus());
      },
      () => setLocate({ state: 'denied' }),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }

  const locateMessage =
    locate.state === 'found'
      ? t('located', { name: locate.name })
      : locate.state === 'none'
        ? t('locateNone')
        : locate.state === 'denied'
          ? t('locateDenied')
          : null;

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

      <button
        type="button"
        className="ui-button ui-button--dark ui-button--large ui-button--block locate-button"
        onClick={findNear}
        disabled={locate.state === 'busy'}
      >
        <svg
          aria-hidden="true"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <circle cx="12" cy="12" r="3" />
          <circle cx="12" cy="12" r="8" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
        {locate.state === 'busy' ? t('locating') : t('locate')}
      </button>
      {locateMessage ? (
        <p ref={statusRef} tabIndex={-1} className="locate-status" role="status">
          {locateMessage}
        </p>
      ) : (
        <p className="muted small">{t('locateNote')}</p>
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
          {filtered.map((i) => {
            const near = i.slug === nearSlug;
            return (
              <li key={i.slug}>
                <Link
                  href={`/${i.slug}`}
                  className={near ? 'institution-link institution-link--near' : 'institution-link'}
                  style={i.color ? ({ '--inst-color': i.color } as CSSProperties) : undefined}
                >
                  <span className="institution-link__mark" aria-hidden="true">
                    {i.logoVersion ? (
                      <img
                        src={`/api/public/institutions/${i.slug}/logo?v=${i.logoVersion}`}
                        alt=""
                        width={32}
                        height={32}
                      />
                    ) : (
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 2l8 3v6c0 5-3.4 9.2-8 11-4.6-1.8-8-6-8-11V5z" />
                      </svg>
                    )}
                  </span>
                  <span className="institution-link__text">
                    <span className="institution-link__name">{i.name}</span>
                    <span className="institution-link__stat">
                      {t('resolvedMonth', { count: i.resolvedThisMonth })}
                    </span>
                  </span>
                  {near && <span className="institution-link__near">{t('near')}</span>}
                  <svg
                    className="institution-link__chevron"
                    aria-hidden="true"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
