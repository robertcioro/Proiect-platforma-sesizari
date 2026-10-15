import type { ReportStatus } from '@sesizo/shared';
import type { StatusTone } from '@sesizo/ui';

const TZ = 'Europe/Bucharest';
const DAY = 86_400_000;

/**
 * Titlul afișat: cel pus de operator; altfel începutul descrierii; altfel categoria.
 */
export function reportTitle(
  description: string | null,
  categoryName: string,
  title?: string | null,
): string {
  if (title?.trim()) return title.trim();
  const firstLine = description?.split('\n')[0]?.trim();
  if (!firstLine) return categoryName;
  return firstLine.length > 70 ? `${firstLine.slice(0, 67).trimEnd()}…` : firstLine;
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('ro-RO', {
    timeZone: TZ,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** „acum 12 minute”, „ieri”, „acum 3 zile”. */
export function relativeTime(iso: string, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat('ro', { numeric: 'auto' });
  const diffSec = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  return rtf.format(Math.round(diffSec / 86_400), 'day');
}

/**
 * Zile până la termen (pozitiv, rotunjit în sus: 4 zile și 23 h → 5 zile)
 * sau zile întregi trecute de la termen (negativ: depășit cu 1 zi și 3 h → -1).
 */
export function daysUntil(iso: string, now = Date.now()): number {
  const diff = new Date(iso).getTime() - now;
  return diff >= 0 ? Math.ceil(diff / DAY) : -Math.floor(-diff / DAY);
}

/** Culoarea etichetei de status (din token-urile de design). */
export function statusTone(status: ReportStatus): StatusTone {
  switch (status) {
    case 'resolved':
    case 'closed':
      return 'resolved';
    case 'rejected':
    case 'redirected':
      return 'rejected';
    default:
      return status;
  }
}

/** Navigare spre loc: deschide aplicația de hărți a telefonului (Google Maps / Apple Maps). */
export function navigationUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}
