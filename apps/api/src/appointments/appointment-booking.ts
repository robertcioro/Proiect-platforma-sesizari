import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { schema, type Tx } from '@sesizo/db';
import { and, eq, lte, sql } from 'drizzle-orm';
import { availability, MAX_DAYS_AHEAD } from './availability.js';
import { addDays, toLocal } from './slots.js';

/*
 * Pașii comuni rezervării și mutării (cetățean sau personal), în tranzacția cu contextul instituției.
 */

const { appointments, appointmentCounters } = schema;

export type AppointmentRow = typeof appointments.$inferSelect;

export const fail = (status: 400 | 404 | 409, code: string, message: string, extra = {}) => {
  const body = { code, message, ...extra };
  if (status === 404) return new NotFoundException(body);
  if (status === 409) return new ConflictException(body);
  return new BadRequestException(body);
};

export const slotTaken = () =>
  fail(409, 'slot_taken', 'Ora aleasă tocmai a fost ocupată. Alege altă oră.');

/** Codul de eroare Postgres (Drizzle îl pune uneori în „cause”). */
function pgCode(e: unknown): string | undefined {
  const err = e as { code?: string; cause?: { code?: string } };
  return err.code ?? err.cause?.code;
}

/** Rezervările neconfirmate la timp se marchează „expirate” (altfel regula din bază le numără). */
export async function expireHolds(tx: Tx, institutionId: string, now: Date) {
  await tx
    .update(appointments)
    .set({ status: 'expired', updatedAt: now })
    .where(
      and(
        eq(appointments.institutionId, institutionId),
        eq(appointments.status, 'pending_confirm'),
        lte(appointments.holdExpiresAt, now),
      ),
    );
}

/** Ghișeele libere exact la ora aleasă (ora trebuie să fie una oferită). */
export async function freeDesks(
  tx: Tx,
  institutionId: string,
  serviceId: string,
  startsAt: Date,
  now: Date,
  leadMinutes?: number,
): Promise<string[]> {
  const day = toLocal(startsAt).day;
  if (day > addDays(toLocal(now).day, MAX_DAYS_AHEAD)) throw slotTaken();
  const week = await availability(tx, institutionId, serviceId, day, 1, now, leadMinutes);
  const slot = week?.[0]?.slots.find((s) => s.startsAt.getTime() === startsAt.getTime());
  if (!slot) throw slotTaken();
  return slot.deskIds;
}

/**
 * Pune programarea pe primul ghișeu liber. Două rezervări simultane: regula din bază o refuză
 * pe a doua; încercăm următorul ghișeu (fiecare încercare într-un „savepoint”).
 */
export async function placeOnDesk(
  tx: Tx,
  deskIds: string[],
  values: (deskId: string) => Partial<typeof appointments.$inferInsert>,
  existingId?: string,
): Promise<AppointmentRow> {
  for (const deskId of deskIds) {
    try {
      return await tx.transaction(async (sp) => {
        const v = values(deskId);
        const [row] = existingId
          ? await sp.update(appointments).set(v).where(eq(appointments.id, existingId)).returning()
          : await sp
              .insert(appointments)
              .values(v as typeof appointments.$inferInsert)
              .returning();
        return row!;
      });
    } catch (e) {
      if (pgCode(e) !== '23P01') throw e;
    }
  }
  throw slotTaken();
}

/** Mută o programare existentă (aceeași durată), cu reamintirile resetate. */
export async function moveAppointment(
  tx: Tx,
  row: AppointmentRow,
  startsAt: Date,
  now: Date,
  leadMinutes?: number,
): Promise<AppointmentRow> {
  await expireHolds(tx, row.institutionId, now);
  const deskIds = await freeDesks(tx, row.institutionId, row.serviceId, startsAt, now, leadMinutes);
  const endsAt = new Date(startsAt.getTime() + (row.endsAt.getTime() - row.startsAt.getTime()));
  return placeOnDesk(
    tx,
    deskIds,
    (deskId) => ({
      deskId,
      startsAt,
      endsAt,
      reminder24SentAt: null,
      reminder2SentAt: null,
      updatedAt: now,
    }),
    row.id,
  );
}

/** Numărul următor al programării, pe instituție și an: „P-2026-000214”. */
export async function nextAppointmentCode(
  tx: Tx,
  institutionId: string,
  now: Date,
): Promise<string> {
  const year = Number(toLocal(now).day.slice(0, 4));
  const [row] = await tx
    .insert(appointmentCounters)
    .values({ institutionId, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [appointmentCounters.institutionId, appointmentCounters.year],
      set: { lastNumber: sql`${appointmentCounters.lastNumber} + 1` },
    })
    .returning({ n: appointmentCounters.lastNumber });
  return `P-${year}-${String(row!.n).padStart(6, '0')}`;
}
