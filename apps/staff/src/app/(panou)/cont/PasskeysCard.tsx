'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';
import type { Passkey } from '../../../lib/api.server';
import { addPasskey, PasskeyError, passkeysSupported } from '../../../lib/passkey';
import { apiFetch } from '../../../lib/reauth';

const DATE = { day: 'numeric', month: 'long', year: 'numeric' } as const;

/**
 * „Chei de securitate”: intrarea cu amprenta, Face ID, Windows Hello sau o cheie fizică, în locul
 * codului de 6 cifre. Nu pot fi folosite pe un site fals, deci protejează și de „pescuit”.
 */
export function PasskeysCard({ keys, required }: { keys: Passkey[]; required: boolean }) {
  const t = useTranslations('passkeys');
  const format = useFormatter();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  // Se află doar în browser (pe server nu există chei), deci după prima afișare.
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => setSupported(passkeysSupported()), []);

  function fail(e: unknown) {
    const key = e instanceof PasskeyError ? e.key : 'failed';
    setMessage({ tone: 'error', text: t(`errors.${key}`) });
  }

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').trim();
    if (!name) {
      setMessage({ tone: 'error', text: t('errors.name') });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await addPasskey(name, apiFetch);
      if (!res.ok) throw new PasskeyError('failed');
      form.reset();
      setMessage({ tone: 'info', text: t('added') });
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove(key: Passkey) {
    if (!window.confirm(t('removeConfirm', { name: key.name }))) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/auth/passkeys/${key.id}`, { method: 'DELETE' });
      if (res.status === 409) {
        setMessage({ tone: 'error', text: t('errors.last_passkey') });
      } else if (!res.ok) {
        throw new PasskeyError('failed');
      } else {
        setMessage({ tone: 'info', text: t('removed') });
        router.refresh();
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="stack">
      <h2>{t('title')}</h2>
      <p className="muted">{t('intro')}</p>
      {required && <Alert tone="error">{t('required')}</Alert>}
      {message && (
        <div role={message.tone === 'error' ? 'alert' : 'status'}>
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}
      {keys.length > 0 ? (
        <ul className="passkeys">
          {keys.map((k) => (
            <li key={k.id} className="passkeys__item">
              <div>
                <p className="passkeys__name">{k.name}</p>
                <p className="muted">
                  {t('createdAt', { date: format.dateTime(new Date(k.createdAt), DATE) })}
                  {' · '}
                  {k.lastUsedAt
                    ? t('lastUsed', { date: format.dateTime(new Date(k.lastUsedAt), DATE) })
                    : t('neverUsed')}
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={() => void remove(k)}
                disabled={busy}
                aria-label={t('removeLabel', { name: k.name })}
              >
                {t('remove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('none')}</p>
      )}
      {supported === false ? (
        <Alert>{t('errors.unsupported')}</Alert>
      ) : (
        <form method="post" className="stack" onSubmit={add} noValidate>
          <TextField label={t('name')} hint={t('nameHint')} name="name" maxLength={60} required />
          <Button type="submit" disabled={busy || !supported}>
            {busy ? t('adding') : t('add')}
          </Button>
        </form>
      )}
    </Card>
  );
}
