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
