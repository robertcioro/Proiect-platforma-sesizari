import { schema, type Tx } from '@sesizo/db';
import { and, asc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { HOLDING_STATUSES } from './availability.js';

/*
 * Datele personale din programări: doar nume, email, telefon, nota cetățeanului și mesajul
 * primăriei. Programarea rămâne (anonimă), pentru evidența și rapoartele instituției.
 */

const { appointments, appointmentServices } = schema;

const removed = (now: Date) => ({
  name: null,
  email: null,
  phone: null,
  note: null,
  staffMessage: null,
  personalDataRemovedAt: now,
  updatedAt: now,
});

/** Ștergerea automată: la `retentionDays` zile după data programării. Întoarce câte. */
export async function anonymizeOldAppointments(
  tx: Tx,
  institutionId: string,
  retentionDays: number,
  now: Date,
): Promise<number> {
  const rows = await tx
    .update(appointments)
    .set(removed(now))
    .where(
      and(
        eq(appointments.institutionId, institutionId),
        isNull(appointments.personalDataRemovedAt),
        lt(appointments.endsAt, new Date(now.getTime() - retentionDays * 86_400_000)),
      ),
    )
    .returning({ id: appointments.id });
  return rows.length;
}

const byEmail = (institutionId: string, email: string) =>
  and(eq(appointments.institutionId, institutionId), sql`lower(${appointments.email}) = ${email}`);

/** Dreptul de acces: programările acelui email. */
export async function exportAppointments(tx: Tx, institutionId: string, email: string) {
  return tx
    .select({
      code: appointments.code,
      service: appointmentServices.name,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      status: appointments.status,
      createdAt: appointments.createdAt,
      name: appointments.name,
      phone: appointments.phone,
      note: appointments.note,
      messageFromInstitution: appointments.staffMessage,
    })
    .from(appointments)
    .innerJoin(appointmentServices, eq(appointmentServices.id, appointments.serviceId))
    .where(byEmail(institutionId, email))
    .orderBy(asc(appointments.startsAt));
}

/**
 * Dreptul la ștergere: datele personale dispar. O programare încă activă (viitoare) se anulează:
 * fără email, primăria n-ar mai putea anunța cetățeanul. Întoarce câte programări au fost atinse.
 */
export async function eraseAppointments(
  tx: Tx,
  institutionId: string,
  email: string,
  now = new Date(),
): Promise<number> {
  await tx
    .update(appointments)
    .set({ status: 'cancelled_by_staff', holdExpiresAt: null })
    .where(and(byEmail(institutionId, email), inArray(appointments.status, [...HOLDING_STATUSES])));
  const rows = await tx
    .update(appointments)
    .set(removed(now))
    .where(byEmail(institutionId, email))
    .returning({ id: appointments.id });
  return rows.length;
}
