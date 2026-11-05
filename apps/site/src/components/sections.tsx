import { ProductLogo } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { ContactForm } from './ContactForm';
import { ChainDemo } from './interactive';

/* Secțiunile fixe ale paginii (fără interacțiune). Textele vin din messages/ro.json. */

interface Brand {
  name: string;
  hasLogo: boolean;
}

export async function Header({ brand }: { brand: Brand }) {
  const t = await getTranslations('nav');
  return (
    <header className="header">
      <div className="wrap header__in">
        <Link href="/" className="header__logo" aria-label={`${brand.name} – ${t('home')}`}>
          <ProductLogo name={brand.name} hasLogo={brand.hasLogo} />
        </Link>
        {/* În ordinea secțiunilor din pagină, de sus în jos. */}
        <nav aria-label={t('label')} className="nav">
          <a className="nav__link" href="/#ciclu">
            {t('how')}
          </a>
          {/* Configuratorul și panoul stau sub aceeași etichetă, „Încercați”. */}
          <a className="nav__link" href="/#incercati">
            {t('tryIt')}
          </a>
          <a className="nav__link" href="/#securitate">
            {t('security')}
          </a>
          <Link className="nav__link nav__login" href="/intra">
            {t('login')}
          </Link>
          <a className="nav__cta" href="/#contact">
            {t('demo')}
          </a>
        </nav>
      </div>
    </header>
  );
}

export async function Hero() {
  const t = await getTranslations('hero');
  const steps = t.raw('phone.steps') as string[];
  return (
    <section className="wrap hero" aria-labelledby="titlu">
      <div className="hero__text">
        <div className="hero__eyebrow rise">
          <span className="dot-ping" aria-hidden="true" />
          {t('eyebrow')}
        </div>
        <h1 id="titlu" className="rise d1">
          {t('titleStart')} <span className="accent">{t('titleAccent')}</span>
        </h1>
        <p className="hero__lead rise d2">{t('lead')}</p>
        <div className="hero__actions rise d3">
          <a className="btn btn--primary" href="#contact">
            {t('primary')}
          </a>
          <a className="btn btn--light" href="#configurator">
            {t('secondary')}
          </a>
        </div>
        <ul className="chips">
          {(t.raw('chips') as string[]).map((c) => (
            <li key={c} className="chip">
              {c}
            </li>
          ))}
        </ul>
      </div>
      <div className="scene" aria-hidden="true">
        <div className="scene__glow" />
        <div className="scene__map">
          <svg
            width="100%"
            height="100%"
            viewBox="0 0 500 520"
            preserveAspectRatio="xMidYMid slice"
          >
            <path d="M0 130 L500 80" stroke="#ffffff" strokeWidth="20" />
            <path d="M0 330 L500 380" stroke="#ffffff" strokeWidth="14" />
            <path d="M150 0 L200 520" stroke="#ffffff" strokeWidth="16" />
            <path d="M370 0 L330 520" stroke="#ffffff" strokeWidth="12" />
            <rect x="220" y="150" width="90" height="110" rx="12" fill="#d3ecd9" />
          </svg>
          <span className="pin pin--ping" style={{ left: '22%', top: '24%' }} />
          <span className="pin" style={{ left: '76%', top: '18%', background: 'var(--s-blue)' }} />
          <span className="pin" style={{ left: '66%', top: '74%', background: 'var(--s-blue)' }} />
          <span className="pin" style={{ left: '14%', top: '70%', background: 'var(--s-green)' }} />
        </div>
        <div className="phone">
          <div className="phone__screen">
            <div className="phone__meta">{t('phone.meta')}</div>
            <div className="phone__title">{t('phone.title')}</div>
            <div className="phone__photo" />
            <ol className="timeline">
              {steps.map((s, i) => (
                <li key={s} className={i === 2 ? 'tl-now' : i > 2 ? 'tl-later' : undefined}>
                  <span
                    className={`tl-dot ${i < 2 ? 'tl-dot--done' : i === 2 ? 'tl-dot--now' : ''}`}
                  />
                  {s}
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div className="deadline">
          <div className="deadline__label">{t('deadlineLabel')}</div>
          <div className="deadline__value">{t('deadlineValue')}</div>
          <div className="bar">
            <span style={{ width: '14%', background: 'var(--s-green)' }} />
          </div>
        </div>
      </div>
    </section>
  );
}

export async function Audience() {
  const t = await getTranslations('audience');
  return (
    <section className="wrap" aria-label={t('label')}>
      <div className="audience">
        <span className="audience__label">{t('label')}</span>
        {(t.raw('items') as string[]).map((a) => (
          <span key={a} className="chip">
            {a}
          </span>
        ))}
      </div>
    </section>
  );
}

export async function CitizenSearch({ portal }: { portal: string | null }) {
  const t = await getTranslations('citizen');
  return (
    <section className="wrap section" aria-labelledby="cauta-titlu">
      <div className="card card--flat search">
        <span className="search__icon" aria-hidden="true">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
            <circle cx="12" cy="9.5" r="2.5" />
          </svg>
        </span>
        <div className="search__text">
          <h2 id="cauta-titlu">{t('title')}</h2>
          <p>{portal ? t('text') : t('unavailable')}</p>
        </div>
        {portal && (
          // Căutarea nu conține date personale: se poate trimite în adresă (GET), spre portal.
          <form method="get" action={`${portal}/`} role="search">
            <label htmlFor="cauta" className="sr-only">
              {t('label')}
            </label>
            <input
              id="cauta"
              name="q"
              type="search"
              maxLength={80}
              placeholder={t('placeholder')}
              autoComplete="address-level2"
            />
            <button type="submit" className="btn btn--dark btn--small">
              {t('search')}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

export async function Bento() {
  const t = await getTranslations('bento');
  const emails = t.raw('notified.emails') as string[];
  const qr = [1, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 2, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1];
  return (
    <section className="wrap section" aria-labelledby="bento-titlu">
      <h2 id="bento-titlu" className="section-title" style={{ maxWidth: 760, marginBottom: 40 }}>
        {t('titleStart')} <span className="accent">{t('titleAccent')}</span>
      </h2>
      <div className="bento">
        <article className="bento__card bento__card--wide">
          <h3>{t('map.title')}</h3>
          <p>{t('map.text')}</p>
          <div className="bento__map" aria-hidden="true">
            <svg width="100%" height="100%" viewBox="0 0 420 200">
              <path d="M0 80 L420 46" stroke="#ffffff" strokeWidth="16" />
              <path d="M150 0 L190 200" stroke="#ffffff" strokeWidth="12" />
            </svg>
            <span className="pin pin--ping" style={{ left: '36%', top: '30%' }} />
            <span
              className="pin"
              style={{ left: '72%', top: '60%', background: 'var(--s-blue)' }}
            />
          </div>
        </article>
        <article className="bento__card">
          <h3>{t('registration.title')}</h3>
          <p>{t('registration.text')}</p>
          <div className="bento__big" aria-hidden="true">
            {t('registration.example')}
          </div>
        </article>
        <article className="bento__card">
          <h3>{t('deadlines.title')}</h3>
          <p>{t('deadlines.text')}</p>
          <div className="bars" aria-hidden="true">
            <div className="bar">
              <span style={{ width: '30%', background: 'var(--s-blue)' }} />
            </div>
            <div className="bar">
              <span style={{ width: '70%', background: 'var(--s-amber)' }} />
            </div>
            <div className="bar" style={{ background: '#fee2e2' }}>
              <span style={{ width: '100%', background: 'var(--s-red)' }} />
            </div>
          </div>
        </article>
        <article className="bento__card">
          <h3>{t('duplicates.title')}</h3>
          <p>{t('duplicates.text')}</p>
          <div className="bento__count" aria-hidden="true">
            {t('duplicates.count')}
          </div>
          <div className="bento__small" aria-hidden="true">
            {t('duplicates.countLabel')}
          </div>
        </article>
        <article className="bento__card bento__card--wide bento__card--dark">
          <h3>{t('notified.title')}</h3>
          <p>{t('notified.text')}</p>
          <div className="emails" aria-hidden="true">
            {emails.map((e, i) => (
              <div key={e}>
                <span
                  className="tl-dot"
                  style={{
                    width: 10,
                    height: 10,
                    background: i === 1 ? 'var(--s-blue)' : 'var(--s-green)',
                  }}
                />
                {e}
              </div>
            ))}
          </div>
        </article>
        <article className="bento__card">
          <h3>{t('noApp.title')}</h3>
          <p>{t('noApp.text')}</p>
          <div className="qr" aria-hidden="true">
            {qr.map((v, i) => (
              <span
                key={i}
                style={{
                  background: v === 2 ? 'var(--s-blue)' : v ? 'var(--s-ink)' : 'transparent',
                }}
              />
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}

export async function Start() {
  const t = await getTranslations('start');
  const items = t.raw('items') as Array<{ title: string; text: string }>;
  return (
    <section id="start" className="wrap section" aria-labelledby="start-titlu">
      <h2 id="start-titlu" className="section-title">
        {t('title')}
      </h2>
      <p className="section-lead">{t('lead')}</p>
      <ol className="start">
        {items.map((it, i) => (
          <li key={it.title} className="card card--flat">
            <div className="start__n" aria-hidden="true">
              {String(i + 1).padStart(2, '0')}
            </div>
            <h3>{it.title}</h3>
            <p>{it.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export async function Faq() {
  const t = await getTranslations('faq');
  const items = t.raw('items') as Array<{ q: string; a: string }>;
  return (
    <section className="wrap section faq" aria-labelledby="faq-titlu">
      <h2 id="faq-titlu" className="section-title center" style={{ marginBottom: 24 }}>
        {t('title')}
      </h2>
      {items.map((it, i) => (
        <details key={it.q} open={i === 0}>
          <summary>{it.q}</summary>
          <p>{it.a}</p>
        </details>
      ))}
    </section>
  );
}

export async function Contact({ email, form }: { email: string | null; form: boolean }) {
  const t = await getTranslations('contact');
  return (
    <section id="contact" className="wrap section" aria-labelledby="contact-titlu">
      <div className={form ? 'contact contact--form' : 'contact'}>
        <div>
          <h2 id="contact-titlu">{t('title')}</h2>
          <p>{t('text')}</p>
          {form && <p>{t('formIntro')}</p>}
          {email ? (
            <p>
              {t(form ? 'writeAlso' : 'write')} <a href={`mailto:${email}`}>{email}</a>
            </p>
          ) : (
            !form && <p>{t('noEmail')}</p>
          )}
          {!form && <p>{t('soon')}</p>}
        </div>
        {/* Formularul se pornește din configurare (SITE_CONTACT_FORM), după textele legale. */}
        {form && <ContactForm />}
      </div>
    </section>
  );
}

export async function Footer({ brand }: { brand: Brand }) {
  const t = await getTranslations('footer');
  return (
    <footer className="wrap footer">
      <ProductLogo name={brand.name} hasLogo={brand.hasLogo} />
      <nav aria-label={t('legal')}>
        <Link href="/confidentialitate">{t('privacy')}</Link>
        <Link href="/termeni">{t('terms')}</Link>
        <Link href="/informatii-legale">{t('legalInfo')}</Link>
        <a href="https://anpc.ro" rel="noopener noreferrer">
          {t('anpc')}
        </a>
      </nav>
    </footer>
  );
}

export async function Security() {
  const t = await getTranslations('security');
  const items = t.raw('items') as Array<{ title: string; text: string }>;
  return (
    <section id="securitate" className="wrap section" aria-labelledby="securitate-titlu">
      <div className="security">
        <div className="security__top">
          <div className="security__intro">
            <div className="security__badge">{t('badge')}</div>
            <h2 id="securitate-titlu">{t('title')}</h2>
            <p>{t('text')}</p>
          </div>
          <ul className="security__grid">
            {items.map((it) => (
              <li key={it.title}>
                <strong>{it.title}</strong>
                <span>{it.text}</span>
              </li>
            ))}
          </ul>
        </div>
        <ChainDemo />
      </div>
    </section>
  );
}

export async function TryItLabel() {
  const t = await getTranslations('tryIt');
  return (
    <div id="incercati" className="wrap try-anchor">
      <div className="try-label">{t('label')}</div>
    </div>
  );
}
