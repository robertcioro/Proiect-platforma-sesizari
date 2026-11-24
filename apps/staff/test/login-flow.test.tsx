import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/ro.json';
import { LoginFlow } from '../src/app/login/LoginFlow';

const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply[]>;
let calls: Array<{ path: string; body: unknown }>;

beforeEach(() => {
  replies = {};
  calls = [];
  router.replace.mockReset();
  router.refresh.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ path: url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const reply = replies[url]?.shift() ?? { status: 500 };
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function reply(path: string, ...r: Reply[]) {
  replies[`/api${path}`] = r;
}

function renderFlow() {
  render(
    <NextIntlClientProvider locale="ro" messages={messages}>
      <LoginFlow />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

async function submitCredentials(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email'), 'operator@demo-nord.example.test');
  await user.type(screen.getByLabelText('Parola'), 'parola');
  await user.click(screen.getByRole('button', { name: 'Continuă' }));
}

describe('ecranul de login', () => {
  it('parolă greșită: arată mesajul de eroare și rămâne pe primul pas', async () => {
    reply('/auth/login', { status: 401, body: { code: 'invalid_credentials' } });
    const user = renderFlow();
    await submitCredentials(user);
    expect((await screen.findByRole('alert')).textContent).toBe(
      messages.errors.invalid_credentials,
    );
    expect(screen.getByRole('heading', { name: 'Autentificare personal' })).toBeTruthy();
  });

  it('prea multe încercări (429): mesaj clar', async () => {
    reply('/auth/login', { status: 429 });
    const user = renderFlow();
    await submitCredentials(user);
    expect((await screen.findByRole('alert')).textContent).toBe(messages.errors.rate_limited);
  });

  it('cu 2FA activ: cere codul, apoi intră în aplicație', async () => {
    reply('/auth/login', { status: 200, body: { state: 'mfa_required' } });
    reply('/auth/2fa/verify', { status: 200, body: { state: 'active' } });
    const user = renderFlow();
    await submitCredentials(user);

    const heading = await screen.findByRole('heading', { name: 'Autentificare în doi pași' });
    // Focusul merge pe titlul pasului nou (pentru cititoarele de ecran).
    await waitFor(() => expect(document.activeElement).toBe(heading));

    await user.type(screen.getByLabelText(/Codul de 6 cifre/), '123 456');
    await user.click(screen.getByRole('button', { name: 'Confirmă' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(calls.at(-1)).toEqual({ path: '/api/auth/2fa/verify', body: { code: '123456' } });
  });

  it('prima autentificare: arată codul QR și cheia, apoi activează 2FA', async () => {
    reply('/auth/login', { status: 200, body: { state: 'mfa_setup_required' } });
    reply('/auth/2fa/setup', {
      status: 200,
      body: {
        otpauthUri: 'otpauth://totp/Test:a?secret=JBSWY3DPEHPK3PXP',
        secret: 'JBSWY3DPEHPK3PXP',
      },
    });
    reply('/auth/2fa/enable', { status: 200, body: { state: 'active' } });
    const user = renderFlow();
    await submitCredentials(user);

    await screen.findByRole('heading', { name: 'Încă un pas pentru siguranță' });
    expect(screen.getByRole('img', { name: messages.login.qrAlt })).toBeTruthy();
    // Cheia apare pe grupe de câte 4 (ușor de citit); textul ei rămâne cheia întreagă.
    expect(screen.getByText('JBSW')).toBeTruthy();
    expect(document.querySelector('.secret')!.textContent).toBe('JBSWY3DPEHPK3PXP');
    // Linkuri spre aplicațiile de autentificare, din magazinele oficiale.
    expect(
      screen.getByRole('link', { name: 'Google Authenticator (Android)' }).getAttribute('href'),
    ).toContain('play.google.com');

    await user.type(screen.getByLabelText(/Codul de 6 cifre/), '654321');
    await user.click(screen.getByRole('button', { name: 'Confirmă' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(calls.at(-1)?.path).toBe('/api/auth/2fa/enable');
  });

  it('cod greșit: mesaj de eroare, utilizatorul poate reîncerca', async () => {
    reply('/auth/login', { status: 200, body: { state: 'mfa_required' } });
    reply('/auth/2fa/verify', { status: 401, body: { code: 'invalid_code' } });
    const user = renderFlow();
    await submitCredentials(user);
    await screen.findByRole('heading', { name: 'Autentificare în doi pași' });
    await user.type(screen.getByLabelText(/Codul de 6 cifre/), '000000');
    await user.click(screen.getByRole('button', { name: 'Confirmă' }));
    expect((await screen.findByRole('alert')).textContent).toBe(messages.errors.invalid_code);
    expect(screen.getByRole('heading', { name: 'Autentificare în doi pași' })).toBeTruthy();
  });

  it('cod cu format greșit: nu trimite nimic la server', async () => {
    reply('/auth/login', { status: 200, body: { state: 'mfa_required' } });
    const user = renderFlow();
    await submitCredentials(user);
    await screen.findByRole('heading', { name: 'Autentificare în doi pași' });
    await user.type(screen.getByLabelText(/Codul de 6 cifre/), '12ab');
    await user.click(screen.getByRole('button', { name: 'Confirmă' }));
    expect((await screen.findByRole('alert')).textContent).toBe(messages.errors.codeFormat);
    expect(calls.map((c) => c.path)).toEqual(['/api/auth/login']);
  });

  it('sesiunea provizorie expirată: înapoi la primul pas, cu explicație', async () => {
    reply('/auth/login', { status: 200, body: { state: 'mfa_required' } });
    reply('/auth/2fa/verify', { status: 401, body: { code: 'session_expired' } });
    const user = renderFlow();
    await submitCredentials(user);
    await screen.findByRole('heading', { name: 'Autentificare în doi pași' });
    await user.type(screen.getByLabelText(/Codul de 6 cifre/), '111111');
    await user.click(screen.getByRole('button', { name: 'Confirmă' }));
    await screen.findByRole('heading', { name: 'Autentificare personal' });
    expect(screen.getByRole('alert').textContent).toBe(messages.errors.session_expired);
  });
});
