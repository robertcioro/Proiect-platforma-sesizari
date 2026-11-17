'use client';

import { Alert, Button, Card } from '@sesizo/ui';
import { preparePhoto } from '@sesizo/ui/photo';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';

/**
 * „Adaugă un detaliu”: autorul trimite un text și/sau o poză la sesizarea lui, cât e deschisă
 * (ex. „groapa s-a mărit”). Poza se micșorează în browser; serverul o verifică și îi șterge
 * datele din telefon (locație, model).
 */
export function AddDetail({ token }: { token: string }) {
  const t = useTranslations('detail');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  // Previzualizarea pozei se eliberează din memorie când se schimbă sau dispare.
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    const prepared = await preparePhoto(file);
    setPhoto({ blob: prepared.blob, url: URL.createObjectURL(prepared.blob) });
    setBusy(false);
  }

  function show(tone: 'info' | 'error', text: string) {
    setMessage({ tone, text });
    requestAnimationFrame(() => messageRef.current?.focus());
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const text = String(new FormData(form).get('text') ?? '').trim();
    if (!text && !photo) {
      show('error', t('empty'));
      return;
    }
    const body = new FormData();
    if (text) body.set('text', text);
    if (photo) body.set('photo', photo.blob, 'poza.jpg');
    setBusy(true);
    try {
      const res = await fetch(`/api/public/track/${token}/details`, { method: 'POST', body });
      if (res.status === 204) {
        form.reset();
        setPhoto(null);
        setOpen(false);
        show('info', t('sent'));
        router.refresh();
        return;
      }
      const code = await res
        .json()
        .then((b: { code?: string }) => b.code)
        .catch(() => undefined);
      show(
        'error',
        code === 'detail_limit'
          ? t('limit')
          : code === 'invalid_photo'
            ? t('invalidPhoto')
            : code === 'detail_not_possible'
              ? t('closed')
              : res.status === 429
                ? t('rateLimited')
                : t('error'),
      );
    } catch {
      show('error', t('error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stack add-detail" aria-labelledby="detaliu-titlu">
      {message && (
        <div ref={messageRef} tabIndex={-1}>
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}
      {!open ? (
        <Button
          variant="secondary"
          size="large"
          block
          onClick={() => {
            setOpen(true);
            setMessage(null);
            requestAnimationFrame(() => titleRef.current?.focus());
          }}
        >
          {t('open')}
        </Button>
      ) : (
        <Card>
          <form method="post" className="stack" onSubmit={(e) => void submit(e)}>
            <h2 id="detaliu-titlu" ref={titleRef} tabIndex={-1} className="tracking__heading">
              {t('title')}
            </h2>
            <p className="muted">{t('intro')}</p>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor="detaliu-text">
                {t('text')}
              </label>
              <textarea
                id="detaliu-text"
                name="text"
                className="ui-field__input"
                rows={3}
                maxLength={1000}
                aria-describedby="detaliu-text-hint"
              />
              <p id="detaliu-text-hint" className="ui-field__hint">
                {t('textHint')}
              </p>
            </div>
            {photo ? (
              <div className="add-detail__photo">
                <img src={photo.url} alt={t('photoPreview')} />
                <Button variant="secondary" onClick={() => setPhoto(null)}>
                  {t('removePhoto')}
                </Button>
              </div>
            ) : (
              <Button
                variant="secondary"
                onClick={() => fileInput.current?.click()}
                disabled={busy}
              >
                {t('addPhoto')}
              </Button>
            )}
            {/* Câmpul real de fișier e ascuns; se folosește prin butonul de mai sus. */}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="ui-visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              data-testid="detail-photo"
              onChange={(e) => void onPhoto(e.target.files?.[0])}
            />
            <div className="add-detail__actions">
              <Button type="submit" disabled={busy}>
                {busy ? t('sending') : t('submit')}
              </Button>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t('cancel')}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </section>
  );
}
