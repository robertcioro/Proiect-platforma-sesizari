import { describe, expect, it } from 'vitest';
import {
  computeSlots,
  localToUtc,
  toLocal,
  weekdayOf,
  type SlotInput,
  type WeeklyHours,
} from '../src/appointments/slots.js';

const D1 = 'desk-1';
const D2 = 'desk-2';
const hm = (h: number, m = 0) => h * 60 + m;

/** Program de luni până vineri, 08:30–12:00 și 13:00–15:30, pentru ghișeele date. */
function weekdays(deskIds: string[]): WeeklyHours[] {
  return deskIds.flatMap((deskId) =>
    [1, 2, 3, 4, 5].flatMap((weekday) => [
      { deskId, weekday, startMinute: hm(8, 30), endMinute: hm(12) },
      { deskId, weekday, startMinute: hm(13), endMinute: hm(15, 30) },
    ]),
  );
}

function input(p: Partial<SlotInput> = {}): SlotInput {
  return {
    durationMinutes: 30,
    deskIds: [D1],
    hours: weekdays([D1]),
    exceptions: [],
    busy: [],
    fromDay: '2026-11-16', // luni
    days: 1,
    now: new Date('2026-11-01T00:00:00Z'),
    ...p,
  };
}
const times = (slots: Array<{ startsAt: Date }>) =>
  slots.map((s) => {
    const m = toLocal(s.startsAt).minute;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  });

describe('ora României', () => {
  it('iarna e UTC+2, vara UTC+3', () => {
    expect(localToUtc('2026-11-16', hm(9))!.toISOString()).toBe('2026-11-16T07:00:00.000Z');
    expect(localToUtc('2026-07-15', hm(9))!.toISOString()).toBe('2026-07-15T06:00:00.000Z');
  });

  it('trecerea la ora de vară (29 martie 2026): 03:30 nu există', () => {
    expect(localToUtc('2026-03-29', hm(3, 30))).toBeNull();
    expect(localToUtc('2026-03-29', hm(2, 30))!.toISOString()).toBe('2026-03-29T00:30:00.000Z');
    expect(localToUtc('2026-03-29', hm(4, 30))!.toISOString()).toBe('2026-03-29T01:30:00.000Z');
  });

  it('trecerea la ora de iarnă (25 octombrie 2026): 03:30 apare de două ori, se ia prima', () => {
    expect(localToUtc('2026-10-25', hm(3, 30))!.toISOString()).toBe('2026-10-25T00:30:00.000Z');
  });

  it('ziua săptămânii: 1 = luni … 7 = duminică', () => {
    expect(weekdayOf('2026-11-16')).toBe(1);
    expect(weekdayOf('2026-11-22')).toBe(7);
  });
});

describe('orele libere', () => {
  it('programul cu pauză: orele se împart după durata serviciului, fără pauza de prânz', () => {
    const [d] = computeSlots(input());
    expect(times(d!.slots)).toEqual([
      '08:30',
      '09:00',
      '09:30',
      '10:00',
      '10:30',
      '11:00',
      '11:30',
      '13:00',
      '13:30',
      '14:00',
      '14:30',
      '15:00',
    ]);
  });

  it('o oră ocupată nu mai apare; cu două ghișee, ora rămâne liberă pe celălalt', () => {
    const busy = [
      {
        deskId: D1,
        startsAt: localToUtc('2026-11-16', hm(9))!,
        endsAt: localToUtc('2026-11-16', hm(9, 30))!,
      },
    ];
    const [one] = computeSlots(input({ busy }));
    expect(times(one!.slots)).not.toContain('09:00');
    const [two] = computeSlots(input({ busy, deskIds: [D1, D2], hours: weekdays([D1, D2]) }));
    const nine = two!.slots.find((s) => toLocal(s.startsAt).minute === hm(9))!;
    expect(nine.deskIds).toEqual([D2]);
    expect(two!.slots.find((s) => toLocal(s.startsAt).minute === hm(8, 30))!.deskIds).toEqual([
      D1,
      D2,
    ]);
  });

  it('o programare care se suprapune parțial blochează ambele ore atinse', () => {
    const busy = [
      {
        deskId: D1,
        startsAt: localToUtc('2026-11-16', hm(9, 15))!,
        endsAt: localToUtc('2026-11-16', hm(9, 45))!,
      },
    ];
    const [d] = computeSlots(input({ busy }));
    expect(times(d!.slots)).not.toContain('09:00');
    expect(times(d!.slots)).not.toContain('09:30');
  });

  it('excepții: închis toată ziua; program scurt; concediul unui ghișeu', () => {
    const closed = computeSlots(
      input({
        exceptions: [
          { deskId: null, day: '2026-11-16', kind: 'closed', startMinute: null, endMinute: null },
        ],
      }),
    );
    expect(closed[0]!.slots).toEqual([]);
    const short = computeSlots(
      input({
        exceptions: [
          {
            deskId: null,
            day: '2026-11-16',
            kind: 'hours',
            startMinute: hm(8, 30),
            endMinute: hm(10),
          },
        ],
      }),
    );
    expect(times(short[0]!.slots)).toEqual(['08:30', '09:00', '09:30']);
    const leave = computeSlots(
      input({
        deskIds: [D1, D2],
        hours: weekdays([D1, D2]),
        exceptions: [
          { deskId: D2, day: '2026-11-16', kind: 'closed', startMinute: null, endMinute: null },
        ],
      }),
    );
    expect(leave[0]!.slots.every((s) => s.deskIds.join() === D1)).toBe(true);
  });

  it('sâmbăta și duminica (fără program): nicio oră', () => {
    const days = computeSlots(input({ fromDay: '2026-11-21', days: 2 }));
    expect(days.map((d) => d.slots.length)).toEqual([0, 0]);
  });

  it('nu se oferă ore din trecut sau prea apropiate (cel puțin o oră de acum)', () => {
    const now = localToUtc('2026-11-16', hm(10, 10))!;
    const [d] = computeSlots(input({ now }));
    expect(times(d!.slots)[0]).toBe('11:30');
  });

  it('ziua trecerii la ora de vară: ora 03:xx lipsește, celelalte apar o singură dată', () => {
    const hours = [{ deskId: D1, weekday: 7, startMinute: hm(1), endMinute: hm(6) }];
    const [d] = computeSlots(
      input({ hours, fromDay: '2026-03-29', now: new Date('2026-03-01T00:00:00Z') }),
    );
    expect(times(d!.slots)).toEqual([
      '01:00',
      '01:30',
      '02:00',
      '02:30',
      '04:00',
      '04:30',
      '05:00',
      '05:30',
    ]);
  });

  it('ziua trecerii la ora de iarnă: fiecare oră apare o singură dată, fără dubluri', () => {
    const hours = [{ deskId: D1, weekday: 7, startMinute: hm(1), endMinute: hm(6) }];
    const [d] = computeSlots(
      input({ hours, fromDay: '2026-10-25', now: new Date('2026-10-01T00:00:00Z') }),
    );
    const t = times(d!.slots);
    expect(new Set(t).size).toBe(t.length);
    expect(t).toContain('03:00');
    // Intervalele au exact durata serviciului (cele care ar trece peste schimbare nu apar).
    expect(d!.slots.every((s) => s.endsAt.getTime() - s.startsAt.getTime() === 30 * 60_000)).toBe(
      true,
    );
  });
});
