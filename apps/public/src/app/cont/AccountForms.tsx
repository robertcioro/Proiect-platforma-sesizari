'use client';

import { Alert, Button, TextField } from '@sesizo/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../../lib/antispam';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROBLEMS = ['too_short', 'too_long', 'common', 'contains_personal', 'too_simple'];

type Result = { ok: boolean; status: number; code?: string; problem?: string };

/** Cerere către API-ul contului (același domeniu, cu cookie-ul contului). */
export async function citizenPost(path: string, body?: unknown, method = 'POST'): Promise<Result> {
  try {
    const res = await fetch(`/api/citizen${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await res.json().catch(() => ({}))) as { code?: string; problem?: string };
    return { ok: res.ok, status: res.status, code: payload.code, problem: payload.problem };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Mesajul de sus al formularului: primește focus, ca cititoarele de ecran să-l anunțe. */
function useMessage() {
  const ref = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const show = (tone: 'info' | 'error', text: string) => {
    setMessage({ tone, text });
    requestAnimationFrame(() => ref.current?.focus());
  };
  const box = (
    <div ref={ref} tabIndex={-1}>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
    </div>
  );
  return { show, clear: () => setMessage(null), box };
}

/** Textul pentru o parolă refuzată (regulile de parolă), sau eroarea generală. */
export function usePasswordError() {
  const t = useTranslations('account');
  return (r: Result) =>
    r.code === 'weak_password' && r.problem && PROBLEMS.includes(r.problem)
      ? t(`passwordProblems.${r.problem}` as 'passwordProblems.too_short')
      : t('errors.unknown');
}

export function LoginForm() {
  const t = useTranslations('account');
  const router = useRouter();
  const { show, box } = useMessage();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get('email') ?? '').trim();
    const password = String(f.get('password') ?? '');
    if (!EMAIL.test(email)) return show('error', t('errors.email'));
    if (!password) return show('error', t('errors.password'));
    setBusy(true);
    const r = await citizenPost('/login', { email, password });
    setBusy(false);
    if (r.ok) {
      router.push('/cont');
      router.refresh();
      return;
    }
    show(
      'error',
      r.code === 'invalid_credentials'
        ? t('errors.invalid')
        : r.code === 'email_not_verified'
          ? t('errors.notVerified')
          : t('errors.unknown'),
    );
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {box}
      <TextField
        label={t('login.email')}
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
      />
      <TextField
        label={t('login.password')}
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <Button type="submit" size="large" block disabled={busy}>
        {busy ? t('login.sending') : t('login.submit')}
      </Button>
      <p>
        <Link href="/cont/parola-noua">{t('login.forgot')}</Link>
      </p>
    </form>
  );
}

/** O adresă de email + anti-spam: linkul de intrare sau „Am uitat parola” (răspuns identic). */
export function EmailLinkForm({ kind }: { kind: 'login' | 'reset' }) {
  const t = useTranslations('account');
  const { show, box } = useMessage();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    prepareAntispam();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
    if (!EMAIL.test(email)) return show('error', t('errors.email'));
    setBusy(true);
    const r = await citizenPost(kind === 'login' ? '/login-link' : '/password-reset', {
      email,
      altcha: await takeAntispam().catch(() => ''),
    });
    setBusy(false);
    if (r.status === 202) show('info', kind === 'login' ? t('login.linkDone') : t('reset.done'));
    else show('error', t('errors.unknown'));
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {box}
      <TextField
        label={t('login.email')}
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
      />
      <Button
        type="submit"
        variant={kind === 'login' ? 'secondary' : 'primary'}
        block
        disabled={busy}
      >
        {busy ? t('reset.sending') : kind === 'login' ? t('login.linkSubmit') : t('reset.submit')}
      </Button>
    </form>
  );
}

export function RegisterForm() {
  const t = useTranslations('account');
  const passwordError = usePasswordError();
  const { show, box } = useMessage();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const doneRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    prepareAntispam();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    const email = String(f.get('email') ?? '').trim();
    const password = String(f.get('password') ?? '');
    if (name.length < 2) return show('error', t('errors.name'));
    if (!EMAIL.test(email)) return show('error', t('errors.email'));
    if (password.length < 10) return show('error', t('passwordProblems.too_short'));
    setBusy(true);
    const r = await citizenPost('/register', {
      name,
      email,
      password,
      website: String(f.get('website') ?? ''),
      altcha: await takeAntispam().catch(() => ''),
    });
    setBusy(false);
    if (r.status === 202) {
      setDone(true);
      requestAnimationFrame(() => doneRef.current?.focus());
    } else {
      show('error', passwordError(r));
    }
  }

  if (done) {
    return (
      <section className="ui-card stack">
        <h2 ref={doneRef} tabIndex={-1}>
          {t('register.doneTitle')}
        </h2>
        <p>{t('register.done')}</p>
      </section>
    );
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {box}
      <TextField
        label={t('register.name')}
        hint={t('register.nameHint')}
        name="name"
        autoComplete="nickname"
        minLength={2}
        maxLength={60}
        required
      />
      <TextField
        label={t('register.email')}
        hint={t('register.emailHint')}
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
      />
      <TextField
        label={t('register.password')}
        hint={t('register.passwordHint')}
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={10}
        required
      />
      {/* Câmp ascuns pentru roboți: oamenii nu îl văd și nu îl completează. */}
      <div className="hp-field" aria-hidden="true">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <p className="muted small">{t('register.privacy')}</p>
      <Button type="submit" size="large" block disabled={busy}>
        {busy ? t('register.sending') : t('register.submit')}
      </Button>
    </form>
  );
}

/**
 * Pagina din linkul primit pe email (confirmare sau intrare). Deschiderea paginii nu face nimic
 * (unele programe de email deschid singure linkurile); acțiunea se face la apăsarea butonului.
 */
export function TokenAction({ kind, token }: { kind: 'confirm' | 'linkLogin'; token: string }) {
  const t = useTranslations(`account.${kind}`);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const r = await citizenPost(kind === 'confirm' ? `/verify/${token}` : `/login-link/${token}`);
    setBusy(false);
    if (r.ok) {
      router.push('/cont');
      router.refresh();
      return;
    }
    setExpired(true);
    requestAnimationFrame(() => ref.current?.focus());
  }

  return (
    <form method="post" className="stack" onSubmit={submit}>
      <div ref={ref} tabIndex={-1}>
        {expired && <Alert tone="error">{t('expired')}</Alert>}
      </div>
      <Button type="submit" size="large" block disabled={busy}>
        {busy ? t('working') : t('button')}
      </Button>
    </form>
  );
}

export function NewPasswordForm({ token }: { token: string }) {
  const t = useTranslations('account');
  const passwordError = usePasswordError();
  const router = useRouter();
  const { show, box } = useMessage();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get('password') ?? '');
    if (password.length < 10) return show('error', t('passwordProblems.too_short'));
    setBusy(true);
    const r = await citizenPost(`/password-reset/${token}`, { password });
    setBusy(false);
    if (r.ok) {
      router.push('/cont');
      router.refresh();
      return;
    }
    show('error', r.code === 'link_expired' ? t('reset.expired') : passwordError(r));
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {box}
      <TextField
        label={t('reset.newPassword')}
        hint={t('register.passwordHint')}
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={10}
        required
      />
      <Button type="submit" size="large" block disabled={busy}>
        {busy ? t('reset.saving') : t('reset.save')}
      </Button>
      <p>
        <Link href="/cont/parola-noua">{t('reset.askAgain')}</Link>
      </p>
    </form>
  );
}
