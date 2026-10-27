'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export interface DailyPoint {
  day: string;
  received: number;
  resolved: number;
}

// Culorile seriilor (verificate pentru daltonism și contrast pe fundal alb), în ordine fixă.
const SERIES = [
  { key: 'received', color: '#2a78d6' },
  { key: 'resolved', color: '#eb6834' },
] as const;

const HEIGHT = 260;
const PAD = { top: 16, right: 92, bottom: 32, left: 40 };

const dayFmt = new Intl.DateTimeFormat('ro-RO', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const longFmt = new Intl.DateTimeFormat('ro-RO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const monthFmt = new Intl.DateTimeFormat('ro-RO', { month: 'short', timeZone: 'UTC' });
const monthLongFmt = new Intl.DateTimeFormat('ro-RO', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** Pas „rotund” pentru axa verticală (1, 2, 5, 10, 20…), cu cel mult ~4 linii de ghidaj. */
function niceStep(max: number) {
  const raw = Math.max(1, max) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  return Math.max(1, step);
}

/**
 * Grafic cu două linii: sesizări primite și rezolvate, pe zile.
 * Mouse / atingere / săgeți: arată cifrele zilei. Aceleași date sunt și în tabelul de dedesubt.
 */
export function TrendChart({
  data,
  granularity = 'day',
}: {
  data: DailyPoint[];
  /** „month”: fiecare punct e o lună (`day` = prima zi a lunii). */
  granularity?: 'day' | 'month';
}) {
  const t = useTranslations('dashboard');
  const short = granularity === 'month' ? monthFmt : dayFmt;
  const long = granularity === 'month' ? monthLongFmt : longFmt;
  const id = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = data.length;
  const max = Math.max(1, ...data.flatMap((d) => [d.received, d.resolved]));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const innerW = width - PAD.left - PAD.right;
  const innerH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  // Cel mult ~6 date pe axa orizontală, ca să nu se suprapună.
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 90))));

  const path = (key: 'received' | 'resolved') =>
    data.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join('');

  // Etichetele de la capătul liniilor: dacă ar fi prea apropiate, se depărtează.
  const last = data[n - 1];
  const endY = SERIES.map((s) => (last ? y(last[s.key]) : 0));
  if (Math.abs(endY[0]! - endY[1]!) < 16) {
    const mid = (endY[0]! + endY[1]!) / 2;
    const upper = endY[0]! <= endY[1]! ? 0 : 1;
    endY[upper] = mid - 8;
    endY[1 - upper] = mid + 8;
  }

  function pick(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const i = n <= 1 ? 0 : Math.round(((px - PAD.left) / innerW) * (n - 1));
    setActive(Math.min(n - 1, Math.max(0, i)));
  }

  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      setActive((a) => Math.min(n - 1, Math.max(0, (a ?? (delta > 0 ? -1 : n)) + delta)));
    } else if (e.key === 'Escape') {
      setActive(null);
    }
  }

  const point = active !== null ? data[active] : undefined;
  const tipLeft = active !== null ? (x(active) / width) * 100 : 0;

  return (
    <div className="trend">
      <ul className="legend" aria-hidden="true">
        {SERIES.map((s) => (
          <li key={s.key}>
            <span className="legend__swatch" style={{ background: s.color }} />
            {t(s.key)}
          </li>
        ))}
      </ul>
      <div ref={wrapRef} className="trend__plot">
        <svg
          width="100%"
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-labelledby={`${id}-desc`}
          tabIndex={0}
          className="trend__svg"
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          <desc id={`${id}-desc`}>
            {t(granularity === 'month' ? 'trendMonthDesc' : 'trendDesc')}
          </desc>
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={PAD.left}
                x2={PAD.left + innerW}
                y1={y(v)}
                y2={y(v)}
                className={v === 0 ? 'trend__baseline' : 'trend__grid'}
              />
              <text x={PAD.left - 8} y={y(v)} className="trend__tick" textAnchor="end" dy="0.32em">
                {v}
              </text>
            </g>
          ))}
          {data.map((d, i) =>
            // Ultima zi are mereu etichetă; cea dinaintea ei se sare dacă ar fi prea aproape.
            (i % every === 0 && n - 1 - i >= every * 0.6) || i === n - 1 ? (
              <text
                key={d.day}
                x={x(i)}
                y={HEIGHT - 8}
                className="trend__tick"
                textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}
              >
                {short.format(asDate(d.day))}
              </text>
            ) : null,
          )}
          {active !== null && (
            <line
              x1={x(active)}
              x2={x(active)}
              y1={PAD.top}
              y2={PAD.top + innerH}
              className="trend__crosshair"
            />
          )}
          {SERIES.map((s, si) => (
            <g key={s.key}>
              <path
                d={path(s.key)}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {last && (
                <>
                  <circle
                    cx={x(n - 1)}
                    cy={y(last[s.key])}
                    r={4}
                    fill={s.color}
                    stroke="#ffffff"
                    strokeWidth={2}
                  />
                  <text x={x(n - 1) + 10} y={endY[si]} dy="0.32em" className="trend__end">
                    {t(s.key)}
                  </text>
                </>
              )}
              {point && (
                <circle
                  cx={x(active!)}
                  cy={y(point[s.key])}
                  r={5}
                  fill={s.color}
                  stroke="#ffffff"
                  strokeWidth={2}
                />
              )}
            </g>
          ))}
        </svg>
        {point && (
          <div
            className="trend__tip"
            style={{
              left: `${tipLeft}%`,
              transform: `translateX(${tipLeft > 60 ? 'calc(-100% - 12px)' : '12px'})`,
            }}
            aria-live="polite"
          >
            <p className="trend__tip-day">{long.format(asDate(point.day))}</p>
            {SERIES.map((s) => (
              <p key={s.key} className="trend__tip-row">
                <span className="legend__swatch" style={{ background: s.color }} />
                {t(s.key)}
                <strong>{point[s.key]}</strong>
              </p>
            ))}
          </div>
        )}
      </div>
      <details className="as-table">
        <summary>{t('showTable')}</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label={t('trendTitle')}>
          <table className="reports-table">
            <caption className="ui-visually-hidden">{t('trendTitle')}</caption>
            <thead>
              <tr>
                <th scope="col">{t(granularity === 'month' ? 'colMonth' : 'colDay')}</th>
                <th scope="col" className="num">
                  {t('received')}
                </th>
                <th scope="col" className="num">
                  {t('resolved')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.day}>
                  <td>{long.format(asDate(d.day))}</td>
                  <td className="num">{d.received}</td>
                  <td className="num">{d.resolved}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
