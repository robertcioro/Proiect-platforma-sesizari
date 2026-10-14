// Ultima primărie aleasă, ținută doar în browserul cetățeanului (fără cont, fără server).
const KEY = 'sesizo:last-institution';

export interface Remembered {
  slug: string;
  name: string;
}

export function readRemembered(): Remembered | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Remembered>;
    return typeof v.slug === 'string' && typeof v.name === 'string'
      ? { slug: v.slug, name: v.name }
      : null;
  } catch {
    // Navigare privată sau stocare blocată: pur și simplu nu ținem minte.
    return null;
  }
}

export function writeRemembered(value: Remembered): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // ignorat
  }
}

/** Căutare fără diacritice și fără litere mari: „timisoara” găsește „Timișoara”. */
export function normalizeForSearch(text: string): string {
  // NFD separă literele de semnele diacritice (\p{M}), pe care apoi le eliminăm.
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
