'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';

const PHONE = /^\+?[0-9][0-9 ()./-]{5,22}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_ERRORS = ['wrong_password', 'email_same', 'email_taken'];

type Message = { tone: 'info' | 'error'; text: string } | null;

async function send(path: string, method: 'PATCH' | 'POST', body?: unknown) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as { code?: string };
  return { ok: res.ok, code: payload.code };
}

/** „Datele mele”: numele, emailul, telefonul, rolul, organizația; numele și telefonul se editează. */
export function ProfileCard({
  name,
  email,
  phone,
  role,
  institution,
  editable,
}: {
  name: string;
  email: string;
  phone: string | null;
  role: string;
  institution: string;
  /** Contul de suport (modul suport) nu se modifică. */
  editable: boolean;
}) {
  const t = useTranslations('account');
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  const show = (m: Message) => {
    setMessage(m);
    requestAnimationFrame(() => messageRef.current?.focus());
  };

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const newName = String(f.get('name') ?? '').trim();
    const newPhone = String(f.get('phone') ?? '').trim();
    if (newName.length < 2) return show({ tone: 'error', text: t('errors.name') });
    if (newPhone && !PHONE.test(newPhone)) return show({ tone: 'error', text: t('errors.phone') });
    setBusy(true);
    const r = await send('/auth/account', 'PATCH', { name: newName, phone: newPhone });
    setBusy(false);
    if (r.ok) {
      setEditing(false);
      show({ tone: 'info', text: t('profileSaved') });
      router.refresh();
    } else {
      show({ tone: 'error', text: t('errors.saveFailed') });
    }
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('profileTitle')}</h2>
      <div ref={messageRef} tabIndex={-1}>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </div>
      {editing ? (
        <form method="post" className="admin-form" onSubmit={save} noValidate>
          <TextField
            label={t('name')}
            name="name"
            defaultValue={name}
            required
            minLength={2}
            maxLength={120}
            autoComplete="name"
          />
          <TextField
            label={t('phone')}
            hint={t('phoneHint')}
            name="phone"
            type="tel"
            defaultValue={phone ?? ''}
            maxLength={24}
            autoComplete="tel"
          />
          <div className="admin-form__actions">
            <Button type="submit" disabled={busy}>
              {busy ? t('saving') : t('saveProfile')}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="detail__facts">
            <dt>{t('name')}</dt>
            <dd>{name}</dd>
            <dt>{t('email')}</dt>
            <dd>{email}</dd>
            <dt>{t('phone')}</dt>
            <dd>{phone ?? t('phoneNone')}</dd>
            <dt>{t('role')}</dt>
            <dd>{role}</dd>
            <dt>{t('institution')}</dt>
            <dd>{institution}</dd>
          </dl>
          {editable && (
            <div className="admin-form__actions">
              <Button
                variant="secondary"
                onClick={() => {
                  setMessage(null);
                  setEditing(true);
                }}
              >
                {t('editProfile')}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** „Schimbă emailul”: adresa nouă + parola actuală; linkul de confirmare pleacă pe adresa nouă. */
export function ChangeEmailCard({ pendingEmail }: { pendingEmail: string | null }) {
  const t = useTranslations('account');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  const show = (m: Message) => {
    setMessage(m);
    requestAnimationFrame(() => messageRef.current?.focus());
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const newEmail = String(f.get('newEmail') ?? '').trim();
    if (!EMAIL.test(newEmail)) return show({ tone: 'error', text: t('errors.email') });
    setBusy(true);
    const r = await send('/auth/account/email', 'POST', {
      newEmail,
      password: f.get('password'),
    });
    setBusy(false);
    if (r.ok) {
      form.reset();
      show({ tone: 'info', text: t('emailSent', { email: newEmail.toLowerCase() }) });
      router.refresh();
    } else {
      show({
        tone: 'error',
        text:
          r.code && EMAIL_ERRORS.includes(r.code) ? t(`errors.${r.code}`) : t('errors.saveFailed'),
      });
    }
  }

  async function cancel() {
    setBusy(true);
    const r = await send('/auth/account/email/cancel', 'POST');
    setBusy(false);
    show(
      r.ok
        ? { tone: 'info', text: t('pendingCancelled') }
        : { tone: 'error', text: t('errors.saveFailed') },
    );
    router.refresh();
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('emailTitle')}</h2>
      <p className="muted">{t('emailIntro')}</p>
      <div ref={messageRef} tabIndex={-1}>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </div>
      {pendingEmail && (
        <div className="admin-actions__buttons">
          <p>{t('pending', { email: pendingEmail })}</p>
          <Button variant="secondary" disabled={busy} onClick={() => void cancel()}>
            {t('cancelPending')}
          </Button>
        </div>
      )}
      <form method="post" className="admin-form" onSubmit={submit} noValidate>
        <TextField
          label={t('newEmail')}
          name="newEmail"
          type="email"
          required
          maxLength={254}
          autoComplete="email"
        />
        <TextField
          label={t('emailPassword')}
          name="password"
          type="password"
          required
          autoComplete="current-password"
        />
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? t('sending') : t('sendEmailLink')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
