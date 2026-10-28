import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import messages from '../messages/ro.json';
import { InstitutionPicker } from '../src/app/InstitutionPicker';
import { normalizeForSearch, writeRemembered } from '../src/lib/remembered';

const INSTITUTIONS = [
  { slug: 'arad', name: 'Primăria Arad' },
  { slug: 'timisoara', name: 'Primăria Timișoara' },
  { slug: 'targu-jiu', name: 'Primăria Târgu Jiu' },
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
    const link = screen.getByRole('link', { name: 'Primăria Timișoara' });
    expect(link.getAttribute('href')).toBe('/timisoara');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('căutarea venită din adresă (de pe site-ul de prezentare) e deja aplicată', () => {
    renderPicker('timis');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Primăria Timișoara' })).toBeTruthy();
  });

  it('căutarea funcționează și fără diacritice („timisoara”, „targu”)', async () => {
    const { user } = renderPicker();
    const search = screen.getByLabelText('Caută primăria');
    await user.type(search, 'timisoara');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Primăria Timișoara',
    ]);
    await user.clear(search);
    await user.type(search, 'TARGU');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Primăria Târgu Jiu',
    ]);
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
});
