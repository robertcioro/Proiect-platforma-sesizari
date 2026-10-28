import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../messages/ro.json';
import {
  ChainDemo,
  Compare,
  Configurator,
  initials,
  PanelDemo,
  Roles,
  Steps,
} from '../src/components/interactive';

afterEach(cleanup);

const wrap = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="ro" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

describe('demonstrațiile de pe site', () => {
  it('„Fără / Cu”: comutatorul schimbă lista', async () => {
    wrap(<Compare product="Sesizo" />);
    expect(screen.getByText('Un singur loc, cu număr de înregistrare pentru fiecare')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Fără platformă' }));
    expect(screen.getByText('Aceeași problemă raportată de 20 de ori')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Fără platformă' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('pașii: apăsarea unui pas îi arată detaliile', async () => {
    wrap(<Steps />);
    await userEvent.click(screen.getByRole('button', { name: /Repartizată/ }));
    expect(screen.getByText('Pasul 3 din 5')).toBeTruthy();
    expect(screen.getByText('Operatorul')).toBeTruthy();
  });

  it('rolurile: filele schimbă ecranul', async () => {
    wrap(<Roles />);
    await userEvent.click(screen.getByRole('tab', { name: 'Operator' }));
    expect(screen.getByRole('tabpanel').textContent).toContain('Toate sesizările, într-o listă');
  });

  it('configuratorul: numele scris apare în previzualizare, cu inițialele lui', async () => {
    wrap(<Configurator />);
    await userEvent.type(screen.getByLabelText('Numele organizației'), 'Apa Nova Exemplu');
    expect(screen.getAllByText('Apa Nova Exemplu').length).toBeGreaterThan(0);
    expect(screen.getAllByText('AN').length).toBe(2);
    await userEvent.click(screen.getByRole('radio', { name: 'Violet' }));
    expect(screen.getByRole('radio', { name: 'Violet' }).getAttribute('aria-checked')).toBe('true');
    expect(initials('')).toBe('SO');
    expect(initials('  primăria   orașului nou ')).toBe('PO');
  });

  it('panoul: sesizarea trece Validează → Trimite → Rezolvată; contoarele se schimbă', async () => {
    wrap(<PanelDemo />);
    const row = screen.getByText('Groapă mare lângă trecerea de pietoni').closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Validează' }));
    expect(screen.getByRole('status').textContent).toContain('Validată');
    await userEvent.click(within(row).getByRole('button', { name: 'Trimite la Drumuri' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Marchează rezolvată' }));
    expect(within(row).getByText('✓ Gata')).toBeTruthy();
    // Cea întârziată, rezolvată: contorul „Întârziate” ajunge la 0.
    const late = screen.getByText('Spații verzi: sesizare veche').closest('li')!;
    for (const name of ['Validează', 'Trimite la Drumuri', 'Marchează rezolvată']) {
      await userEvent.click(within(late).getByRole('button', { name }));
    }
    const counter = screen.getByText('Întârziate').closest('div')!;
    expect(counter.textContent).toContain('0');
  });

  it('jurnalul: o modificare pe ascuns rupe lanțul de acolo în jos; „Repune” îl repară', async () => {
    wrap(<ChainDemo />);
    expect(screen.getByRole('status').textContent).toContain('toate rândurile sunt neatinse');
    const buttons = screen.getAllByRole('button', { name: /Modifică pe ascuns/ });
    await userEvent.click(buttons[2]!);
    expect(screen.getByRole('status').textContent).toContain('rândul 3');
    expect(screen.getAllByText('Lanț rupt')).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Repune jurnalul' }));
    expect(screen.queryAllByText('Lanț rupt')).toHaveLength(0);
  });
});
