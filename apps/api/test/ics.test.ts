import { describe, expect, it } from 'vitest';
import { buildIcs } from '../src/appointments/ics.js';
import {
  appointmentChangedMessage,
  appointmentConfirmedMessage,
  appointmentReminderMessage,
  formatAppointmentTime,
} from '../src/mail/emails.js';

const base = {
  uid: 'a1b2@sesizo.test',
  sequence: 0,
  start: new Date('2026-11-17T07:30:00Z'),
  end: new Date('2026-11-17T08:00:00Z'),
  summary: 'Stare civilă; ridicare act, ghișeul 2',
  location: 'Str. Primăriei 1\nParter',
  product: 'Produs',
  now: new Date('2026-11-11T10:00:00Z'),
};

describe('fișierul de calendar (.ics)', () => {
  it('ore în UTC, text curățat, rânduri cu CRLF și reamintire', () => {
    const ics = buildIcs(base);
    expect(ics).toContain('DTSTART:20261117T073000Z\r\n');
    expect(ics).toContain('DTEND:20261117T080000Z\r\n');
    expect(ics).toContain('DTSTAMP:20261111T100000Z\r\n');
    expect(ics).toContain(String.raw`SUMMARY:Stare civilă\; ridicare act\, ghișeul 2` + '\r\n');
    expect(ics).toContain('LOCATION:Str. Primăriei 1\\nParter\r\n');
    expect(ics).toContain('METHOD:PUBLISH');
    expect(ics).toContain('TRIGGER:-PT1H');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('rândurile lungi se împart la cel mult 75 de octeți (și nu rup diacriticele)', () => {
    const ics = buildIcs({
      ...base,
      description: 'Aduceți actul de identitate și certificatul. '.repeat(10),
    });
    for (const line of ics.split('\r\n')) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
      expect(line).not.toContain('�');
    }
    // Lipit la loc, textul e întreg.
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('Aduceți actul de identitate și certificatul. '.repeat(3));
  });

  it('anulare: METHOD:CANCEL, STATUS:CANCELLED, fără reamintire, același UID', () => {
    const ics = buildIcs({ ...base, sequence: 2, cancelled: true });
    expect(ics).toContain('METHOD:CANCEL');
    expect(ics).toContain('STATUS:CANCELLED');
    expect(ics).toContain('SEQUENCE:2');
    expect(ics).toContain('UID:a1b2@sesizo.test');
    expect(ics).not.toContain('VALARM');
  });
});

describe('emailurile programărilor', () => {
  const p = {
    to: 'ana@example.test',
    name: 'Ana',
    institution: 'Primăria Test',
    product: 'Produs',
    code: 'P-0001',
    service: 'Stare civilă',
    startsAt: base.start,
    location: 'Ghișeul 2, parter',
  };

  it('data și ora în ora României', () => {
    expect(formatAppointmentTime(base.start)).toBe('marți, 17 noiembrie 2026, ora 09:30');
  });

  it('confirmarea are fișierul de calendar atașat și lista „ce aduci”', () => {
    const m = appointmentConfirmedMessage({
      ...p,
      bring: ['Actul de identitate'],
      manageUrl: 'http://portal.test/p/x',
      ics: buildIcs(base),
    });
    expect(m.attachments?.[0]).toMatchObject({ filename: 'programare.ics' });
    expect(m.text).toContain('Actul de identitate');
    expect(m.text).toContain('http://portal.test/p/x');
    expect(m.subject).toContain('P-0001');
  });

  it('formula de adresare și contactul vin din setările primăriei (textul e curățat în HTML)', () => {
    const m = appointmentReminderMessage({
      ...p,
      hoursBefore: 24,
      bring: [],
      manageUrl: 'http://portal.test/p/x',
      greeting: 'Stimată doamnă <b>Ana</b>,',
      contact: '0256 000 000',
    });
    expect(m.text).toContain('Stimată doamnă <b>Ana</b>,');
    expect(m.html).not.toContain('<b>Ana</b>');
    expect(m.text).toContain('0256 000 000');
    expect(m.subject).toBe(
      'Reamintire: programarea ta la Primăria Test, marți, 17 noiembrie 2026, ora 09:30',
    );
  });

  it('anularea de către primărie arată motivul; mutarea atașează noul calendar', () => {
    const cancelled = appointmentChangedMessage({
      ...p,
      change: 'cancelled_by_staff',
      message: 'Ghișeul e închis.',
      newUrl: 'http://portal.test/test/programari',
    });
    expect(cancelled.text).toContain('Ghișeul e închis.');
    expect(cancelled.attachments).toBeUndefined();
    const moved = appointmentChangedMessage({
      ...p,
      change: 'rescheduled',
      newUrl: 'http://portal.test/p/x',
      ics: buildIcs({ ...base, sequence: 1 }),
    });
    expect(moved.attachments?.[0]?.contentType).toContain('method=PUBLISH');
  });
});
