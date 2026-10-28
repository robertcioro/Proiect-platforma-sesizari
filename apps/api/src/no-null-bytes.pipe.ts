import { BadRequestException, Injectable, type PipeTransform } from '@nestjs/common';

/**
 * Refuză orice text care conține caracterul „nul” (U+0000), în adresă, în parametri sau în
 * corpul cererii. Baza de date nu îl poate salva (ar da o eroare internă), iar oamenii nu îl
 * scriu niciodată: apare doar în încercări de atac. Se aplică tuturor rutelor, înaintea validării.
 */
@Injectable()
export class NoNullBytesPipe implements PipeTransform {
  transform(value: unknown): unknown {
    if (hasNullByte(value, 0)) {
      throw new BadRequestException({
        code: 'invalid_characters',
        message: 'Textul conține caractere nepermise.',
      });
    }
    return value;
  }
}

function hasNullByte(value: unknown, depth: number): boolean {
  if (typeof value === 'string') return value.includes('\u0000');
  // Fișierele încărcate (Buffer) se verifică separat, după conținut.
  if (depth > 50 || value === null || typeof value !== 'object' || Buffer.isBuffer(value)) {
    return false;
  }
  if (Array.isArray(value)) return value.some((v) => hasNullByte(v, depth + 1));
  return Object.entries(value).some(([k, v]) => k.includes('\u0000') || hasNullByte(v, depth + 1));
}
