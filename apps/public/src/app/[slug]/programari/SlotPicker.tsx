'use client';

import { Alert, Button } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

interface Day {
  day: string;
  slots: Array<{ startsAt: string; endsAt: string }>;
}

const TZ = 'Europe/Bucharest';
const SPAN = 14;
const dayFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const longDayFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const timeFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: TZ,
  hour: '2-digit',
  minute: '2-digit',
});
const fullFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: TZ,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
});

/** „luni, 17 noiembrie, 09:30” (ora României). */
export const formatWhen = (iso: string) => fullFmt.format(new Date(iso));

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Alegerea zilei și a orei: două săptămâni odată (zilele fără ore libere sunt dezactivate), apoi
 * orele libere din ziua aleasă. Orele vin de la server, în ora României.
 */
export function SlotPicker({
  slug,
  serviceId,
  selected,
  onSelect,
}: {
  slug: string;
  serviceId: string;
  selected: string | null;
  onSelect: (startsAt: string) => void;
}) {
  const t = useTranslations('appointments');
  const [from, setFrom] = useState<string | null>(null);
  const [days, setDays] = useState<Day[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  // Prima zi din care se poate programa (azi, în ora României).
  const [first, setFirst] = useState<string | null>(null);

  const load = useCallback(
    async (start: string | null) => {
      setFailed(false);
      setDays(null);
      try {
        const q = new URLSearchParams({ days: String(SPAN) });
        if (start) q.set('from', start);
        const res = await fetch(
          `/api/public/institutions/${slug}/appointments/services/${serviceId}/slots?${q}`,
          { cache: 'no-store' },
        );
        if (!res.ok) throw new Error(String(res.status));
        const list = (await res.json()) as Day[];
        setDays(list);
        setFrom(list[0]?.day ?? start);
        if (!start) setFirst(list[0]?.day ?? null);
        setDay(list.find((d) => d.slots.length > 0)?.day ?? null);
      } catch {
        setFailed(true);
      }
    },
    [slug, serviceId],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  if (failed) {
    return (
      <Alert tone="error">
        {t('loadFailed')}{' '}
        <button type="button" className="link-button" onClick={() => void load(from)}>
          {t('retry')}
        </button>
      </Alert>
    );
  }
  if (!days)
    return (
      <p className="muted" role="status">
        {t('loading')}
      </p>
    );

  const current = days.find((d) => d.day === day);
  const any = days.some((d) => d.slots.length > 0);
  return (
    <div className="slot-picker stack">
      <ul className="slot-picker__days" aria-label={t('daysLabel')}>
        {days.map((d) => {
          const label = dayFmt.format(new Date(`${d.day}T00:00:00Z`));
          return (
            <li key={d.day}>
              <button
                type="button"
                className="slot-day"
                aria-pressed={d.day === day}
                disabled={d.slots.length === 0}
                onClick={() => setDay(d.day)}
              >
                <span className="slot-day__name">{label}</span>
                <span className="slot-day__count">
                  {d.slots.length ? t('free', { count: d.slots.length }) : t('full')}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="slot-picker__nav">
        {from && first && from > first && (
          <Button variant="secondary" onClick={() => void load(addDays(from, -SPAN))}>
            {t('prevDays')}
          </Button>
        )}
        {from && (
          <Button variant="secondary" onClick={() => void load(addDays(from, SPAN))}>
            {t('moreDays')}
          </Button>
        )}
      </div>
      {!any && <p className="muted">{t('noSlots')}</p>}
      {current && (
        <ul
          className="slot-picker__times"
          aria-label={t('slotsLabel', {
            day: longDayFmt.format(new Date(`${current.day}T00:00:00Z`)),
          })}
        >
          {current.slots.map((s) => (
            <li key={s.startsAt}>
              <button
                type="button"
                className="slot-time"
                aria-pressed={selected === s.startsAt}
                onClick={() => onSelect(s.startsAt)}
              >
                {timeFmt.format(new Date(s.startsAt))}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
