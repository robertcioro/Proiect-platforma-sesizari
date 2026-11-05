'use client';

import { Alert, Button, TextField } from '@sesizo/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { citizenPost, usePasswordError } from '../AccountForms';

type Message = { tone: 'info' | 'error'; text: string } | null;

function useMessage() {
  const ref = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState<Message>(null);
  const show = (tone: 'info' | 'error', text: string) => {
    setMessage({ tone, text });
    requestAnimationFrame(() => ref.current?.focus());
  };
  const box = (
    <div ref={ref} tabIndex={-1}>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
    </div>
  );
  return { show, box };
}

export function LogoutButton({ label }: { label: string }) {
  const router = useRouter();
  return (
    <Button
      variant="secondary"
      onClick={async () => {
        await citizenPost('/logout');
        router.push('/');
        router.refresh();
      }}
    >
      {label}
    </Button>
  );
}

export function NameForm({ name }: { name: string }) {
  const t = useTranslations('account');
  const router = useRouter();
  const { show, box } = useMessage();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    if (value.length < 2) return show('error', t('errors.name'));
    setBusy(true);
    const r = await citizenPost('/me', { name: value }, 'PATCH');
    setBusy(false);
    if (r.ok) {
      show('info', t('settings.saved'));
      router.refresh();
    } else show('error', t('errors.unknown'));
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {box}
      <TextField
        label={t('settings.name')}
        hint={t('register.nameHint')}
        name="name"
        defaultValue={name}
        minLength={2}
        maxLength={60}
        autoComplete="nickname"
        required
      />
      <Button type="submit" disabled={busy}>
        {busy ? t('settings.saving') : t('settings.save')}
      </Button>
    </form>
  );
}

export function PasswordForm() {
  const t = useTranslations('account');
  const passwordError = usePasswordError();
  const { show, box } = useMessage();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const currentPassword = String(f.get('currentPassword') ?? '');
    const newPassword = String(f.get('newPassword') ?? '');
    if (!currentPassword) return show('error', t('errors.password'));
    if (newPassword.length < 10) return show('error', t('passwordProblems.too_short'));
    setBusy(true);
    const r = await citizenPost('/password', { currentPassword, newPassword });
    setBusy(false);
    if (r.ok) {
      form.reset();
      show('info', t('settings.changed'));
    } else {
      show('error', r.code === 'wrong_password' ? t('settings.wrong') : passwordError(r));
    }
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {box}
      <TextField
        label={t('settings.current')}
        name="currentPassword"
        type="password"
        autoComplete="current-password"
        required
      />
      <TextField
        label={t('settings.new')}
        hint={t('register.passwordHint')}
        name="newPassword"
        type="password"
        autoComplete="new-password"
        minLength={10}
        required
      />
      <Button type="submit" disabled={busy}>
        {busy ? t('settings.saving') : t('settings.changePassword')}
      </Button>
    </form>
  );
}

export function DeleteForm() {
  const t = useTranslations('account');
  const { show, box } = useMessage();
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const doneRef = useRef<HTMLHeadingElement>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get('password') ?? '');
    if (!password) return show('error', t('errors.password'));
    setBusy(true);
    const r = await citizenPost('/delete', { password });
    setBusy(false);
    if (r.ok) {
      // Fără reîncărcarea paginii: pagina setărilor ar trimite la „Intră în cont” (contul nu mai
      // există), iar omul n-ar mai vedea confirmarea.
      setDeleted(true);
      requestAnimationFrame(() => doneRef.current?.focus());
    } else {
      show('error', r.code === 'wrong_password' ? t('settings.wrong') : t('errors.unknown'));
    }
  }

  if (deleted) {
    return (
      <div className="stack">
        <h3 ref={doneRef} tabIndex={-1}>
          {t('settings.deletedTitle')}
        </h3>
        <p>{t('settings.deletedText')}</p>
        <Link href="/" className="ui-button ui-button--primary">
          {t('settings.toHome')}
        </Link>
      </div>
    );
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {box}
      <TextField
        label={t('settings.deletePassword')}
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <Button type="submit" variant="danger" disabled={busy}>
        {busy ? t('settings.deleting') : t('settings.deleteButton')}
      </Button>
    </form>
  );
}
