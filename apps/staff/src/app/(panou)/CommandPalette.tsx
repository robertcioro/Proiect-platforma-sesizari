'use client';

import { Alert } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

interface Results {
  institutions: Array<{
    id: string;
    name: string;
    slug: string;
    state: 'active' | 'draft' | 'suspended';
  }>;
  people: Array<{
    id: string;
    institutionId: string;
    institution: string;
    name: string;
    email: string;
    role: 'admin' | 'operator' | 'field_worker' | 'super_admin';
    pending: boolean;
  }>;
  reports: Array<{
    institutionId: string;
    institution: string;
    code: string;
    status: string;
    category: string;
  }>;
}

const EMPTY: Results = { institutions: [], people: [], reports: [] };

/**
 * Căutarea rapidă a proprietarului platformei: Ctrl+K (Cmd+K pe Mac) sau butonul din meniu.
 * Instituții, oameni, sesizări (număr), fiecare cu acțiunile ei. Săgețile mută între acțiuni.
 */
export function CommandPalette() {
  const t = useTranslations('palette');
  const tr = useTranslations('roles');
  const ts = useTranslations('statuses');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Results>(EMPTY);
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [notice, setNotice] = useState<string | null>(null);

  const open = useCallback(() => {
    dialogRef.current?.showModal();
    requestAnimationFrame(() => inputRef.current?.select());
  }, []);
  const close = () => dialogRef.current?.close();

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults(EMPTY);
      setState('idle');
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState('loading');
      fetch(`/api/platform/search?q=${encodeURIComponent(q.trim())}`, {
        credentials: 'same-origin',
        signal: controller.signal,
      })
        .then((res) => (res.ok ? (res.json() as Promise<Results>) : Promise.reject()))
        .then((r) => {
          setResults(r);
          setState('done');
        })
        .catch(() => {
          if (!controller.signal.aborted) setState('error');
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q]);

  async function resend(p: Results['people'][number]) {
    const res = await fetch(
      `/api/platform/institutions/${p.institutionId}/users/${p.id}/resend-invitation`,
      { method: 'POST', credentials: 'same-origin' },
    ).catch(() => null);
    setNotice(res?.ok ? t('resent', { email: p.email }) : t('resendFailed'));
  }

  /** Săgețile mută focusul între acțiuni (linkuri și butoane din rezultate). */
  function onListKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>('a, button') ?? []);
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'ArrowDown'
        ? items[Math.min(items.length - 1, i + 1)]
        : i <= 0
          ? null
          : items[i - 1];
    if (next) next.focus();
    else inputRef.current?.focus();
  }

  const total = results.institutions.length + results.people.length + results.reports.length;
  const inst = (id: string, param = 'i') => `/platforma/institutii?${param}=${id}#inst-${id}`;

  return (
    <>
      <button type="button" className="sidebar__search" onClick={open}>
        <span>{t('open')}</span>
        <kbd>Ctrl K</kbd>
      </button>
      <dialog
        ref={dialogRef}
        className="palette"
        aria-labelledby="palette-title"
        onClose={() => setNotice(null)}
        onClick={(e) => {
          // Clic pe fundalul din jur: se închide.
          if (e.target === dialogRef.current) close();
        }}
      >
        <div className="palette__box" onKeyDown={onListKey}>
          <h2 id="palette-title" className="ui-visually-hidden">
            {t('title')}
          </h2>
          <label htmlFor="palette-q" className="ui-visually-hidden">
            {t('label')}
          </label>
          <input
            ref={inputRef}
            id="palette-q"
            type="search"
            className="palette__input"
            placeholder={t('placeholder')}
            autoComplete="off"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <p className="palette__status" role="status">
            {state === 'loading'
              ? t('searching')
              : state === 'error'
                ? t('error')
                : state === 'done'
                  ? t('found', { count: total })
                  : t('hint')}
          </p>
          {notice && <Alert>{notice}</Alert>}
          <div ref={listRef} className="palette__results">
            {results.institutions.length > 0 && (
              <section aria-labelledby="pal-inst">
                <h3 id="pal-inst" className="palette__group">
                  {t('institutions')}
                </h3>
                <ul>
                  {results.institutions.map((i) => (
                    <li key={i.id} className="palette__item">
                      <span className="palette__main">
                        <strong>{i.name}</strong>
                        <span className="muted small">
                          /{i.slug} · {t(`state.${i.state}`)}
                        </span>
                      </span>
                      <span className="palette__actions">
                        {i.state === 'draft' ? (
                          <Link href={`/platforma/implementare/${i.id}`} onClick={close}>
                            {t('continueImplementation')}
                          </Link>
                        ) : (
                          <>
                            <Link href={inst(i.id)} onClick={close}>
                              {t('show')}
                            </Link>
                            {i.state === 'active' && (
                              <Link href={inst(i.id, 'suport')} onClick={close}>
                                {t('support')}
                              </Link>
                            )}
                            <Link href={inst(i.id, 'functii')} onClick={close}>
                              {t('features')}
                            </Link>
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {results.people.length > 0 && (
              <section aria-labelledby="pal-people">
                <h3 id="pal-people" className="palette__group">
                  {t('people')}
                </h3>
                <ul>
                  {results.people.map((p) => (
                    <li key={p.id} className="palette__item">
                      <span className="palette__main">
                        <strong>{p.name}</strong>
                        <span className="muted small">
                          {p.email} · {tr(p.role)} · {p.institution}
                          {p.pending && <> · {t('pending')}</>}
                        </span>
                      </span>
                      <span className="palette__actions">
                        {p.pending && (
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => void resend(p)}
                          >
                            {t('resend')}
                          </button>
                        )}
                        <Link href={inst(p.institutionId)} onClick={close}>
                          {t('showInstitution')}
                        </Link>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {results.reports.length > 0 && (
              <section aria-labelledby="pal-reports">
                <h3 id="pal-reports" className="palette__group">
                  {t('reports')}
                </h3>
                <ul>
                  {results.reports.map((r) => (
                    <li key={`${r.institutionId}-${r.code}`} className="palette__item">
                      <span className="palette__main">
                        <strong className="mono">{r.code}</strong>
                        <span className="muted small">
                          {r.category} · {ts(r.status)} · {r.institution}
                        </span>
                      </span>
                      <span className="palette__actions">
                        <Link href={inst(r.institutionId, 'suport')} onClick={close}>
                          {t('support')}
                        </Link>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <div className="palette__foot">
            <span className="muted small">{t('keys')}</span>
            <button type="button" className="link-button" onClick={close}>
              {t('close')}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
