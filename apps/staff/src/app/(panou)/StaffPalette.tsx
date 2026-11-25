'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

interface Found {
  id: string;
  code: string;
  title: string | null;
  description: string | null;
  status: string;
  category: { name: string };
  address: string | null;
}

/**
 * Căutarea rapidă a personalului (operator, admin): Ctrl+K (Cmd+K pe Mac) sau butonul din meniu.
 * Sesizările primăriei după număr, adresă sau text, plus scurtături spre paginile folosite des.
 * Doar sesizările instituției proprii (aceeași listă ca în panou). Săgețile mută între rezultate.
 */
export function StaffPalette({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations('staffPalette');
  const ts = useTranslations('statuses');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');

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
      setFound([]);
      setState('idle');
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState('loading');
      const params = new URLSearchParams({ filter: 'all', q: q.trim(), limit: '8' });
      fetch(`/api/reports?${params}`, { credentials: 'same-origin', signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<Found[]>) : Promise.reject()))
        .then((r) => {
          setFound(r);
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

  /** Săgețile mută focusul între rezultate și scurtături. */
  function onListKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>('a') ?? []);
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

  const shortcuts = [
    { href: '/sesizare-noua', label: t('newReport') },
    { href: '/?filtru=nou', label: t('toValidate') },
    { href: '/?filtru=depasit', label: t('overdue') },
    { href: '/?filtru=mie', label: t('mine') },
    { href: '/coloane', label: t('columns') },
    ...(isAdmin
      ? [
          { href: '/rapoarte', label: t('reports') },
          { href: '/setari', label: t('settings') },
        ]
      : []),
  ];

  return (
    <>
      <button type="button" className="sidebar__search" onClick={open}>
        <span>{t('open')}</span>
        <kbd>Ctrl K</kbd>
      </button>
      <dialog
        ref={dialogRef}
        className="palette"
        aria-labelledby="staff-palette-title"
        onClick={(e) => {
          // Clic pe fundalul din jur: se închide.
          if (e.target === dialogRef.current) close();
        }}
      >
        <div className="palette__box" onKeyDown={onListKey}>
          <h2 id="staff-palette-title" className="ui-visually-hidden">
            {t('title')}
          </h2>
          <label htmlFor="staff-palette-q" className="ui-visually-hidden">
            {t('label')}
          </label>
          <input
            ref={inputRef}
            id="staff-palette-q"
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
                  ? t('found', { count: found.length })
                  : t('hint')}
          </p>
          <div ref={listRef} className="palette__results">
            {found.length > 0 && (
              <section aria-labelledby="staff-pal-reports">
                <h3 id="staff-pal-reports" className="palette__group">
                  {t('reportsGroup')}
                </h3>
                <ul>
                  {found.map((r) => (
                    <li key={r.id} className="palette__item">
                      <Link href={`/?id=${r.id}`} onClick={close} className="palette__link">
                        <strong className="mono">{r.code}</strong>{' '}
                        {r.title ?? r.description?.slice(0, 60) ?? r.category.name}
                        <span className="muted small">
                          {' '}
                          · {ts(r.status)}
                          {r.address && <> · {r.address}</>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-labelledby="staff-pal-go">
              <h3 id="staff-pal-go" className="palette__group">
                {t('goTo')}
              </h3>
              <ul>
                {shortcuts.map((s) => (
                  <li key={s.href} className="palette__item">
                    <Link href={s.href} onClick={close} className="palette__link">
                      {s.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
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
