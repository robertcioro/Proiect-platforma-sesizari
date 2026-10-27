'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { PasskeyError, signWithPasskey } from '../../lib/passkey';
import { useEffect, useRef, useState, type FormEvent } from 'react';

type Step =
  | { kind: 'credentials' }
  | { kind: 'verify' }
  | { kind: 'setup'; qrDataUrl: string; secret: string };

type ErrorKey =
  | 'invalid_credentials'
  | 'invalid_code'
  | 'session_expired'
  | 'rate_limited'
  | 'network'
  | 'unknown'
  | 'codeFormat'
  | 'passkey_failed'
  | 'passkey_cancelled'
  | 'passkey_unsupported'
  | 'no_passkey';

class ApiError extends Error {
  constructor(readonly key: ErrorKey) {
    super(key);
  }
}

/** Cerere către API prin aceeași origine (/api → API), deci cookie-ul de sesiune circulă automat. */
async function post<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('network');
  }
  if (res.ok) return (await res.json()) as T;
  if (res.status === 429) throw new ApiError('rate_limited');
  const code = await res
    .json()
    .then((b: { code?: string }) => b.code)
    .catch(() => undefined);
  throw errorFor(res.status, code);
}

function errorFor(status: number, code: string | undefined): Error {
  if (status === 429) return new ApiError('rate_limited');
  if (code === 'invalid_credentials' || code === 'invalid_code') return new ApiError(code);
  if (code === 'invalid_passkey') return new ApiError('passkey_failed');
  if (code === 'no_passkey') return new ApiError('no_passkey');
  // Proprietarul platformei cu cheie: codul de 6 cifre nu mai este acceptat.
  if (code === 'passkey_required') return new PasskeyRequired();
  if (status === 401) return new ApiError('session_expired');
  return new ApiError('unknown');
}

class PasskeyRequired extends Error {}

export function LoginFlow() {
  const t = useTranslations('login');
  const te = useTranslations('errors');
  const router = useRouter();

  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [error, setError] = useState<ErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [passkeyOnly, setPasskeyOnly] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isFirstRender = useRef(true);

  // La schimbarea pasului, focusul merge pe titlu (cititorul de ecran anunță pasul nou).
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step.kind]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      if (e instanceof PasskeyRequired) {
        setPasskeyOnly(true);
        return;
      }
      const key =
        e instanceof ApiError
          ? e.key
          : e instanceof PasskeyError
            ? (`passkey_${e.key}` as ErrorKey)
            : 'unknown';
      setError(key);
      if (key === 'session_expired') setStep({ kind: 'credentials' });
    } finally {
      setBusy(false);
    }
  }

  async function afterPassword(state: string) {
    if (state === 'mfa_required') {
      setStep({ kind: 'verify' });
    } else if (state === 'mfa_setup_required') {
      const setup = await post<{ otpauthUri: string; secret: string }>('/auth/2fa/setup');
      const qrDataUrl = await QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 200 });
      setStep({ kind: 'setup', qrDataUrl, secret: setup.secret });
    }
  }

  function onCredentials(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void run(async () => {
      const res = await post<{ state: string }>('/auth/login', {
        email: String(form.get('email') ?? '').trim(),
        password: String(form.get('password') ?? ''),
      });
      await afterPassword(res.state);
    });
  }

  function onCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) {
      setError('codeFormat');
      return;
    }
    const path = step.kind === 'setup' ? '/auth/2fa/enable' : '/auth/2fa/verify';
    void run(async () => {
      await post<{ state: string }>(path, { code });
      router.replace('/');
      router.refresh();
    });
  }

  function onPasskey() {
    void run(async () => {
      const res = await signWithPasskey('/auth/2fa/passkey');
      if (!res.ok) {
        const code = await res
          .json()
          .then((b: { code?: string }) => b.code)
          .catch(() => undefined);
        throw errorFor(res.status, code);
      }
      router.replace('/');
      router.refresh();
    });
  }

  const errorBox = error && <Alert tone="error">{te(error)}</Alert>;

  if (step.kind === 'credentials') {
    return (
      <Card key="credentials" className="stack">
        <h1 ref={headingRef} tabIndex={-1}>
          {t('heading')}
        </h1>
        <p className="muted">{t('intro')}</p>
        {errorBox}
        <form method="post" className="stack" onSubmit={onCredentials} noValidate>
          <TextField
            label={t('email')}
            name="email"
            type="email"
            autoComplete="username"
            required
          />
          <TextField
            label={t('password')}
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <Button type="submit" size="large" block disabled={busy}>
            {busy ? t('submitting') : t('submit')}
          </Button>
        </form>
        <Link href="/am-uitat-parola">{t('forgot')}</Link>
      </Card>
    );
  }

  // key: fiecare pas e un formular nou, deci câmpurile nu își moștenesc valorile de la pasul anterior.
  return (
    <Card key={step.kind} className="stack">
      <h1 ref={headingRef} tabIndex={-1}>
        {step.kind === 'setup' ? t('setupHeading') : t('verifyHeading')}
      </h1>
      {step.kind === 'setup' ? (
        <>
          <p className="muted">{t('setupIntro')}</p>
          <ol>
            <li>{t('setupStep1')}</li>
            <li>{t('setupStep2')}</li>
            <li>{t('setupStep3')}</li>
          </ol>
          <img className="qr" src={step.qrDataUrl} alt={t('qrAlt')} width={200} height={200} />
          <p>
            {t('manualKey')} <span className="secret">{step.secret}</span>
          </p>
        </>
      ) : (
        <p className="muted">{passkeyOnly ? t('passkeyOnly') : t('verifyIntro')}</p>
      )}
      {errorBox}
      {step.kind === 'verify' && (
        <>
          <Button
            size="large"
            block
            variant={passkeyOnly ? 'primary' : 'secondary'}
            onClick={onPasskey}
            disabled={busy}
          >
            {t('usePasskey')}
          </Button>
          {!passkeyOnly && <p className="muted login__or">{t('orCode')}</p>}
        </>
      )}
      {!(step.kind === 'verify' && passkeyOnly) && (
        <form method="post" className="stack" onSubmit={onCode} noValidate>
          <TextField
            label={t('code')}
            hint={t('codeHint')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
          />
          <Button type="submit" size="large" block disabled={busy}>
            {busy ? t('submitting') : t('confirm')}
          </Button>
        </form>
      )}
      <Button
        variant="secondary"
        onClick={() => {
          setError(null);
          setPasskeyOnly(false);
          setStep({ kind: 'credentials' });
        }}
      >
        {t('startOver')}
      </Button>
    </Card>
  );
}
