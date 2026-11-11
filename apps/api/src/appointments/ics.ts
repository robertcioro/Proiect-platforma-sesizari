/*
 * Fișierul de calendar (.ics, standardul iCalendar RFC 5545) atașat emailului de confirmare:
 * „Adaugă în calendar” pe telefon sau pe calculator. Orele sunt scrise în UTC (fără fus orar
 * de definit), iar textul e „curățat” după regulile standardului.
 */

/** Textul unui câmp: backslash, punct și virgulă, virgulă și rând nou se scriu cu „\”. */
function escapeText(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** 2026-11-17T07:30:00.000Z → 20261117T073000Z */
function utc(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** Rândurile mai lungi de 75 de octeți se împart (continuarea începe cu un spațiu). */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  for (const ch of line) {
    if (Buffer.byteLength(current + ch, 'utf8') > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export interface IcsEvent {
  /** Identificator stabil (același la reprogramare: calendarul actualizează evenimentul). */
  uid: string;
  /** Crește la fiecare modificare (reprogramare, anulare). */
  sequence: number;
  start: Date;
  end: Date;
  summary: string;
  location?: string | null;
  description?: string | null;
  /** Programare anulată: calendarul o șterge. */
  cancelled?: boolean;
  /** Numele produsului, pentru câmpul PRODID. */
  product: string;
  now?: Date;
}

export function buildIcs(e: IcsEvent): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${escapeText(e.product)}//Programari//RO`,
    'CALSCALE:GREGORIAN',
    `METHOD:${e.cancelled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${e.uid}`,
    `SEQUENCE:${e.sequence}`,
    `DTSTAMP:${utc(e.now ?? new Date())}`,
    `DTSTART:${utc(e.start)}`,
    `DTEND:${utc(e.end)}`,
    `SUMMARY:${escapeText(e.summary)}`,
    ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
    ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
    `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    // Reamintire și în calendarul telefonului, cu o oră înainte.
    ...(e.cancelled
      ? []
      : [
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          'DESCRIPTION:Programare',
          'TRIGGER:-PT1H',
          'END:VALARM',
        ]),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
