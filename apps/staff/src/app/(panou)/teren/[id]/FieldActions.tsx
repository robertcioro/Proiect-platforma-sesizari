'use client';

import type { ReportStatus } from '@sesizo/shared';
import { Alert, Button, TextField } from '@sesizo/ui';
import { preparePhoto } from '@sesizo/ui/photo';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';

interface Props {
  taskId: string;
  status: ReportStatus;
  isMine: boolean;
  canClaim: boolean;
  hasAfterPhoto: boolean;
}

type ErrorKey =
  | 'already_taken'
  | 'not_mine'
  | 'after_photo_required'
  | 'invalid_photo'
  | 'too_many_photos'
  | 'stale'
  | 'unknown';
const KNOWN: ErrorKey[] = [
  'already_taken',
  'not_mine',
  'after_photo_required',
  'invalid_photo',
  'too_many_photos',
  'stale',
];

/** Butoanele executantului, pe telefon: preiau, încep, poze, notiță, gata. */
export function FieldActions({ taskId, status, isMine, canClaim, hasAfterPhoto }: Props) {
  const t = useTranslations('field');
  const router = useRouter();
  const id = useId();
  const [busy, setBusy] = useState<null | 'action' | 'photo'>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const photoKind = useRef<'before' | 'after'>('before');
  const errorRef = useRef<HTMLDivElement>(null);

  async function call(path: string, init: RequestInit) {
    setError(null);
    try {
      const res = await fetch(`/api/field/tasks/${taskId}${path}`, {
        credentials: 'same-origin',
        ...init,
      });
      if (res.ok) {
        router.refresh();
        return true;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      const key = KNOWN.includes(body.code as ErrorKey) ? (body.code as ErrorKey) : 'unknown';
      setError(key);
      if (key === 'already_taken' || key === 'stale') router.refresh();
    } catch {
      setError('unknown');
    }
    requestAnimationFrame(() => errorRef.current?.focus());
    return false;
  }

  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  async function action(path: string, body: unknown = {}) {
    setBusy('action');
    const ok = await call(path, json(body));
    setBusy(null);
    return ok;
  }

  function takePhoto(kind: 'before' | 'after') {
    photoKind.current = kind;
    photoInput.current?.click();
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setBusy('photo');
    const prepared = await preparePhoto(file);
    const form = new FormData();
    form.set('kind', photoKind.current);
    form.set('photo', prepared.blob, 'poza.jpg');
    await call('/photos', { method: 'POST', body: form });
    if (photoInput.current) photoInput.current.value = '';
    setBusy(null);
  }

  async function onNote(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const text = String(new FormData(formEl).get('text') ?? '').trim();
    if (!text) return;
    if (await action('/notes', { text })) formEl.reset();
  }

  async function onDone(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const publicNote = String(new FormData(e.currentTarget).get('publicNote') ?? '').trim();
    if (await action('/done', { publicNote })) setDoneOpen(false);
  }

  const errorBox = error && (
    <div ref={errorRef} tabIndex={-1}>
      <Alert tone="error">{t(`errors.${error}`)}</Alert>
    </div>
  );

  if (status === 'resolved' || status === 'closed') {
    return <Alert>{t('resolvedInfo')}</Alert>;
  }

  if (!isMine) {
    return (
      <div className="stack">
        {errorBox}
        {canClaim && (
          <Button size="large" block disabled={busy !== null} onClick={() => action('/claim')}>
            {busy ? t('saving') : t('claim')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="stack field-actions">
      {errorBox}
      {status === 'assigned' && (
        <Button size="large" block disabled={busy !== null} onClick={() => action('/start')}>
          {busy === 'action' ? t('saving') : t('start')}
        </Button>
      )}

      <div className="field-photo-buttons">
        <Button
          variant="secondary"
          size="large"
          disabled={busy !== null}
          onClick={() => takePhoto('before')}
        >
          {t('addBefore')}
        </Button>
        <Button
          variant="secondary"
          size="large"
          disabled={busy !== null}
          onClick={() => takePhoto('after')}
        >
          {t('addAfter')}
        </Button>
      </div>
      {busy === 'photo' && <p role="status">{t('photoSaving')}</p>}
      <input
        ref={photoInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="ui-visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="field-photo"
        onChange={(e) => void onPhoto(e.target.files?.[0])}
      />

      <form method="post" className="stack" onSubmit={onNote}>
        <div className="ui-field">
          <label htmlFor={`${id}-note`} className="ui-field__label">
            {t('noteLabel')}
          </label>
          <span id={`${id}-note-hint`} className="ui-field__hint">
            {t('noteHint')}
          </span>
          <textarea
            id={`${id}-note`}
            name="text"
            rows={2}
            maxLength={2000}
            className="ui-field__input field-textarea"
            aria-describedby={`${id}-note-hint`}
          />
        </div>
        <Button type="submit" variant="secondary" disabled={busy !== null}>
          {t('addNote')}
        </Button>
      </form>

      {status === 'in_progress' &&
        (doneOpen ? (
          <form method="post" className="stack field-done" onSubmit={onDone}>
            <h2 className="field-done__title">{t('doneTitle')}</h2>
            <TextField
              label={t('doneMessage')}
              hint={t('doneMessageHint')}
              name="publicNote"
              maxLength={2000}
            />
            <Button type="submit" size="large" block disabled={busy !== null}>
              {busy === 'action' ? t('saving') : t('doneConfirm')}
            </Button>
            <Button variant="secondary" block onClick={() => setDoneOpen(false)}>
              {t('cancel')}
            </Button>
          </form>
        ) : (
          <>
            {!hasAfterPhoto && <p className="muted">{t('needAfter')}</p>}
            <Button
              size="large"
              block
              disabled={busy !== null || !hasAfterPhoto}
              onClick={() => setDoneOpen(true)}
            >
              {t('done')}
            </Button>
          </>
        ))}
    </div>
  );
}
