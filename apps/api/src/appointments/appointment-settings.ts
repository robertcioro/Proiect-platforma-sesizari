import { schema, type Tx } from '@sesizo/db';
import { eq } from 'drizzle-orm';
import type { MessageCustomization } from '../mail/emails.js';

/** Setările programărilor ale instituției (în institutions.settings.appointments). */
export interface AppointmentSettings extends MessageCustomization {
  greeting: string | null;
  contact: string | null;
}

export function readAppointmentSettings(settings: unknown): AppointmentSettings {
  const a =
    ((settings ?? {}) as { appointments?: Partial<AppointmentSettings> }).appointments ?? {};
  return { greeting: a.greeting ?? null, contact: a.contact ?? null };
}

/** După câte zile de la data programării se șterg datele personale (setat de primărie). */
export const DEFAULT_RETENTION_DAYS = 90;
export const RETENTION_DAYS_MIN = 30;
export const RETENTION_DAYS_MAX = 365;

export function readRetentionDays(settings: unknown): number {
  const days = Number(
    ((settings ?? {}) as { appointments?: { retentionDays?: unknown } }).appointments
      ?.retentionDays,
  );
  return Number.isInteger(days) && days >= RETENTION_DAYS_MIN && days <= RETENTION_DAYS_MAX
    ? days
    : DEFAULT_RETENTION_DAYS;
}

export async function loadRetentionDays(tx: Tx, institutionId: string): Promise<number> {
  const [row] = await tx
    .select({ settings: schema.institutions.settings })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  return readRetentionDays(row?.settings);
}

export async function loadAppointmentSettings(
  tx: Tx,
  institutionId: string,
): Promise<AppointmentSettings> {
  const [row] = await tx
    .select({ settings: schema.institutions.settings })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  return readAppointmentSettings(row?.settings);
}

/** Ghișeele se închid singure în sărbătorile legale (implicit da). */
export function readHolidaysClosed(settings: unknown): boolean {
  return (
    ((settings ?? {}) as { appointments?: { holidaysClosed?: unknown } }).appointments
      ?.holidaysClosed !== false
  );
}
