'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { PlatformDashboard } from '../../../../lib/api.server';
import { InstitutionsMap } from '../InstitutionsMap';
import { PulseFeed } from '../PulseFeed';

const SLIDES = ['numbers', 'people', 'live', 'ranking'] as const;
const SECONDS = 12;
const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

/**
 * Modul prezentare (televizor în birou, întâlniri cu primarii): cifre mari, fără date personale,
 * rotire automată între secțiuni. Datele se reîmprospătează la fiecare minut.
 */
export function Presentation({ data }: { data: PlatformDashboard }) {
  const t = useTranslations('presentation');
  const td = useTranslations('platformDashboard');
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [full, setFull] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setSlide((s) => (s + 1) % SLIDES.length), SECONDS * 1000);
    return () => clearInterval(timer);
  }, [paused]);

  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 60_000);
    const onFull = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      clearInterval(timer);
      document.removeEventListener('fullscreenchange', onFull);
    };
  }, [router]);

  const tot = data.totals;
  const answers = tot.satisfied + tot.unsatisfied;
  const active = data.institutions.filter((i) => i.state === 'active');
  const ranking = active
    .filter((i) => i.avgDays !== null)
    .sort((a, b) => a.avgDays! - b.avgDays!)
    .slice(0, 5);
  const current = SLIDES[slide]!;

  return (
    <div ref={rootRef} className={full ? 'show show--full' : 'show'}>
      <div className="show__bar">
        <p className="show__brand">{t('title')}</p>
        <div className="show__controls">
          <button
            type="button"
            className="ui-button ui-button--secondary"
            onClick={() =>
              full ? void document.exitFullscreen() : void rootRef.current?.requestFullscreen()
            }
          >
            {full ? t('exitFull') : t('full')}
          </button>
          <button
            type="button"
            className="ui-button ui-button--secondary"
            onClick={() => setPaused((p) => !p)}
            aria-pressed={paused}
          >
            {paused ? t('play') : t('pause')}
          </button>
          <button
            type="button"
            className="ui-button ui-button--secondary"
            onClick={() => setSlide((s) => (s + 1) % SLIDES.length)}
          >
            {t('next')}
          </button>
        </div>
      </div>

      <section className="show__slide" aria-live="polite" aria-labelledby="show-title">
        <h2 id="show-title" className="show__title">
          {t(`slide.${current}`)}
        </h2>

        {current === 'numbers' && (
          <div className="show__numbers">
            <BigNumber value={nf.format(tot.total)} label={t('total')} />
            <BigNumber value={nf.format(tot.received)} label={td('kpiReceived.month')} />
            <BigNumber
              value={tot.received ? `${Math.round((tot.resolved / tot.received) * 100)}%` : '—'}
              label={t('resolvedShare')}
            />
            <BigNumber
              value={tot.avgDays === null ? '—' : td('days', { days: nf.format(tot.avgDays) })}
              label={td('kpiAvg')}
            />
            <BigNumber
              value={answers ? `${Math.round((tot.satisfied / answers) * 100)}%` : '—'}
              label={td('kpiSatisfaction')}
            />
            <BigNumber value={String(data.institutionCounts.active)} label={t('institutions')} />
          </div>
        )}

        {current === 'people' && (
          <div className="show__numbers">
            <BigNumber value={nf.format(data.usersTotal)} label={t('people')} />
            {data.roles.map((r) => (
              <BigNumber
                key={r.role}
                value={nf.format(r.active + r.pending)}
                label={td(`role.${r.role}`)}
              />
            ))}
          </div>
        )}

        {current === 'live' && (
          <div className="show__live">
            <InstitutionsMap items={active} />
            <PulseFeed initial={data.recent} compact />
          </div>
        )}

        {current === 'ranking' && (
          <ol className="show__ranking">
            {ranking.length === 0 ? (
              <li>{t('rankingEmpty')}</li>
            ) : (
              ranking.map((i, n) => (
                <li key={i.id}>
                  <span className="show__pos" aria-hidden="true">
                    {String(n + 1).padStart(2, '0')}
                  </span>
                  <span className="show__name">{i.name}</span>
                  <span className="show__value">{td('days', { days: nf.format(i.avgDays!) })}</span>
                </li>
              ))
            )}
          </ol>
        )}
      </section>

      <ol className="show__dots" aria-label={t('slides')}>
        {SLIDES.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              className="show__dot"
              aria-current={i === slide ? 'step' : undefined}
              aria-label={t(`slide.${s}`)}
              onClick={() => setSlide(i)}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

function BigNumber({ value, label }: { value: string; label: string }) {
  return (
    <div className="show__big">
      <p className="show__value-big">{value}</p>
      <p className="show__label">{label}</p>
    </div>
  );
}
