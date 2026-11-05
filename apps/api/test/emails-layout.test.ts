import { describe, expect, it } from 'vitest';
import { applyEmailColor, statusChangedMessage } from '../src/mail/emails.js';

const base = {
  to: 'ana@example.test',
  code: 'SZ-2026-000157',
  institution: 'Primăria <Demo> Nord',
  product: 'Produs',
  trackingUrl: 'http://portal.test/demo/urmarire/abc',
  department: 'Drumuri',
  redirectedTo: null,
};

describe('emailurile noi (antet, pași, mesajul primăriei)', () => {
  it('antetul cu instituția și numărul, pașii desenați, mesajul primăriei evidențiat', () => {
    const m = statusChangedMessage({ ...base, kind: 'in_progress', publicNote: 'Venim <azi>.' });
    expect(m.html).toContain('Primăria &#60;Demo&#62; Nord');
    expect(m.html).toContain('Sesizarea SZ-2026-000157');
    expect(m.html).toContain('Echipa lucrează la sesizarea ta');
    expect(m.html).toContain('Mesajul primăriei');
    expect(m.html).toContain('Venim &#60;azi&#62;.');
    expect(m.html).not.toContain('<azi>');
    expect(m.text).toContain('Pașii: Primită ✓ · Validată ✓ · În lucru · Rezolvată');
    expect(m.text).toContain('Mesajul primăriei:\nVenim <azi>.');
  });

  it('la respingere nu apar pașii', () => {
    const m = statusChangedMessage({ ...base, kind: 'rejected', publicNote: null });
    expect(m.text).not.toContain('Pașii:');
  });

  it('culoarea instituției se aplică și pe antet, și pe buton', () => {
    const m = applyEmailColor(
      statusChangedMessage({ ...base, kind: 'resolved', publicNote: null }),
      '#0b6b5d',
    );
    expect(m.html.match(/background:#7a1f5c/g)!.length).toBeGreaterThanOrEqual(2);
  });
});
