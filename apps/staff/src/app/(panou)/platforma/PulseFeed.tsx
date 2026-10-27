'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { PulseEvent } from '../../../lib/api.server';

const MAX = 12;

/** „Acum 12 secunde”, „acum 3 minute”… (se actualizează singur). */
function ago(at: string, now: number, t: ReturnType<typeof useTranslations>) {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (s < 60) return t('agoSeconds', { n: s });
  if (s < 3600) return t('agoMinutes', { n: Math.floor(s / 60) });
  if (s < 86_400) return t('agoHours', { n: Math.floor(s / 3600) });
  return t('agoDays', { n: Math.floor(s / 86_400) });
}

/**
 * „Pulsul platformei”: sesizările primite și rezolvate, în timp real (fără reîncărcarea paginii).
 * Pornește cu ultimele evenimente; cele noi apar sus, cu o scurtă evidențiere.
 */
export function PulseFeed({
  initial,
  onEvent,
  compact = false,
}: {
  initial: PulseEvent[];
  onEvent?: (e: PulseEvent) => void;
  compact?: boolean;
}) {
  const t = useTranslations('platformDashboard');
  const [events, setEvents] = useState<Array<PulseEvent & { fresh?: boolean }>>(initial);
  const [now, setNow] = useState(() => Date.now());
  const [live, setLive] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [announce, setAnnounce] = useState('');

  useEffect(() => {
    const source = new EventSource('/api/platform/pulse');
    source.onopen = () => setLive('live');
    source.onerror = () => setLive('offline');
    source.addEventListener('pulse', (msg) => {
      const e = JSON.parse((msg as MessageEvent<string>).data) as PulseEvent;
      setEvents((list) => [{ ...e, fresh: true }, ...list].slice(0, MAX));
      setAnnounce(
        t(e.kind === 'resolved' ? 'announceResolved' : 'announceReceived', {
          category: e.category,
          institution: e.institution,
        }),
      );
      onEvent?.(e);
    });
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => {
      source.close();
      clearInterval(timer);
    };
  }, [t, onEvent]);

  return (
    <div className={compact ? 'pulse pulse--compact' : 'pulse'}>
      <p className={`pulse__status pulse__status--${live}`}>
        <span aria-hidden="true" className="pulse__dot" />
        {t(`live.${live}`)}
      </p>
      {/* Doar ultimul eveniment e anunțat cititoarelor de ecran (nu toată lista). */}
      <p className="ui-visually-hidden" aria-live="polite">
        {announce}
      </p>
      {events.length === 0 ? (
        <p className="muted">{t('pulseEmpty')}</p>
      ) : (
        // Lista se derulează: poate primi focus, ca să se poată derula și de la tastatură.
        <ul className="pulse__list" tabIndex={0} aria-label={t('pulseList')}>
          {events.map((e, i) => (
            <li
              key={`${e.at}-${e.institution}-${i}`}
              className={e.fresh ? 'pulse__item pulse__item--fresh' : 'pulse__item'}
            >
              <span
                className={`pulse__kind pulse__kind--${e.kind}`}
                aria-label={t(`kind.${e.kind}`)}
                role="img"
              >
                {e.kind === 'resolved' ? '✓' : '+'}
              </span>
              <span className="pulse__text">
                <strong>{e.category}</strong>
                <span className="muted"> · {e.institution}</span>
              </span>
              <span className="muted small pulse__ago">{ago(e.at, now, t)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
