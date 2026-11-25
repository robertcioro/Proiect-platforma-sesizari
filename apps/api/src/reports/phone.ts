/**
 * Telefonul, cum îl scrie funcționarul („0721 234 567”, „+40 721-234-567”), adus la forma
 * păstrată în bază: doar cifre, cu „+” la început dacă e cazul. Null dacă nu e un număr valid.
 */
export function normalizePhone(raw: string): string | null {
  const compact = raw.trim().replace(/[\s.()-]/g, '');
  return /^\+?[0-9]{6,15}$/.test(compact) ? compact : null;
}
