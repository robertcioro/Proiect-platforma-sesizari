import { cleanup, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import { Alert, Button, brandingStyle, Card, StatusBadge, TextField } from '../src/index';

afterEach(cleanup);

async function expectNoA11yViolations(container: HTMLElement) {
  // color-contrast nu poate fi calculat în jsdom; e verificat separat în contrast.test.ts
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

describe('Button', () => {
  it('este un <button> real, implicit type="button" (nu trimite formulare din greșeală)', () => {
    render(<Button>Trimite</Button>);
    const button = screen.getByRole('button', { name: 'Trimite' });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
  });

  it('variantele primesc clasele corecte', () => {
    render(
      <Button variant="secondary" size="large" block>
        Anulează
      </Button>,
    );
    expect(screen.getByRole('button').className).toBe(
      'ui-button ui-button--secondary ui-button--large ui-button--block',
    );
  });
});

describe('TextField', () => {
  it('eticheta e legată de câmp (cititorul de ecran o citește)', () => {
    render(<TextField label="Email" type="email" />);
    expect(screen.getByLabelText('Email').tagName).toBe('INPUT');
  });

  it('textul ajutător și eroarea sunt asociate câmpului și anunțate', async () => {
    const { container } = render(
      <TextField label="Parola" hint="Minimum 12 caractere" error="Parola e obligatorie" />,
    );
    const input = screen.getByLabelText('Parola');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby')!.split(' ');
    const texts = describedBy.map((id) => document.getElementById(id)?.textContent);
    expect(texts).toEqual(['Minimum 12 caractere', 'Parola e obligatorie']);
    expect(screen.getByRole('alert').textContent).toBe('Parola e obligatorie');
    await expectNoA11yViolations(container);
  });
});

describe('StatusBadge', () => {
  it('arată statusul ca text', () => {
    render(<StatusBadge tone="in_progress" label="În lucru" />);
    expect(screen.getByText('În lucru').className).toContain('ui-status--in_progress');
  });

  it('termenul depășit se vede prin culoare, semnul „!” și text – nu doar culoare', () => {
    const { container } = render(
      <StatusBadge tone="in_progress" label="În lucru" overdue overdueLabel="Termen depășit" />,
    );
    const badge = container.querySelector('.ui-status')!;
    expect(badge.className).toContain('ui-status--overdue');
    expect(badge.textContent).toContain('!');
    expect(badge.textContent).toContain('Termen depășit');
  });
});

describe('Alert și Card', () => {
  it('o eroare e anunțată imediat (role="alert"), o informație politicos (role="status")', async () => {
    const { container } = render(
      <Card>
        <Alert tone="error">Ceva n-a mers</Alert>
        <Alert>Salvat</Alert>
      </Card>,
    );
    expect(screen.getByRole('alert').textContent).toBe('Ceva n-a mers');
    expect(screen.getByRole('status').textContent).toBe('Salvat');
    await expectNoA11yViolations(container);
  });
});

describe('brandingStyle', () => {
  it('pune culoarea instituției în variabilele CSS', () => {
    expect(brandingStyle({ actionColor: '#0B6B5D' })).toEqual({
      '--color-action': '#0B6B5D',
      '--color-action-text': 'light-dark(#0B6B5D, color-mix(in srgb, #0B6B5D 35%, #ffffff))',
      '--color-focus': 'light-dark(#0B6B5D, #8ea7ff)',
    });
  });

  it('ignoră valorile care nu sunt culori hex (nu se poate injecta CSS)', () => {
    expect(brandingStyle({ actionColor: 'red; background: url(x)' })).toEqual({});
    expect(brandingStyle(null)).toEqual({});
  });
});
