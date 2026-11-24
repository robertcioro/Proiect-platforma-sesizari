'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { PasskeyError, signWithPasskey } from '../../lib/passkey';
import { RecoveryCodesList } from '../RecoveryCodes';
import { useEffect, useRef, useState, type FormEvent } from 'react';

type Step =
  | { kind: 'credentials' }
  | { kind: 'verify' }
  | { kind: 'recovery' }
  | { kind: 'setup'; qrDataUrl: string; secret: string }
  // După activarea 2FA: codurile de recuperare, arătate o singură dată.
  | { kind: 'codes'; codes: string[] }
  // După intrarea cu un cod de recuperare, când au rămas puține.
  | { kind: 'low'; remaining: number };

/** De la câte coduri rămase o avertizăm pe persoană (la fel ca în „Contul meu”). */
const RECOVERY_LOW = 2;

type ErrorKey =
  | 'invalid_credentials'
  | 'invalid_code'
  | 'session_expired'
  | 'rate_limited'
  | 'network'
  | 'unknown'
  | 'codeFormat'
  | 'recoveryFormat'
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
  const [email, setEmail] = useState('');
  const [saved, setSaved] = useState(false);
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
    setEmail(String(form.get('email') ?? '').trim());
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
      const res = await post<{ state: string; recoveryCodes?: string[] }>(path, { code });
      if (res.recoveryCodes?.length) {
        setSaved(false);
        setStep({ kind: 'codes', codes: res.recoveryCodes });
        return;
      }
      enter();
    });
  }

  function onRecovery(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
    if (!/^[A-Za-z0-9]{4}[\s-]?[A-Za-z0-9]{4}$/.test(code)) {
      setError('recoveryFormat');
      return;
    }
    void run(async () => {
      const res = await post<{ state: string; remainingRecoveryCodes: number }>(
        '/auth/2fa/recovery',
        { code },
      );
      if (res.remainingRecoveryCodes <= RECOVERY_LOW) {
        setStep({ kind: 'low', remaining: res.remainingRecoveryCodes });
        return;
      }
      enter();
    });
  }

  function enter(to = '/') {
    router.replace(to);
    router.refresh();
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

  if (step.kind === 'codes') {
    return (
      <Card key="codes" className="stack">
        <h1 ref={headingRef} tabIndex={-1}>
          {t('codesHeading')}
        </h1>
        <p>{t('codesIntro')}</p>
        <RecoveryCodesList codes={step.codes} email={email} />
        <p className="muted small">{t('codesWarning')}</p>
        <label className="login__check">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          {t('codesSaved')}
        </label>
        <Button size="large" block disabled={!saved} onClick={() => enter()}>
          {t('codesContinue')}
        </Button>
      </Card>
    );
  }

  if (step.kind === 'low') {
    return (
      <Card key="low" className="stack">
        <h1 ref={headingRef} tabIndex={-1}>
          {t('lowHeading')}
        </h1>
        <p>{t('lowText', { count: step.remaining })}</p>
        <Button size="large" block onClick={() => enter('/cont')}>
          {t('lowToAccount')}
        </Button>
        <Button variant="secondary" onClick={() => enter()}>
          {t('lowLater')}
        </Button>
      </Card>
    );
  }

  if (step.kind === 'recovery') {
    return (
      <Card key="recovery" className="stack">
        <h1 ref={headingRef} tabIndex={-1}>
          {t('recoveryHeading')}
        </h1>
        <p className="muted">{t('recoveryIntro')}</p>
        {errorBox}
        <form method="post" className="stack" onSubmit={onRecovery} noValidate>
          <TextField
            label={t('recoveryCode')}
            hint={t('recoveryHint')}
            name="code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={9}
            required
          />
          <Button type="submit" size="large" block disabled={busy}>
            {busy ? t('submitting') : t('confirm')}
          </Button>
        </form>
        <Button
          variant="secondary"
          onClick={() => {
            setError(null);
            setStep({ kind: 'verify' });
          }}
        >
          {t('recoveryBack')}
        </Button>
        <p className="muted small">{t('recoveryNone')}</p>
      </Card>
    );
  }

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
          {/* Trei pași mari, numerotați; câmpul pentru cod (pasul 3) urmează imediat dedesubt. */}
          <ol className="setup-steps">
            <li>
              <strong>{t('setupStep1')}</strong>
              <span className="muted">{t('setupStep1Hint')}</span>
              <span className="setup-steps__apps">
                {AUTH_APPS.map((a) => (
                  <a key={a.href} href={a.href} target="_blank" rel="noopener noreferrer">
                    {a.label}
                  </a>
                ))}
              </span>
            </li>
            <li>
              <strong>{t('setupStep2')}</strong>
              <span className="muted">{t('setupStep2Hint')}</span>
              <img className="qr" src={step.qrDataUrl} alt={t('qrAlt')} width={200} height={200} />
              <details className="setup-steps__manual">
                <summary>{t('manualKey')}</summary>
                {/* Cheia pe grupe de câte 4 (ușor de citit); textul elementului rămâne fără spații. */}
                <span className="secret">
                  {step.secret.match(/.{1,4}/g)!.map((g, i) => (
                    <span key={i}>{g}</span>
                  ))}
                </span>
                <CopyKey text={step.secret} label={t('copyKey')} doneLabel={t('copiedKey')} />
              </details>
            </li>
            <li>
              <strong>{t('setupStep3')}</strong>
            </li>
          </ol>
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
      {step.kind === 'verify' && !passkeyOnly && (
        <Button
          variant="secondary"
          onClick={() => {
            setError(null);
            setStep({ kind: 'recovery' });
          }}
        >
          {t('noPhone')}
        </Button>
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

/** Aplicațiile de autentificare, cu linkurile oficiale din magazine (doar linkuri, nimic încărcat). */
const AUTH_APPS = [
  {
    label: 'Google Authenticator (iPhone)',
    href: 'https://apps.apple.com/app/google-authenticator/id388497605',
  },
  {
    label: 'Google Authenticator (Android)',
    href: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
  },
  {
    label: 'Microsoft Authenticator (iPhone)',
    href: 'https://apps.apple.com/app/microsoft-authenticator/id983156458',
  },
  {
    label: 'Microsoft Authenticator (Android)',
    href: 'https://play.google.com/store/apps/details?id=com.azure.authenticator',
  },
];

function CopyKey({ text, label, doneLabel }: { text: string; label: string; doneLabel: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="setup-steps__copy">
      <Button
        variant="secondary"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setDone(true);
        }}
      >
        {label}
      </Button>
      <span role="status" className="muted small">
        {done ? doneLabel : ''}
      </span>
    </span>
  );
}
