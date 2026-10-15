'use client';

import { Alert, Button } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';

/** „Ești mulțumit de rezolvare?” – o singură dată, după ce sesizarea a fost rezolvată. */
export function FeedbackBox({ token }: { token: string }) {
  const t = useTranslations('feedback');
  const router = useRouter();
  const id = useId();
  const [mode, setMode] = useState<'ask' | 'comment'>('ask');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'satisfied' | 'unsatisfied' | 'error' | null>(null);
  const comment = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  async function send(satisfied: boolean) {
    setBusy(true);
    try {
      const res = await fetch(`/api/public/track/${token}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ satisfied, comment: comment.current?.value ?? '' }),
      });
      setResult(res.status === 204 ? (satisfied ? 'satisfied' : 'unsatisfied') : 'error');
      if (res.status === 204) router.refresh();
    } catch {
      setResult('error');
    }
    setBusy(false);
    requestAnimationFrame(() => resultRef.current?.focus());
  }

  if (result === 'satisfied' || result === 'unsatisfied') {
    return (
      <div ref={resultRef} tabIndex={-1}>
        <Alert>{result === 'satisfied' ? t('thanksSatisfied') : t('thanksUnsatisfied')}</Alert>
      </div>
    );
  }

  return (
    <section className="feedback-box stack" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="tracking__heading">
        {t('heading')}
      </h2>
      <p className="muted">{t('intro')}</p>
      <div ref={resultRef} tabIndex={-1}>
        {result === 'error' && <Alert tone="error">{t('error')}</Alert>}
      </div>
      {mode === 'ask' ? (
        <div className="feedback-box__buttons">
          <Button size="large" block disabled={busy} onClick={() => send(true)}>
            {busy ? t('sending') : t('yes')}
          </Button>
          <Button
            variant="secondary"
            size="large"
            block
            disabled={busy}
            onClick={() => setMode('comment')}
          >
            {t('no')}
          </Button>
        </div>
      ) : (
        <div className="stack">
          <div className="ui-field">
            <label htmlFor={`${id}-comment`} className="ui-field__label">
              {t('commentLabel')}
            </label>
            <span id={`${id}-hint`} className="ui-field__hint">
              {t('commentHint')}
            </span>
            <textarea
              ref={comment}
              id={`${id}-comment`}
              rows={3}
              maxLength={1000}
              className="ui-field__input form-textarea"
              aria-describedby={`${id}-hint`}
            />
          </div>
          <Button size="large" block disabled={busy} onClick={() => send(false)}>
            {busy ? t('sending') : t('sendNo')}
          </Button>
          <Button variant="secondary" block disabled={busy} onClick={() => setMode('ask')}>
            {t('cancel')}
          </Button>
        </div>
      )}
    </section>
  );
}
