'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { ReportStatus } from '@sesizo/shared';
import { COLUMNS, type ColumnKey } from './columns';

export interface BoardCard {
  id: string;
  code: string;
  title: string;
  where: string;
  status: ReportStatus;
  dueLabel: string;
  overdue: boolean;
}

/**
 * Ce acțiune înseamnă mutarea unui card într-o coloană. Doar pașii care nu cer alte date;
 * restul (ex. alocarea la un departament) se fac din detaliul sesizării.
 */
function actionFor(from: ReportStatus, to: ColumnKey): 'validate' | 'start' | 'resolve' | null {
  if (to === 'validated' && from === 'new') return 'validate';
  if (to === 'in_progress' && from === 'assigned') return 'start';
  if (to === 'resolved' && (from === 'assigned' || from === 'in_progress')) return 'resolve';
  return null;
}
const AFTER: Record<'validate' | 'start' | 'resolve', ReportStatus> = {
  validate: 'validated',
  start: 'in_progress',
  resolve: 'resolved',
};

// Cât timp se poate apăsa „Anulează” până pleacă mutarea la server.
const UNDO_MS = 5000;

interface Pending {
  id: string;
  code: string;
  action: 'validate' | 'start' | 'resolve';
  from: ReportStatus;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Vederea pe coloane: Noi → Validate → În lucru → Rezolvate. Un card se mută trăgându-l sau cu
 * butonul de pe el (merge și de la tastatură). Mutarea pleacă la server după 5 secunde: până
 * atunci se poate anula.
 */
export function Board({ cards: initial }: { cards: BoardCard[] }) {
  const t = useTranslations('board');
  const ts = useTranslations('statuses');
  const router = useRouter();
  const [cards, setCards] = useState(initial);
  const [over, setOver] = useState<ColumnKey | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<{ text: string; id?: string } | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;

  useEffect(() => setCards(initial), [initial]);

  async function commit(p: Pending, keepalive = false) {
    const res = await fetch(`/api/reports/${p.id}/actions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      keepalive,
      body: JSON.stringify({ type: p.action, expectedStatus: p.from }),
    }).catch(() => null);
    if (keepalive) return;
    if (!res?.ok) {
      // N-a mers (ex. altcineva a schimbat-o între timp): cardul revine, iar lista se reîncarcă.
      setCards((cs) => cs.map((c) => (c.id === p.id ? { ...c, status: p.from } : c)));
      setMessage({ text: t('failed', { code: p.code }) });
    }
    router.refresh();
  }

  // Dacă omul pleacă de pe pagină înainte de 5 secunde, mutarea pleacă imediat.
  useEffect(() => {
    const flush = () => {
      const p = pendingRef.current;
      if (p) {
        clearTimeout(p.timer);
        void commit(p, true);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
    // commit folosește doar valori stabile (router, t).
  }, []);

  function move(card: BoardCard, to: ColumnKey) {
    if (COLUMNS.find((c) => c.key === to)!.statuses.some((s) => s === card.status)) return;
    const action = actionFor(card.status, to);
    if (!action) {
      setMessage({ text: t('openToMove', { code: card.code }), id: card.id });
      return;
    }
    // O mutare anterioară încă în așteptare pleacă acum.
    if (pending) {
      clearTimeout(pending.timer);
      void commit(pending);
    }
    setCards((cs) => cs.map((c) => (c.id === card.id ? { ...c, status: AFTER[action] } : c)));
    setMessage(null);
    const p: Pending = {
      id: card.id,
      code: card.code,
      action,
      from: card.status,
      timer: setTimeout(() => {
        setPending(null);
        void commit(p);
      }, UNDO_MS),
    };
    setPending(p);
  }

  function undo() {
    if (!pending) return;
    clearTimeout(pending.timer);
    setCards((cs) => cs.map((c) => (c.id === pending.id ? { ...c, status: pending.from } : c)));
    setPending(null);
  }

  const columnOf = (s: ReportStatus) => COLUMNS.find((c) => c.statuses.some((x) => x === s));

  return (
    <>
      <div className="board">
        {COLUMNS.map((col, ci) => {
          const items = cards.filter((c) => columnOf(c.status)?.key === col.key);
          const next = COLUMNS[ci + 1];
          return (
            <section
              key={col.key}
              className={over === col.key ? 'board__col board__col--over' : 'board__col'}
              aria-labelledby={`col-${col.key}`}
              onDragOver={(e: DragEvent) => {
                e.preventDefault();
                if (over !== col.key) setOver(col.key);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                setOver(null);
                const card = cards.find((c) => c.id === e.dataTransfer.getData('text/plain'));
                if (card) move(card, col.key);
              }}
            >
              <h2 id={`col-${col.key}`} className="board__title">
                <span className={`board__dot board__dot--${col.key}`} aria-hidden="true" />
                {t(`col_${col.key}`)}
                <span className="board__count">{items.length}</span>
              </h2>
              <ul className="board__list">
                {items.map((c) => (
                  <li
                    key={c.id}
                    className="board__card"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/plain', c.id)}
                  >
                    <Link href={`/?id=${c.id}`} className="board__card-title">
                      {c.title}
                    </Link>
                    <span className="board__meta">
                      {c.code} · {c.where}
                    </span>
                    <span className="board__foot">
                      <span className={c.overdue ? 'board__due board__due--over' : 'board__due'}>
                        {c.dueLabel}
                      </span>
                      {next && (
                        <button
                          type="button"
                          className="board__move"
                          onClick={() => move(c, next.key)}
                          aria-label={t('moveTo', { title: c.title, column: t(`col_${next.key}`) })}
                        >
                          {t(`col_${next.key}`)} →
                        </button>
                      )}
                    </span>
                    {col.key === 'validated' && (
                      <span className="ui-visually-hidden">{ts(c.status)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="board-toast-area" aria-live="polite">
        {pending && (
          <div className="board-toast" role="status">
            <span>{t(`moved_${pending.action}`, { code: pending.code })}</span>
            <button type="button" className="board-toast__undo" onClick={undo}>
              {t('undo')}
            </button>
            <span className="board-toast__timer" aria-hidden="true" key={pending.id} />
          </div>
        )}
        {!pending && message && (
          <div className="board-toast" role="status">
            <span>{message.text}</span>
            {message.id && (
              <Link href={`/?id=${message.id}`} className="board-toast__undo">
                {t('open')}
              </Link>
            )}
            <button type="button" className="board-toast__close" onClick={() => setMessage(null)}>
              {t('close')}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
