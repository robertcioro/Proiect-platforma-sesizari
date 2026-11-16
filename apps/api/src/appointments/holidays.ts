import { addDays } from './slots.js';

/*
 * Sărbătorile legale din România (Codul muncii, art. 139): zilele fixe plus cele legate de Paștele
 * ortodox (Vinerea Mare, Paștele, Rusaliile), care se mută în fiecare an. Lista se calculează, nu
 * se ține în bază; dacă legea se schimbă, se schimbă aici.
 */

const FIXED: Array<[string, string]> = [
  ['01-01', 'Anul Nou'],
  ['01-02', 'Anul Nou (a doua zi)'],
  ['01-06', 'Boboteaza'],
  ['01-07', 'Sfântul Ioan Botezătorul'],
  ['01-24', 'Ziua Unirii Principatelor Române'],
  ['05-01', 'Ziua Muncii'],
  ['06-01', 'Ziua Copilului'],
  ['08-15', 'Adormirea Maicii Domnului'],
  ['11-30', 'Sfântul Andrei'],
  ['12-01', 'Ziua Națională'],
  ['12-25', 'Crăciunul'],
  ['12-26', 'Crăciunul (a doua zi)'],
];

/** Duminica Paștelui ortodox (calculul Meeus pentru calendarul iulian, +13 zile; 1900–2099). */
export function orthodoxEaster(year: number): string {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  const julian = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return addDays(julian, 13);
}

export interface Holiday {
  day: string;
  name: string;
}

/** Sărbătorile legale ale unui an, în ordinea datei (o zi apare o singură dată). */
export function romanianHolidays(year: number): Holiday[] {
  const easter = orthodoxEaster(year);
  const all: Holiday[] = [
    ...FIXED.map(([md, name]) => ({ day: `${year}-${md}`, name })),
    { day: addDays(easter, -2), name: 'Vinerea Mare' },
    { day: easter, name: 'Paștele' },
    { day: addDays(easter, 1), name: 'Paștele (a doua zi)' },
    { day: addDays(easter, 49), name: 'Rusaliile' },
    { day: addDays(easter, 50), name: 'Rusaliile (a doua zi)' },
  ];
  const byDay = new Map<string, Holiday>();
  for (const h of all) {
    const same = byDay.get(h.day);
    byDay.set(h.day, same ? { day: h.day, name: `${same.name}, ${h.name}` } : h);
  }
  return [...byDay.values()].sort((x, y) => x.day.localeCompare(y.day));
}

/** Sărbătorile dintre două zile (inclusiv capetele). */
export function holidaysBetween(fromDay: string, toDay: string): Holiday[] {
  const out: Holiday[] = [];
  for (let y = Number(fromDay.slice(0, 4)); y <= Number(toDay.slice(0, 4)); y++) {
    out.push(...romanianHolidays(y).filter((h) => h.day >= fromDay && h.day <= toDay));
  }
  return out;
}
