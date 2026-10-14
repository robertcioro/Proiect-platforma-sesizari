/**
 * Ciclul de viață al unei sesizări (docs/BRIEF.md, secțiunea 5):
 * Nouă → Validată → Alocată → În lucru → Rezolvată (sau Respinsă / Redirecționată) → Închisă.
 * Tranzițiile permise se adaugă la Pasul 2.
 */
export const REPORT_STATUSES = [
  'new',
  'validated',
  'assigned',
  'in_progress',
  'resolved',
  'rejected',
  'redirected',
  'closed',
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** Pozele unei sesizări: de la cetățean, sau „înainte”/„după” de la echipa de intervenție. */
export const ATTACHMENT_KINDS = ['citizen', 'before', 'after'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/** Limite comune pentru formular (validate și pe server). */
export const REPORT_LIMITS = {
  descriptionMaxLength: 2000,
  photoMaxBytes: 10 * 1024 * 1024,
} as const;

/** Zona acceptată pentru coordonate: România, cu o mică margine. */
export const ROMANIA_BOUNDS = {
  minLat: 43.5,
  maxLat: 48.4,
  minLng: 20.2,
  maxLng: 29.8,
} as const;

export function isInRomania(lat: number, lng: number): boolean {
  return (
    lat >= ROMANIA_BOUNDS.minLat &&
    lat <= ROMANIA_BOUNDS.maxLat &&
    lng >= ROMANIA_BOUNDS.minLng &&
    lng <= ROMANIA_BOUNDS.maxLng
  );
}
