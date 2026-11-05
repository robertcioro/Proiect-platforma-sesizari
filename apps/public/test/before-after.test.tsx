import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../messages/ro.json';
import { BeforeAfter } from '../src/app/[slug]/urmarire/[token]/BeforeAfter';

afterEach(cleanup);

function renderIt() {
  return render(
    <NextIntlClientProvider locale="ro" messages={messages}>
      <BeforeAfter beforeSrc="/inainte.jpg" afterSrc="/dupa.jpg" />
    </NextIntlClientProvider>,
  );
}

describe('poza înainte/după', () => {
  it('ambele poze au text alternativ; glisorul are etichetă și spune cât se vede din fiecare', async () => {
    const { container } = renderIt();
    expect(screen.getByRole('img', { name: 'Poza după rezolvare' })).toBeTruthy();
    const slider = screen.getByRole('slider', { name: 'Trage ca să compari înainte și după' });
    expect(slider.getAttribute('aria-valuetext')).toBe('50% înainte, 50% după');
    fireEvent.change(slider, { target: { value: '80' } });
    expect(slider.getAttribute('aria-valuetext')).toBe('80% înainte, 20% după');
    const results = await axe.run(container);
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
