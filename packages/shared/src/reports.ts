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

/**
 * Pe ce cale a venit sesizarea: din portal (online) sau primită de funcționar și introdusă în panou
 * (telefon, ghișeu, hârtie, email).
 */
export const REPORT_CHANNELS = ['online', 'phone', 'counter', 'paper', 'email'] as const;
export type ReportChannel = (typeof REPORT_CHANNELS)[number];
/** Căile pe care le alege funcționarul (fără „online”). */
export const STAFF_REPORT_CHANNELS = ['phone', 'counter', 'paper', 'email'] as const;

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

/**
 * Tranzițiile permise (docs/BRIEF.md, secțiunea 5). Orice altă schimbare de status e refuzată.
 * - Nouă → Validată / Alocată (validare și alocare dintr-un pas) / Respinsă / Redirecționată
 * - Validată → Alocată / Respinsă / Redirecționată
 * - Alocată → În lucru / Alocată (realocare) / Rezolvată
 * - În lucru → Rezolvată / Alocată (realocare)
 * - Rezolvată → Închisă / În lucru (redeschidere)
 * - Respinsă, Redirecționată → Închisă
 */
export const REPORT_TRANSITIONS: Readonly<Record<ReportStatus, readonly ReportStatus[]>> = {
  new: ['validated', 'assigned', 'rejected', 'redirected'],
  validated: ['assigned', 'rejected', 'redirected'],
  assigned: ['in_progress', 'assigned', 'resolved'],
  in_progress: ['resolved', 'assigned'],
  resolved: ['closed', 'in_progress'],
  rejected: ['closed'],
  redirected: ['closed'],
  closed: [],
};

export function canTransition(from: ReportStatus, to: ReportStatus): boolean {
  return REPORT_TRANSITIONS[from].includes(to);
}

/** Statusuri în care termenul nu mai curge. */
export const CLOSED_REPORT_STATUSES = ['resolved', 'rejected', 'redirected', 'closed'] as const;

/** Limite pentru textele operatorului. */
export const ACTION_LIMITS = {
  titleMaxLength: 120,
  publicNoteMaxLength: 2000,
  internalNoteMaxLength: 2000,
  redirectToMaxLength: 200,
} as const;

/** Numărul de înregistrare în formatul registraturilor: „Nr. 12345 / 21.10.2026”. */
export function formatRegistration(number: number, isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `Nr. ${number} / ${d}.${m}.${y}`;
}
