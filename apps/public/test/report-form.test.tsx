import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/ro.json';
import { ReportForm } from '../src/app/[slug]/sesizare-noua/ReportForm';

// Harta reală (Leaflet) nu merge în jsdom: o înlocuim cu un buton care „mută harta”.
vi.mock('../src/app/[slug]/sesizare-noua/LocationMap', () => ({
  LocationMap: ({
    onCenterChange,
  }: {
    onCenterChange: (c: { lat: number; lng: number }) => void;
  }) => (
    <button type="button" onClick={() => onCenterChange({ lat: 45.75, lng: 21.22 })}>
      mută harta (test)
    </button>
  ),
}));

const prepared = new Blob(['jpeg-fara-metadate'], { type: 'image/jpeg' });
vi.mock('@sesizo/ui/photo', () => ({
  preparePhoto: vi.fn(async () => ({ blob: prepared, processed: true })),
}));

// Verificarea anti-spam e testată pe server; aici doar „trece”.
vi.mock('../src/lib/antispam', () => ({
  prepareAntispam: vi.fn(),
  takeAntispam: vi.fn(async () => 'altcha-rezolvat'),
}));

const router = { push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const CATEGORIES = [
  { id: '00000000-0000-4000-8000-00000000a201', name: 'Drumuri', examples: 'Gropi, trotuare' },
  { id: '00000000-0000-4000-8000-00000000a202', name: 'Iluminat', examples: 'Becuri arse, stâlpi' },
];

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply[]>;
let calls: Array<{ url: string; body: unknown }>;

function routeOf(url: string) {
  if (url.endsWith('/confirm')) return 'confirm';
  if (url.endsWith('/email-verifications')) return 'verify';
  if (url.endsWith('/reports')) return 'reports';
  return url;
}

beforeEach(() => {
  router.push.mockReset();
  calls = [];
  replies = {
    verify: [{ status: 201, body: { verificationId: '11111111-1111-4111-8111-111111111111' } }],
    confirm: [{ status: 200, body: { emailToken: 'token-email-confirmat-123456' } }],
    reports: [
      {
        status: 201,
        body: { code: 'SZ-2026-000001', status: 'new', trackingToken: 'T'.repeat(43) },
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const body =
        init.body instanceof FormData
          ? init.body
          : init.body
            ? JSON.parse(String(init.body))
            : undefined;
      calls.push({ url, body });
      const route = routeOf(url);
      const reply =
        (replies[route]?.length ?? 0) > 1
          ? replies[route]!.shift()!
          : (replies[route]?.[0] ?? { status: 500 });
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status,
      });
    }),
  );
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:previzualizare', revokeObjectURL: () => {} }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'geolocation');
});

function renderForm() {
  const result = render(
    <NextIntlClientProvider locale="ro" messages={messages}>
      <ReportForm
        slug="demo-nord"
        categories={CATEGORIES}
        mapCenter={{ lat: 45.7, lng: 21.2, zoom: 14 }}
      />
    </NextIntlClientProvider>,
  );
  return { ...result, user: userEvent.setup() };
}

async function fillValidForm(user: ReturnType<typeof userEvent.setup>, email = 'Ana@Example.test') {
  await user.click(screen.getByRole('button', { name: 'mută harta (test)' }));
  await user.click(screen.getByRole('radio', { name: /Iluminat/ }));
  await user.type(screen.getByLabelText('Detalii (opțional)'), 'Bec ars de o săptămână');
  await user.type(screen.getByLabelText('Email'), email);
}

function mockGeolocation(impl: (ok: PositionCallback, fail: PositionErrorCallback) => void) {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: impl },
  });
}

const callsTo = (route: string) => calls.filter((c) => routeOf(c.url) === route);

describe('formularul de sesizare', () => {
  it('trimis gol: lista de erori (3 lucruri, inclusiv emailul), cu linkuri, primește focusul', async () => {
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    const summary = (await screen.findAllByRole('alert')).find((a) =>
      a.classList.contains('error-summary'),
    )!;
    expect(summary.textContent).toContain('Mai ai de completat 3 lucruri înainte să trimiți.');
    expect(
      within(summary)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual(['#harta', '#categorie', '#email']);
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(calls).toHaveLength(0);
  });

  it('fluxul complet: cod pe email → cod greșit → cod corect → sesizare trimisă cu emailul confirmat', async () => {
    replies.confirm = [
      { status: 400, body: { code: 'invalid_code', attemptsLeft: 4 } },
      { status: 200, body: { emailToken: 'token-email-confirmat-123456' } },
    ];
    const { user } = renderForm();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));

    // Pasul cu codul: titlu cu focus, emailul afișat, formularul ascuns (dar păstrat).
    const heading = await screen.findByRole('heading', { name: 'Confirmă adresa de email' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText(/Am trimis un cod de 6 cifre la ana@example.test/)).toBeTruthy();
    expect(callsTo('verify')[0]!.body).toEqual({
      email: 'ana@example.test',
      altcha: 'altcha-rezolvat',
    });

    await user.type(screen.getByLabelText('Codul de 6 cifre'), '000000');
    await user.click(screen.getByRole('button', { name: 'Confirmă și trimite sesizarea' }));
    expect(await screen.findByText('Cod incorect. Mai ai 4 încercări.')).toBeTruthy();

    await user.clear(screen.getByLabelText('Codul de 6 cifre'));
    await user.type(screen.getByLabelText('Codul de 6 cifre'), '123 456');
    await user.click(screen.getByRole('button', { name: 'Confirmă și trimite sesizarea' }));

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(
        `/demo-nord/sesizare-trimisa?nr=SZ-2026-000001&t=${'T'.repeat(43)}`,
      ),
    );
    expect(callsTo('confirm').at(-1)!.body).toEqual({ code: '123456' });
    const sent = callsTo('reports')[0]!.body as FormData;
    expect(Object.fromEntries([...sent.entries()].filter(([k]) => k !== 'photo'))).toEqual({
      categoryId: CATEGORIES[1]!.id,
      lat: '45.75',
      lng: '21.22',
      description: 'Bec ars de o săptămână',
      emailToken: 'token-email-confirmat-123456',
    });
  });

  it('email lipsă sau greșit: o singură eroare, marcată pe câmp', async () => {
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'mută harta (test)' }));
    await user.click(screen.getByRole('radio', { name: /Drumuri/ }));
    const email = screen.getByLabelText('Email');
    await user.type(email, 'nu-e-email');
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    expect((await screen.findAllByRole('alert'))[0]!.textContent).toContain(
      'Mai ai de completat un lucru înainte să trimiți.',
    );
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(calls).toHaveLength(0);
  });

  it('poza: se pregătește în browser (fără metadate) și se trimite', async () => {
    const { user, container } = renderForm();
    const input = container.querySelector<HTMLInputElement>('[data-testid="photo-gallery"]')!;
    await user.upload(input, new File(['original-cu-gps'], 'IMG_0001.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText('Poză adăugată')).toBeTruthy();
    expect(screen.getByText('Locația din poză a fost ștearsă pentru siguranță.')).toBeTruthy();

    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    await user.type(await screen.findByLabelText('Codul de 6 cifre'), '123456');
    await user.click(screen.getByRole('button', { name: 'Confirmă și trimite sesizarea' }));
    await waitFor(() => expect(callsTo('reports')).toHaveLength(1));
    const sent = (callsTo('reports')[0]!.body as FormData).get('photo') as File;
    expect(await sent.text()).toBe('jpeg-fara-metadate');
  });

  it('eroare la trimitere: formularul revine cu mesaj; a doua încercare nu mai cere cod', async () => {
    replies.reports = [
      { status: 429, body: {} },
      { status: 201, body: { code: 'SZ-2026-000002', trackingToken: 'T'.repeat(43) } },
    ];
    const { user } = renderForm();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    await user.type(await screen.findByLabelText('Codul de 6 cifre'), '123456');
    await user.click(screen.getByRole('button', { name: 'Confirmă și trimite sesizarea' }));
    expect(await screen.findByText(messages.form.errors.rate_limited)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(callsTo('verify')).toHaveLength(1);
  });

  it('limita zilnică pentru email: mesaj clar, fără pasul cu codul', async () => {
    replies.verify = [{ status: 429, body: { code: 'daily_limit' } }];
    const { user } = renderForm();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    expect(await screen.findByText(messages.form.errors.daily_limit)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Confirmă adresa de email' })).toBeNull();
  });

  it('„Retrimite codul” și „Schimbă emailul”', async () => {
    const { user } = renderForm();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    await screen.findByRole('heading', { name: 'Confirmă adresa de email' });

    await user.click(screen.getByRole('button', { name: 'Retrimite codul' }));
    expect(await screen.findByText('Ți-am trimis un cod nou.')).toBeTruthy();
    expect(callsTo('verify')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Schimbă emailul' }));
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    // Formularul a revenit cu toate datele completate.
    expect(email.value).toBe('Ana@Example.test');
    expect((screen.getByRole('radio', { name: /Iluminat/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    await waitFor(() => expect(document.activeElement).toBe(email));
  });

  it('GPS refuzat: explicație clară, harta rămâne disponibilă', async () => {
    mockGeolocation((_ok, fail) =>
      fail({
        code: 1,
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
        message: '',
      } as GeolocationPositionError),
    );
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Folosește locația mea' }));
    expect(await screen.findByText('Nu putem afla locația ta')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'mută harta (test)' })).toBeTruthy();
  });

  it('GPS reușit: locul este ales automat', async () => {
    mockGeolocation((ok) =>
      ok({ coords: { latitude: 45.76, longitude: 21.23 } } as GeolocationPosition),
    );
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Folosește locația mea' }));
    expect(await screen.findByText('Locul a fost ales pe hartă.')).toBeTruthy();
  });

  it('fără probleme de accesibilitate (axe), nici în formular, nici la pasul cu codul', async () => {
    const { container, user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    const check = async () => {
      const r = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(r.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    };
    await check();
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    await screen.findByRole('heading', { name: 'Confirmă adresa de email' });
    await check();
  });
});
