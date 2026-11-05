import { NotFoundException } from '@nestjs/common';
import { isInRomania, PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';

/** Apărare dublă: pe lângă @Roles, contul trebuie să fie chiar în instituția „Platformă”. */
export function requirePlatform(auth: AuthContext) {
  if (auth.role !== 'super_admin' || auth.institutionId !== PLATFORM_INSTITUTION_ID) {
    throw new NotFoundException();
  }
}

/** Numele constrângerii de unicitate încălcate (dacă e cazul). */
export function uniqueConstraint(e: unknown): string | undefined {
  const err = e as {
    code?: string;
    constraint_name?: string;
    cause?: { code?: string; constraint_name?: string };
  };
  const c = err?.cause ?? err;
  return c?.code === '23505' ? (c.constraint_name ?? 'unique') : undefined;
}

// Adrese folosite de portal pentru alte pagini (ex. contul de cetățean la /cont).
const RESERVED_SLUGS = new Set(['platforma', 'cont', 'api', 'brand', 'intra']);

/** Adresa paginii instituției (sesizo.ro/<slug>). */
export const Slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Doar litere mici fără diacritice, cifre și cratimă.')
  .max(60)
  .refine((s) => !RESERVED_SLUGS.has(s), 'Adresă rezervată.');

/** Centrul hărții instituției. */
export const MapCenterBody = z
  .object({
    lat: z.number(),
    lng: z.number(),
    zoom: z.number().int().min(5).max(18),
  })
  .refine((m) => isInRomania(m.lat, m.lng), 'Centrul hărții trebuie să fie în România.');
