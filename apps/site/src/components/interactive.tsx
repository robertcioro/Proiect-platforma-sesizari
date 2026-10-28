'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

/*
 * Părțile interactive ale site-ului: demonstrații care rulează doar în browser, cu date de probă.
 * Nu trimit nimic nicăieri.
 */

const Check = () => (
  <span className="check" aria-hidden="true">
    <svg
      width="14"
      height="14"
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
);

/** „Fără platformă / Cu {produs}”: comutator între cele două liste. */
export function Compare({ product }: { product: string }) {
  const t = useTranslations('compare');
  const [after, setAfter] = useState(true);
  const items = t.raw(after ? 'afterItems' : 'beforeItems') as string[];
  return (
    <section className="wrap section" aria-labelledby="compara-titlu">
      <div className="compare__head">
        <h2 id="compara-titlu" className="section-title">
          {t('title')}
        </h2>
        <div role="group" aria-label={t('groupLabel')} className="pills">
          <button
            type="button"
            className="pill pill--blue"
            aria-pressed={!after}
            onClick={() => setAfter(false)}
          >
            {t('before')}
          </button>
          <button
            type="button"
            className="pill pill--blue"
            aria-pressed={after}
            onClick={() => setAfter(true)}
          >
            {t('after', { product })}
          </button>
        </div>
      </div>
      <ul className="grid-auto" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
        {items.map((text) => (
          <li
            key={text}
            className={`flow-item ${after ? 'flow-item--after' : 'flow-item--before'}`}
          >
            <span className="mark" aria-hidden="true">
              {after ? '✓' : '✕'}
            </span>
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** „Drumul unei sesizări”: pașii se pot apăsa; detaliile pasului ales apar dedesubt. */
export function Steps() {
  const t = useTranslations('steps');
  const items = t.raw('items') as Array<{ title: string; text: string; who: string; sees: string }>;
  const [step, setStep] = useState(0);
  const cur = items[step]!;
  return (
    <section id="ciclu" className="wrap section" aria-labelledby="ciclu-titlu">
      <h2 id="ciclu-titlu" className="section-title">
        {t('title')}
      </h2>
      <p className="section-lead">{t('lead')}</p>
      <div className="card card--flat" style={{ padding: 'clamp(20px, 3.5vw, 40px)' }}>
        <div className="steps__track">
          <div className="steps__line" aria-hidden="true" />
          <div
            className="steps__fill"
            aria-hidden="true"
            style={{ width: `calc((100% - 56px) * ${step / (items.length - 1)})` }}
          />
          <ol className="steps__list">
            {items.map((s, i) => (
              <li key={s.title}>
                <button
                  type="button"
                  aria-pressed={step === i}
                  className={`step-btn ${step >= i ? 'step-btn--reached' : ''}`}
                  onClick={() => setStep(i)}
                >
                  <span className="step-btn__n">{i + 1}</span>
                  <span className="step-btn__label">{s.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div className="step-detail" aria-live="polite">
          <div className="step-detail__main">
            <div className="kicker">{t('of', { n: step + 1, total: items.length })}</div>
            <h3>{cur.title}</h3>
            <p>{cur.text}</p>
          </div>
          <div className="step-detail__side">
            <div className="fact">
              <span>{t('who')}</span>
              <strong>{cur.who}</strong>
            </div>
            <div className="fact">
              <span>{t('sees')}</span>
              <strong>{cur.sees}</strong>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const ROLES = ['public', 'operator', 'field'] as const;
type Role = (typeof ROLES)[number];

/** „Un produs, trei ecrane”: file pe roluri, cu ecranul fiecărui rol. */
export function Roles() {
  const t = useTranslations('roles');
  const [role, setRole] = useState<Role>('public');
  const points = t.raw(`${role}.points`) as string[];
  const rows = t.raw('screen.rows') as Array<{ title: string; meta: string; status: string }>;
  const badges = ['badge--new', 'badge--work', 'badge--late', 'badge--done'];
  const icons = ['#fdecd8', '#fff4c2', '#e5f6ec', '#dff3f7'];
  return (
    <section id="produs" className="wrap section" aria-labelledby="roluri-titlu">
      <div className="center" style={{ marginBottom: 26 }}>
        <h2 id="roluri-titlu" className="section-title">
          {t('title')}
        </h2>
        <p className="section-lead" style={{ marginBottom: 22 }}>
          {t('lead')}
        </p>
        <div role="tablist" aria-label={t('tablist')} className="pills">
          {ROLES.map((r) => (
            <button
              key={r}
              type="button"
              role="tab"
              id={`fila-${r}`}
              aria-selected={role === r}
              aria-controls="rol-panou"
              className="pill"
              onClick={() => setRole(r)}
            >
              {t(`${r}.label`)}
            </button>
          ))}
        </div>
      </div>
      <div id="rol-panou" role="tabpanel" aria-labelledby={`fila-${role}`} className="card roles">
        <div className="roles__text">
          <div className="kicker">{t(`${role}.kicker`)}</div>
          <h3>{t(`${role}.title`)}</h3>
          <p>{t(`${role}.text`)}</p>
          <ul className="checks">
            {points.map((p) => (
              <li key={p}>
                <Check />
                {p}
              </li>
            ))}
          </ul>
        </div>
        <div className="stage" aria-hidden="true">
          {role === 'public' && (
            <div className="mini-phone" key="public">
              <div className="mini-phone__screen">
                <div className="mini-phone__title">{t('screen.yourReport')}</div>
                <div className="row__meta">SZ-2026-000124 · Nr. 1248</div>
                <ol className="timeline">
                  <li>
                    <span className="tl-dot tl-dot--done" />
                    {t('screen.received')}
                  </li>
                  <li>
                    <span className="tl-dot tl-dot--done" />
                    {t('screen.assigned')}
                  </li>
                  <li className="tl-now">
                    <span className="tl-dot tl-dot--now" />
                    {t('screen.working')}
                  </li>
                  <li className="tl-later">
                    <span className="tl-dot" />
                    {t('screen.resolved')}
                  </li>
                </ol>
                <div className="box">
                  <div className="row__meta" style={{ fontWeight: 700 }}>
                    {t('screen.messageLabel')}
                  </div>
                  <div style={{ fontSize: 13 }}>{t('screen.message')}</div>
                </div>
              </div>
            </div>
          )}
          {role === 'operator' && (
            <div className="list-window" key="operator">
              <div className="list-window__head">
                {t('screen.list')}
                <small>{t('screen.filters')}</small>
              </div>
              {rows.map((r, i) => (
                <div className="row" key={r.title}>
                  <span className="row__icon" style={{ background: icons[i] }} />
                  <div className="row__main">
                    <div className="row__title">{r.title}</div>
                    <div className="row__meta">{r.meta}</div>
                  </div>
                  <span className={`badge ${badges[i]}`}>{r.status}</span>
                </div>
              ))}
            </div>
          )}
          {role === 'field' && (
            <div className="mini-phone" key="field">
              <div className="mini-phone__screen">
                <div className="mini-phone__title">{t('screen.myWork')}</div>
                <div className="box" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="row__title">{t('screen.workTitle')}</div>
                  <div className="row__meta">{t('screen.workMeta')}</div>
                  <div style={{ height: 80, borderRadius: 12, background: '#d6deea' }} />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <span className="badge" style={{ background: '#f2f4f7', textAlign: 'center' }}>
                      {t('screen.route')}
                    </span>
                    <span
                      className="badge colored"
                      style={{ background: 'var(--s-blue)', textAlign: 'center' }}
                    >
                      {t('screen.start')}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// Culori verificate pentru text alb (contrast de cel puțin 4,5:1).
export const CONFIG_COLORS = ['#2648c9', '#0b6b5d', '#6941c6', '#b42318', '#1f6f43', '#344054'];

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  return words.map((w) => w[0]!.toUpperCase()).join('') || 'SO';
}

/** „Vedeți-l cu numele și culorile voastre”: portalul și panoul se recolorează pe loc. */
export function Configurator() {
  const t = useTranslations('configurator');
  const [name, setName] = useState('');
  const [color, setColor] = useState(0);
  const names = t.raw('colors') as string[];
  const cats = t.raw('categories') as string[];
  const col = CONFIG_COLORS[color]!;
  const shown = name.trim() || t('defaultName');
  const ini = initials(name);
  return (
    <section id="configurator" className="wrap section" aria-labelledby="config-titlu">
      <div className="card config">
        <div className="config__form">
          <div className="kicker">{t('kicker')}</div>
          <h2 id="config-titlu">{t('title')}</h2>
          <p>{t('text')}</p>
          <label htmlFor="config-nume" className="field-label">
            {t('nameLabel')}
          </label>
          <input
            id="config-nume"
            className="text-input"
            type="text"
            maxLength={40}
            autoComplete="organization"
            placeholder={t('namePlaceholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div id="config-culoare" className="field-label">
            {t('colorLabel')}
          </div>
          <div role="radiogroup" aria-labelledby="config-culoare" className="swatches">
            {CONFIG_COLORS.map((hex, i) => (
              <button
                key={hex}
                type="button"
                role="radio"
                aria-checked={color === i}
                aria-label={names[i]}
                className="swatch"
                style={{
                  background: hex,
                  boxShadow: color === i ? `0 0 0 3px #ffffff, 0 0 0 6px ${hex}` : undefined,
                }}
                onClick={() => setColor(i)}
              />
            ))}
          </div>
          <p className="note">{t('note')}</p>
        </div>
        <div className="stage" role="img" aria-label={t('previewLabel')}>
          <div className="mini-phone" style={{ width: 240 }}>
            <div className="mini-phone__screen" style={{ height: 420 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="logo-tile" style={{ background: col }}>
                  {ini}
                </span>
                <span className="row__title" style={{ fontSize: 13, lineHeight: 1.2 }}>
                  {shown}
                </span>
              </div>
              <div className="box colored" style={{ background: col }}>
                <div style={{ fontSize: 11 }}>{t('welcome')}</div>
                <div style={{ fontWeight: 800, fontSize: 15, lineHeight: 1.25 }}>
                  {t('headline')}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {cats.map((c) => (
                  <div
                    key={c}
                    className="box"
                    style={{ padding: 10, fontSize: 12, fontWeight: 700 }}
                  >
                    {c}
                  </div>
                ))}
              </div>
              <div style={{ flex: 1, background: '#dfe6f3', borderRadius: 14 }} />
              <div
                className="badge colored"
                style={{ background: col, textAlign: 'center', padding: 12, fontSize: 13 }}
              >
                {t('send')}
              </div>
            </div>
          </div>
          <div className="mini-panel">
            <div className="mini-panel__side" style={{ background: col }}>
              <span
                className="logo-tile"
                style={{ background: 'rgba(0,0,0,0.28)', width: 30, height: 30 }}
              >
                {ini}
              </span>
              <i />
              <i />
              <i />
            </div>
            <div className="mini-panel__main">
              {t('panelTitle')}
              <i />
              <i />
              <i />
              <span className="badge colored" style={{ background: col, alignSelf: 'flex-start' }}>
                {t('validate')}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const PANEL_START = [0, 1, 0, 2, 0];
const PANEL_LATE = 2; // a treia sesizare are termenul depășit

/** „Încercați panoul”: sesizări de probă duse până la „Rezolvată”. */
export function PanelDemo() {
  const t = useTranslations('panel');
  const [panel, setPanel] = useState(PANEL_START);
  const [msg, setMsg] = useState<string>(t('start'));
  const service = t('service');
  const rows = t.raw('rows') as Array<{ title: string; meta: string }>;
  const states = t.raw('states') as string[];
  const icons = ['#fdecd8', '#fff4c2', '#e5f6ec', '#dff3f7', '#fdecd8'];
  const badges = ['badge--new', 'badge--valid', 'badge--work', 'badge--done'];
  const lateCount = panel[PANEL_LATE]! < 3 ? 1 : 0;
  const count = (f: (x: number) => boolean) => panel.filter(f).length;
  const counters: Array<[string, number, string]> = [
    [t('counters.new'), count((x) => x === 0), '#7a3e00'],
    [t('counters.working'), count((x) => x === 1 || x === 2), 'var(--s-blue-dark)'],
    [t('counters.late'), lateCount, lateCount ? '#b42318' : 'var(--s-muted)'],
    [t('counters.resolved'), count((x) => x === 3), 'var(--s-green-dark)'],
  ];
  const advance = (i: number) => {
    const st = panel[i]!;
    const next = panel.slice();
    next[i] = Math.min(3, st + 1);
    setPanel(next);
    setMsg(t(`messages.${st}`, { service }));
  };
  return (
    <section id="panou" className="wrap section" aria-labelledby="panou-titlu">
      <div className="panel__head">
        <div>
          <h2 id="panou-titlu" className="section-title">
            {t('title')}
          </h2>
          <p className="section-lead" style={{ margin: 0 }}>
            {t('lead')}
          </p>
        </div>
        <button
          type="button"
          className="btn btn--light btn--small"
          onClick={() => {
            setPanel(PANEL_START);
            setMsg(t('start'));
          }}
        >
          {t('reset')}
        </button>
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="counters">
          {counters.map(([label, value, color]) => (
            <div className="counter" key={label}>
              <span>{label}</span>
              <strong style={{ color }}>{value}</strong>
            </div>
          ))}
        </div>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {rows.map((r, i) => {
            const st = panel[i]!;
            const late = i === PANEL_LATE && st < 3;
            return (
              <li className="panel-row" key={r.title}>
                <span
                  aria-hidden="true"
                  className={`row__icon ${late ? 'row__icon--late' : ''}`}
                  style={{ background: icons[i] }}
                />
                <div className="row__main">
                  <div className="row__title">{r.title}</div>
                  <div className="row__meta">{late ? `${r.meta} · ${t('lateMeta')}` : r.meta}</div>
                </div>
                <span className={`badge ${late ? 'badge--late' : badges[st]}`}>
                  {late ? t('late') : states[st]}
                </span>
                {st < 3 ? (
                  <button
                    type="button"
                    className={`btn btn--small ${st === 0 ? 'btn--primary' : 'btn--dark'}`}
                    onClick={() => advance(i)}
                  >
                    {t(`actions.${st}`, { service })}
                  </button>
                ) : (
                  <span className="done-text">{t('done')}</span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="status-line" role="status" aria-live="polite">
          {msg}
        </div>
      </div>
    </section>
  );
}

const PERIOD_BARS = [
  [40, 55, 48, 70, 62, 85],
  [62, 50, 74, 58, 80, 72],
  [30, 45, 52, 60, 68, 90],
];

/** „Dovada rezolvării” (glisor înainte/după) și „Rapoarte” (luna, trimestrul, anul). */
export function ProofReports() {
  const t = useTranslations();
  const [compare, setCompare] = useState(50);
  const [period, setPeriod] = useState(0);
  const periods = t.raw('reports.periods') as string[];
  return (
    <section className="wrap section">
      <div className="two">
        <div className="card card--flat">
          <h2>{t('proof.title')}</h2>
          <p>{t('proof.text')}</p>
          <div className="compare-img" aria-hidden="true">
            <svg
              width="100%"
              height="100%"
              viewBox="0 0 400 260"
              preserveAspectRatio="xMidYMid slice"
            >
              <rect width="400" height="260" fill="#4b525d" />
              <rect width="400" height="80" fill="#a9c4e2" />
              <path d="M0 160 L400 146" stroke="#ffffff" strokeWidth="5" strokeDasharray="20 14" />
              <ellipse cx="200" cy="205" rx="80" ry="24" fill="#3c424b" />
            </svg>
            <div
              className="compare-img__before"
              style={{ clipPath: `inset(0 ${100 - compare}% 0 0)` }}
            >
              <svg
                width="100%"
                height="100%"
                viewBox="0 0 400 260"
                preserveAspectRatio="xMidYMid slice"
              >
                <rect width="400" height="260" fill="#5b6472" />
                <rect width="400" height="80" fill="#a9c4e2" />
                <path
                  d="M0 160 L400 146"
                  stroke="#e8e8e8"
                  strokeWidth="5"
                  strokeDasharray="20 14"
                />
                <ellipse cx="200" cy="205" rx="74" ry="22" fill="#2f343c" />
                <ellipse cx="194" cy="199" rx="48" ry="11" fill="#6f8399" />
              </svg>
            </div>
            <div className="compare-img__divider" style={{ left: `${compare}%` }} />
            <span className="tag tag--before">{t('proof.before')}</span>
            <span className="tag tag--after">{t('proof.after')}</span>
          </div>
          <label htmlFor="compara" className="sr-only">
            {t('proof.slider')}
          </label>
          <input
            id="compara"
            className="range"
            type="range"
            min={0}
            max={100}
            value={compare}
            onChange={(e) => setCompare(Number(e.target.value))}
          />
        </div>
        <div className="card card--flat">
          <h2>{t('reports.title')}</h2>
          <p>{t('reports.text')}</p>
          <div role="group" aria-label={t('reports.periodLabel')} className="periods">
            {periods.map((label, i) => (
              <button
                key={label}
                type="button"
                className="pill"
                aria-pressed={period === i}
                onClick={() => setPeriod(i)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="chart" aria-hidden="true">
            <div className="chart__bars">
              {PERIOD_BARS[period]!.map((v, i) => (
                <span key={i} style={{ height: `${v}%` }} />
              ))}
            </div>
            <small>{t('reports.note')}</small>
          </div>
        </div>
      </div>
    </section>
  );
}

const CHAIN = [
  ['09:12', '7f3a', '0000'],
  ['09:30', 'c19e', '7f3a'],
  ['10:05', '4b72', 'c19e'],
  ['14:48', 'e80d', '4b72'],
  ['15:02', '92af', 'e80d'],
] as const;

/** „Încercați să falsificați jurnalul”: o modificare pe ascuns rupe lanțul de acolo în jos. */
export function ChainDemo() {
  const t = useTranslations('security.chain');
  const [tampered, setTampered] = useState(-1);
  const rows = t.raw('rows') as string[];
  const ok = tampered < 0;
  return (
    <div className="chain">
      <div className="chain__head">
        <div style={{ flex: '1 1 360px', minWidth: 0 }}>
          <h3>{t('title')}</h3>
          <p>{t('text')}</p>
        </div>
        <button type="button" className="btn btn--ghost" onClick={() => setTampered(-1)}>
          {t('reset')}
        </button>
      </div>
      <div
        role="status"
        aria-live="polite"
        className={`chain__banner ${ok ? '' : 'chain__banner--bad'}`}
      >
        {ok ? t('ok') : t('broken', { row: tampered + 1 })}
      </div>
      <ol className="chain__list">
        {CHAIN.map(([time, hash, prev], i) => {
          const broken = !ok && i >= tampered;
          const isT = i === tampered;
          return (
            <li key={time}>
              <div className={`chain__row ${broken ? 'chain__row--bad' : ''}`}>
                <span className="chain__time">{time}</span>
                <div className="chain__main">
                  <div className={`chain__text ${isT ? 'chain__text--bad' : ''}`}>
                    {isT ? t('tamperedText') : rows[i]}
                  </div>
                  <div className="chain__hash">
                    {isT
                      ? t('hashBad', { hash, other: hash.split('').reverse().join('') })
                      : broken
                        ? t('linkBad', { prev })
                        : t('hash', { hash, prev })}
                  </div>
                </div>
                <span className={`chain__state ${broken ? 'chain__state--bad' : ''}`}>
                  {broken ? t('brokenLabel') : t('intact')}
                </span>
                <button type="button" className="chain__tamper" onClick={() => setTampered(i)}>
                  {t('tamper')}
                  <span className="sr-only"> – {rows[i]}</span>
                </button>
              </div>
              {i < CHAIN.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`chain__link ${!ok && i + 1 >= tampered ? 'chain__link--bad' : ''}`}
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
