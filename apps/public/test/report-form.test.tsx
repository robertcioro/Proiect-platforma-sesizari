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
vi.mock('../src/lib/photo', () => ({
  preparePhoto: vi.fn(async () => ({ blob: prepared, processed: true })),
}));

const router = { push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const CATEGORIES = [
  { id: '00000000-0000-4000-8000-00000000a201', name: 'Drumuri', examples: 'Gropi, trotuare' },
  { id: '00000000-0000-4000-8000-00000000a202', name: 'Iluminat', examples: 'Becuri arse, stâlpi' },
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  router.push.mockReset();
  fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify({ code: 'SZ-2026-000001', status: 'new' }), { status: 201 }),
  );
  vi.stubGlobal('fetch', fetchMock);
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

function mockGeolocation(impl: (ok: PositionCallback, fail: PositionErrorCallback) => void) {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: impl },
  });
}

describe('formularul de sesizare', () => {
  it('trimis gol: lista de erori (2 lucruri), cu linkuri către câmpuri, primește focusul', async () => {
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));

    const summary = await screen.findByRole('alert');
    expect(summary.textContent).toContain('Mai ai de completat 2 lucruri înainte să trimiți.');
    const links = within(summary).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['#harta', '#categorie']);
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('completat corect: trimite datele și duce la confirmare', async () => {
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'mută harta (test)' }));
    expect(screen.getByText('Locul a fost ales pe hartă.')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: /Iluminat/ }));
    await user.type(screen.getByLabelText('Detalii (opțional)'), 'Bec ars de o săptămână');
    await user.type(screen.getByLabelText('Adresă sau reper (opțional)'), 'Str. Florilor 3');
    await user.type(screen.getByLabelText('Email (opțional)'), 'ana@example.test');
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith('/demo-nord/sesizare-trimisa?nr=SZ-2026-000001'),
    );
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/public/institutions/demo-nord/reports');
    const body = init.body as FormData;
    expect(Object.fromEntries([...body.entries()].filter(([k]) => k !== 'photo'))).toEqual({
      categoryId: CATEGORIES[1]!.id,
      lat: '45.75',
      lng: '21.22',
      description: 'Bec ars de o săptămână',
      address: 'Str. Florilor 3',
      email: 'ana@example.test',
    });
    expect(body.get('photo')).toBeNull();
  });

  it('email greșit: o singură eroare, marcată pe câmp', async () => {
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'mută harta (test)' }));
    await user.click(screen.getByRole('radio', { name: /Drumuri/ }));
    const email = screen.getByLabelText('Email (opțional)');
    await user.type(email, 'nu-e-email');
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    expect((await screen.findAllByRole('alert'))[0]!.textContent).toContain(
      'Mai ai de completat un lucru înainte să trimiți.',
    );
    expect(email.getAttribute('aria-invalid')).toBe('true');
  });

  it('poza: se pregătește în browser (fără metadate) și se trimite', async () => {
    const { user, container } = renderForm();
    const input = container.querySelector<HTMLInputElement>('[data-testid="photo-gallery"]')!;
    await user.upload(input, new File(['original-cu-gps'], 'IMG_0001.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText('Poză adăugată')).toBeTruthy();
    expect(screen.getByText('Locația din poză a fost ștearsă pentru siguranță.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'mută harta (test)' }));
    await user.click(screen.getByRole('radio', { name: /Drumuri/ }));
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const sent = (fetchMock.mock.calls[0]![1].body as FormData).get('photo') as File;
    expect(await sent.text()).toBe('jpeg-fara-metadate');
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
    expect(screen.getByText(messages.form.gpsDeniedText)).toBeTruthy();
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

  it('prea multe sesizări (429): mesaj clar', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    const { user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'mută harta (test)' }));
    await user.click(screen.getByRole('radio', { name: /Drumuri/ }));
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    expect(await screen.findByText(messages.form.errors.rate_limited)).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('fără probleme de accesibilitate (axe)', async () => {
    const { container, user } = renderForm();
    await user.click(screen.getByRole('button', { name: 'Trimite sesizarea' }));
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
