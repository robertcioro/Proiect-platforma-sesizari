/*
 * Calculul orelor libere pentru programări. Totul se socotește în ora României (Europe/Bucharest):
 * programul ghișeelor e scris în minute de la miezul nopții, iar orele rezultate se transformă în
 * momente exacte (UTC). În ziua trecerii la ora de vară, ora 03:xx nu există (nu se oferă); în ziua
 * trecerii la ora de iarnă, ora 03:xx apare de două ori (se oferă o singură dată, prima).
 * Funcțiile de aici nu citesc baza de date: primesc datele și întorc rezultatul (ușor de testat).
 */

export const TZ = 'Europe/Bucharest';

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Data și minutul din zi, în ora României, pentru un moment exact. */
export function toLocal(d: Date): { day: string; minute: number } {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

/** Diferența (minute) dintre ora României și UTC, la un moment dat (+120 iarna, +180 vara). */
function offsetAt(ms: number): number {
  const { day, minute } = toLocal(new Date(ms));
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const asUtc = Date.UTC(y, m - 1, d, 0, minute);
  return Math.round((asUtc - Math.floor(ms / 60_000) * 60_000) / 60_000);
}

/**
 * Momentul exact pentru o zi și un minut din ora României; null dacă ora nu există (sare la ora
 * de vară). Dacă ora apare de două ori (ora de iarnă), întoarce prima apariție.
 */
export function localToUtc(day: string, minute: number): Date | null {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const naive = Date.UTC(y, m - 1, d, 0, minute);
  // Încercăm ambele decalaje posibile; păstrăm cele care dau înapoi exact ora cerută.
  const candidates = [
    ...new Set([offsetAt(naive - 3 * 3_600_000), offsetAt(naive + 3 * 3_600_000)]),
  ]
    .map((off) => naive - off * 60_000)
    .filter((ms) => {
      const back = toLocal(new Date(ms));
      return back.day === day && back.minute === minute;
    })
    .sort((a, b) => a - b);
  return candidates.length ? new Date(candidates[0]!) : null;
}

/** Ziua săptămânii pentru o dată: 1 = luni … 7 = duminică. */
export function weekdayOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}

/** Ziua următoare (AAAA-LL-ZZ). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export interface WeeklyHours {
  deskId: string;
  weekday: number;
  startMinute: number;
  endMinute: number;
}
export interface DayException {
  /** null = toată instituția. */
  deskId: string | null;
  day: string;
  kind: 'closed' | 'hours';
  startMinute: number | null;
  endMinute: number | null;
}
export interface Busy {
  deskId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface SlotInput {
  durationMinutes: number;
  /** Ghișeele unde se face serviciul (active). */
  deskIds: string[];
  hours: WeeklyHours[];
  exceptions: DayException[];
  /** Programări care țin ora și intervale blocate de personal. */
  busy: Busy[];
  /** Prima zi (ora României) și câte zile. */
  fromDay: string;
  days: number;
  now: Date;
  /** Cel mai devreme se poate programa la atâtea minute de acum. */
  leadMinutes?: number;
  /** Sărbătorile legale în care ghișeele sunt închise (dacă nu au „program diferit” în ziua aceea). */
  holidays?: ReadonlySet<string>;
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
  /** Ghișeele libere la ora asta (cel puțin unul). */
  deskIds: string[];
}

/** Intervalele de lucru ale unui ghișeu într-o zi (minute), după program și excepții. */
export function workIntervals(
  deskId: string,
  day: string,
  hours: WeeklyHours[],
  exceptions: DayException[],
  holidays: ReadonlySet<string> = new Set(),
): Array<[number, number]> {
  const forDay = exceptions.filter(
    (e) => e.day === day && (e.deskId === null || e.deskId === deskId),
  );
  // „Închis” câștigă (sărbătoare pe toată instituția sau concediul ghișeului).
  if (forDay.some((e) => e.kind === 'closed')) return [];
  const special =
    forDay.find((e) => e.kind === 'hours' && e.deskId === deskId) ??
    forDay.find((e) => e.kind === 'hours');
  if (special) return [[special.startMinute!, special.endMinute!]];
  if (holidays.has(day)) return [];
  const w = weekdayOf(day);
  return hours
    .filter((h) => h.deskId === deskId && h.weekday === w)
    .map((h) => [h.startMinute, h.endMinute] as [number, number])
    .sort((a, b) => a[0] - b[0]);
}

/** Orele libere, zi cu zi. Fiecare oră apare o singură dată, cu ghișeele libere atunci. */
export function computeSlots(input: SlotInput): Array<{ day: string; slots: Slot[] }> {
  const dur = input.durationMinutes;
  const earliest = input.now.getTime() + (input.leadMinutes ?? 60) * 60_000;
  const out: Array<{ day: string; slots: Slot[] }> = [];
  for (let i = 0; i < input.days; i++) {
    const day = addDays(input.fromDay, i);
    const byStart = new Map<number, Slot>();
    for (const deskId of input.deskIds) {
      const busy = input.busy.filter((b) => b.deskId === deskId);
      for (const [from, to] of workIntervals(
        deskId,
        day,
        input.hours,
        input.exceptions,
        input.holidays,
      )) {
        for (let m = from; m + dur <= to; m += dur) {
          const start = localToUtc(day, m);
          // Ora nu există (trecerea la ora de vară): nu se oferă.
          if (!start) continue;
          // Sfârșitul e mereu exact „început + durată” (și în zilele cu schimbarea orei); trebuie
          // să cadă tot în ziua și în intervalul de lucru.
          const end = new Date(start.getTime() + dur * 60_000);
          const endLocal = toLocal(end);
          if (endLocal.day !== day || endLocal.minute > to) continue;
          if (start.getTime() < earliest) continue;
          const taken = busy.some(
            (b) => b.startsAt.getTime() < end.getTime() && start.getTime() < b.endsAt.getTime(),
          );
          if (taken) continue;
          const key = start.getTime();
          const slot = byStart.get(key) ?? { startsAt: start, endsAt: end, deskIds: [] };
          slot.deskIds.push(deskId);
          byStart.set(key, slot);
        }
      }
    }
    out.push({
      day,
      slots: [...byStart.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
    });
  }
  return out;
}
