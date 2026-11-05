import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import messages from '../messages/ro.json';
import { InstitutionPicker } from '../src/app/InstitutionPicker';
import { normalizeForSearch, writeRemembered } from '../src/lib/remembered';

const item = (slug: string, name: string, lat: number, lng: number, resolved = 0) => ({
  slug,
  name,
  color: null,
  logoVersion: null,
  center: { lat, lng },
  resolvedThisMonth: resolved,
});
const INSTITUTIONS = [
  item('arad', 'Primăria Arad', 46.18, 21.31),
  item('timisoara', 'Primăria Timișoara', 45.75, 21.23, 3),
  item('targu-jiu', 'Primăria Târgu Jiu', 45.04, 23.27),
];

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

function renderPicker(initialQuery?: string) {
  const result = render(
    <NextIntlClientProvider locale="ro" messages={messages}>
      <InstitutionPicker institutions={INSTITUTIONS} initialQuery={initialQuery} />
    </NextIntlClientProvider>,
  );
  return { ...result, user: userEvent.setup() };
}

describe('alegerea primăriei', () => {
  it('arată toate primăriile ca linkuri către pagina lor', () => {
    renderPicker();
    const link = screen.getByRole('link', { name: /^Primăria Timișoara/ });
    expect(link.getAttribute('href')).toBe('/timisoara');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('căutarea venită din adresă (de pe site-ul de prezentare) e deja aplicată', () => {
    renderPicker('timis');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /^Primăria Timișoara/ })).toBeTruthy();
  });

  it('căutarea funcționează și fără diacritice („timisoara”, „targu”)', async () => {
    const { user } = renderPicker();
    const search = screen.getByLabelText('Caută primăria');
    await user.type(search, 'timisoara');
    expect(
      screen
        .getAllByRole('listitem')
        .map((li) => li.querySelector('.institution-link__name')!.textContent),
    ).toEqual(['Primăria Timișoara']);
    await user.clear(search);
    await user.type(search, 'TARGU');
    expect(
      screen
        .getAllByRole('listitem')
        .map((li) => li.querySelector('.institution-link__name')!.textContent),
    ).toEqual(['Primăria Târgu Jiu']);
  });

  it('fără rezultate: mesaj clar, anunțat de cititorul de ecran', async () => {
    const { user } = renderPicker();
    await user.type(screen.getByLabelText('Caută primăria'), 'Cluj');
    expect(screen.getByRole('status').textContent).toBe('Nicio primărie găsită');
    expect(screen.getByText(messages.picker.noResults)).toBeTruthy();
  });

  it('ultima primărie aleasă apare primă, ca scurtătură', async () => {
    writeRemembered({ slug: 'timisoara', name: 'Primăria Timișoara' });
    renderPicker();
    const shortcut = await screen.findByRole('link', { name: 'Continuă la Primăria Timișoara' });
    expect(shortcut.getAttribute('href')).toBe('/timisoara');
  });

  it('o primărie ținută minte care nu mai e pe platformă este ignorată', () => {
    writeRemembered({ slug: 'disparuta', name: 'Primăria Dispărută' });
    renderPicker();
    expect(screen.queryByText(/Continuă la/)).toBeNull();
  });

  it('fără probleme de accesibilitate (axe)', async () => {
    const { container } = renderPicker();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('normalizeForSearch', () => {
  it('elimină diacriticele românești și literele mari', () => {
    expect(normalizeForSearch('  ȘTEFĂNEȘTI Țăndărei Râmnicu Vâlcea ')).toBe(
      'stefanesti tandarei ramnicu valcea',
    );
  });

  it('fiecare primărie arată câte probleme a rezolvat luna asta', () => {
    renderPicker();
    expect(screen.getByText('3 probleme rezolvate luna asta')).toBeTruthy();
  });

  it('„Găsește primăria de lângă mine”: cea mai apropiată urcă prima, cu „Lângă tine”', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          ok: (p: { coords: { latitude: number; longitude: number } }) => void,
        ) => ok({ coords: { latitude: 45.76, longitude: 21.22 } }),
      },
    });
    const { user } = renderPicker();
    await user.click(screen.getByRole('button', { name: 'Găsește primăria de lângă mine' }));
    expect(await screen.findByText('Ești lângă Primăria Timișoara')).toBeTruthy();
    const first = screen.getAllByRole('link')[0]!;
    expect(first.getAttribute('href')).toBe('/timisoara');
    expect(first.textContent).toContain('Lângă tine');
  });

  it('departe de orice primărie: mesaj clar, lista rămâne la fel', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          ok: (p: { coords: { latitude: number; longitude: number } }) => void,
        ) => ok({ coords: { latitude: 47.6, longitude: 26.2 } }),
      },
    });
    const { user } = renderPicker();
    await user.click(screen.getByRole('button', { name: 'Găsește primăria de lângă mine' }));
    expect(await screen.findByText(/Nu am găsit o primărie în apropiere/)).toBeTruthy();
  });
});
