import { randomInt } from 'node:crypto';

// Fără caractere ușor de confundat (0/O, 1/I/L) – codul poate fi dictat la telefon.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Cod scurt de sesizare, ex. „K7P2-9XQM”. */
export function newReportCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
