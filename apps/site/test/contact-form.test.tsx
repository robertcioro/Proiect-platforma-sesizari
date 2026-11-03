import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/ro.json';
import { ContactForm } from '../src/components/ContactForm';

// Anti-spam-ul real face un calcul în browser și cere o provocare de la server; aici, nu.
vi.mock('../src/lib/antispam', () => ({
  prepareAntispam: () => {},
  takeAntispam: async () => 'dovada-anti-spam',
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wrap = () =>
  render(
    <NextIntlClientProvider locale="ro" messages={messages}>
      <ContactForm />
    </NextIntlClientProvider>,
  );

async function fillValid() {
  await userEvent.click(
    screen.getByRole('radio', { name: 'Asociație de proprietari / administrare' }),
  );
  await userEvent.type(screen.getByLabelText('Numele dumneavoastră'), 'Ana Probă');
  await userEvent.type(
    screen.getByLabelText('Numele instituției, asociației sau firmei'),
    'Asociația Bloc A4',
  );
  await userEvent.type(screen.getByLabelText('Email'), 'ana@example.test');
  await userEvent.click(screen.getByRole('checkbox'));
}

describe('formularul „Cere o demonstrație”', () => {
  it('fără date: arată ce lipsește, nu trimite nimic, mută cursorul pe prima greșeală', async () => {
    wrap();
    await userEvent.click(screen.getByRole('button', { name: 'Trimite cererea' }));
    expect(fetchMock).not.toHaveBeenCalled();
    for (const text of [
      'Alegeți tipul organizației.',
      'Scrieți numele dumneavoastră.',
      'Scrieți numele organizației.',
      'Scrieți o adresă de email validă, de exemplu nume@institutie.ro.',
      'Pentru a trimite cererea, bifați că ați citit politica de confidențialitate.',
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(document.activeElement?.getAttribute('name')).toBe('orgType');
    expect(screen.getByLabelText('Numele dumneavoastră').getAttribute('aria-invalid')).toBe('true');
  });

  it('telefonul e opțional, dar dacă e scris trebuie să arate a număr', async () => {
    wrap();
    await fillValid();
    await userEvent.type(screen.getByLabelText(/Telefon/), 'sună-mă');
    await userEvent.click(screen.getByRole('button', { name: 'Trimite cererea' }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Numărul de telefon pare greșit/)).toBeTruthy();
  });

  it('completat corect: trimite cererea (cu tipul, bifa și anti-spam-ul) și mulțumește', async () => {
    fetchMock.mockResolvedValue(new Response('{"ok":true}', { status: 202 }));
    wrap();
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Trimite cererea' }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/public/demo-requests');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toMatchObject({
      orgType: 'association',
      name: 'Ana Probă',
      organization: 'Asociația Bloc A4',
      email: 'ana@example.test',
      consent: true,
      website: '',
      altcha: 'dovada-anti-spam',
    });
    expect(await screen.findByText('Mulțumim! Am primit cererea.')).toBeTruthy();
  });

  it('prea multe cereri (429) sau eroare: mesaj clar, formularul rămâne completat', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 429 }));
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    wrap();
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Trimite cererea' }));
    expect((await screen.findByRole('alert')).textContent).toContain('peste o oră');
    expect((screen.getByLabelText('Numele dumneavoastră') as HTMLInputElement).value).toBe(
      'Ana Probă',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Trimite cererea' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Încercați din nou');
  });
});
