import { describe, expect, it } from 'vitest';
import { holidaysBetween, orthodoxEaster, romanianHolidays } from '../src/appointments/holidays.js';
import { computeSlots, type SlotInput } from '../src/appointments/slots.js';

const hm = (h: number, m = 0) => h * 60 + m;

describe('sărbătorile legale', () => {
  it('Paștele ortodox în anii cunoscuți', () => {
    expect(orthodoxEaster(2024)).toBe('2024-05-05');
    expect(orthodoxEaster(2025)).toBe('2025-04-20');
    expect(orthodoxEaster(2026)).toBe('2026-04-12');
    expect(orthodoxEaster(2027)).toBe('2027-05-02');
    expect(orthodoxEaster(2028)).toBe('2028-04-16');
  });

  it('2026: Vinerea Mare, Paștele, Rusaliile; 1 iunie (a doua zi de Rusalii) apare o dată', () => {
    const days = romanianHolidays(2026);
    const at = (day: string) => days.find((h) => h.day === day)?.name;
    expect(at('2026-04-10')).toBe('Vinerea Mare');
    expect(at('2026-04-12')).toBe('Paștele');
    expect(at('2026-04-13')).toBe('Paștele (a doua zi)');
    expect(at('2026-05-31')).toBe('Rusaliile');
    expect(at('2026-06-01')).toBe('Ziua Copilului, Rusaliile (a doua zi)');
    expect(at('2026-01-06')).toBe('Boboteaza');
    expect(at('2026-12-01')).toBe('Ziua Națională');
    // 17 sărbători, dintre care două în aceeași zi.
    expect(days).toHaveLength(16);
    expect(romanianHolidays(2025)).toHaveLength(17);
  });

  it('intervalul peste Anul Nou cuprinde ambii ani, în ordine', () => {
    expect(holidaysBetween('2026-12-20', '2027-01-03').map((h) => h.day)).toEqual([
      '2026-12-25',
      '2026-12-26',
      '2027-01-01',
      '2027-01-02',
    ]);
  });
});

describe('orele libere în sărbători', () => {
  // Marți 1 decembrie 2026 și miercuri 2 decembrie, program 09:00–10:00.
  const input = (p: Partial<SlotInput> = {}): SlotInput => ({
    durationMinutes: 30,
    deskIds: ['d1'],
    hours: [2, 3].map((weekday) => ({
      deskId: 'd1',
      weekday,
      startMinute: hm(9),
      endMinute: hm(10),
    })),
    exceptions: [],
    busy: [],
    fromDay: '2026-12-01',
    days: 2,
    now: new Date('2026-11-01T00:00:00Z'),
    holidays: new Set(['2026-12-01']),
    ...p,
  });
  const counts = (i: SlotInput) => computeSlots(i).map((d) => d.slots.length);

  it('sărbătoarea e închisă; ziua următoare, normal', () => {
    expect(counts(input())).toEqual([0, 2]);
  });

  it('„program diferit” în ziua sărbătorii o deschide (pe toată primăria sau pe un ghișeu)', () => {
    const open = {
      day: '2026-12-01',
      kind: 'hours' as const,
      startMinute: hm(9),
      endMinute: hm(9, 30),
    };
    expect(counts(input({ exceptions: [{ ...open, deskId: null }] }))).toEqual([1, 2]);
    expect(counts(input({ exceptions: [{ ...open, deskId: 'd1' }] }))).toEqual([1, 2]);
  });

  it('fără lista de sărbători (setarea oprită), ziua e lucrătoare', () => {
    expect(counts(input({ holidays: undefined }))).toEqual([2, 2]);
  });
});
