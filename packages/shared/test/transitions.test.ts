import { describe, expect, it } from 'vitest';
import { canTransition, REPORT_STATUSES, REPORT_TRANSITIONS } from '../src/index.ts';

describe('tranzițiile de status', () => {
  it('drumul normal: nouă → alocată → în lucru → rezolvată → închisă', () => {
    expect(canTransition('new', 'assigned')).toBe(true);
    expect(canTransition('assigned', 'in_progress')).toBe(true);
    expect(canTransition('in_progress', 'resolved')).toBe(true);
    expect(canTransition('resolved', 'closed')).toBe(true);
  });

  it('respingerea și redirecționarea doar înainte de alocare', () => {
    expect(canTransition('new', 'rejected')).toBe(true);
    expect(canTransition('validated', 'redirected')).toBe(true);
    expect(canTransition('assigned', 'rejected')).toBe(false);
    expect(canTransition('in_progress', 'redirected')).toBe(false);
  });

  it('nu se poate sări peste pași și nu se iese dintr-o sesizare închisă', () => {
    expect(canTransition('new', 'resolved')).toBe(false);
    expect(canTransition('new', 'closed')).toBe(false);
    for (const to of REPORT_STATUSES) expect(canTransition('closed', to)).toBe(false);
  });

  it('o sesizare rezolvată poate fi redeschisă', () => {
    expect(canTransition('resolved', 'in_progress')).toBe(true);
  });

  it('fiecare status are reguli definite, doar către statusuri existente', () => {
    expect(Object.keys(REPORT_TRANSITIONS).sort()).toEqual([...REPORT_STATUSES].sort());
    for (const targets of Object.values(REPORT_TRANSITIONS)) {
      for (const t of targets) expect(REPORT_STATUSES).toContain(t);
    }
  });
});

describe('numărul de înregistrare', () => {
  it('formatul registraturilor: „Nr. 12345 / 21.10.2026”', async () => {
    const { formatRegistration } = await import('../src/reports.ts');
    expect(formatRegistration(12345, '2026-10-21')).toBe('Nr. 12345 / 21.10.2026');
    expect(formatRegistration(7, '2027-01-02')).toBe('Nr. 7 / 02.01.2027');
  });
});
