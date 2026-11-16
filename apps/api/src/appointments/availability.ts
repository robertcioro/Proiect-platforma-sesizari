import { schema, type Tx } from '@sesizo/db';
import { and, eq, gt, inArray, lt } from 'drizzle-orm';
import { readHolidaysClosed } from './appointment-settings.js';
import { holidaysBetween } from './holidays.js';
import { addDays, computeSlots, localToUtc, type Slot } from './slots.js';

const {
  appointmentServices,
  appointmentDesks,
  appointmentServiceDesks,
  appointmentHours,
  appointmentExceptions,
  appointmentBlocks,
  appointments,
} = schema;

/** Statusurile care țin ora (aceleași ca regula din baza de date). */
export const HOLDING_STATUSES = ['pending_confirm', 'awaiting_approval', 'confirmed'] as const;

/** Cât de departe în viitor se poate face o programare. */
export const MAX_DAYS_AHEAD = 60;

/**
 * Orele libere ale unui serviciu, în tranzacția dată (cu context de instituție). Rezervările
 * neconfirmate la timp nu mai țin ora (chiar dacă lucrarea automată nu le-a marcat încă „expirate”).
 */
export async function availability(
  tx: Tx,
  institutionId: string,
  serviceId: string,
  fromDay: string,
  days: number,
  now = new Date(),
  /** Cel mai devreme peste atâtea minute (cetățenii: o oră; personalul: oricând de acum). */
  leadMinutes?: number,
): Promise<Array<{ day: string; slots: Slot[] }> | null> {
  const [service] = await tx
    .select({
      durationMinutes: appointmentServices.durationMinutes,
      isActive: appointmentServices.isActive,
    })
    .from(appointmentServices)
    .where(
      and(
        eq(appointmentServices.id, serviceId),
        eq(appointmentServices.institutionId, institutionId),
      ),
    );
  if (!service) return null;

  const desks = await tx
    .select({ id: appointmentDesks.id })
    .from(appointmentServiceDesks)
    .innerJoin(appointmentDesks, eq(appointmentDesks.id, appointmentServiceDesks.deskId))
    .where(
      and(
        eq(appointmentServiceDesks.institutionId, institutionId),
        eq(appointmentServiceDesks.serviceId, serviceId),
        eq(appointmentDesks.isActive, true),
      ),
    );
  const deskIds = desks.map((d) => d.id);
  if (deskIds.length === 0) return [];

  const rangeStart = localToUtc(fromDay, 0) ?? new Date(`${fromDay}T00:00:00Z`);
  const rangeEnd =
    localToUtc(addDays(fromDay, days), 0) ?? new Date(`${addDays(fromDay, days)}T00:00:00Z`);
  const [hours, exceptions, blocks, taken, institution] = await Promise.all([
    tx
      .select({
        deskId: appointmentHours.deskId,
        weekday: appointmentHours.weekday,
        startMinute: appointmentHours.startMinute,
        endMinute: appointmentHours.endMinute,
      })
      .from(appointmentHours)
      .where(
        and(
          eq(appointmentHours.institutionId, institutionId),
          inArray(appointmentHours.deskId, deskIds),
        ),
      ),
    tx
      .select({
        deskId: appointmentExceptions.deskId,
        day: appointmentExceptions.day,
        kind: appointmentExceptions.kind,
        startMinute: appointmentExceptions.startMinute,
        endMinute: appointmentExceptions.endMinute,
      })
      .from(appointmentExceptions)
      .where(eq(appointmentExceptions.institutionId, institutionId)),
    tx
      .select({
        deskId: appointmentBlocks.deskId,
        startsAt: appointmentBlocks.startsAt,
        endsAt: appointmentBlocks.endsAt,
      })
      .from(appointmentBlocks)
      .where(
        and(
          eq(appointmentBlocks.institutionId, institutionId),
          inArray(appointmentBlocks.deskId, deskIds),
          lt(appointmentBlocks.startsAt, rangeEnd),
          gt(appointmentBlocks.endsAt, rangeStart),
        ),
      ),
    tx
      .select({
        deskId: appointments.deskId,
        startsAt: appointments.startsAt,
        endsAt: appointments.endsAt,
        status: appointments.status,
        holdExpiresAt: appointments.holdExpiresAt,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.institutionId, institutionId),
          inArray(appointments.deskId, deskIds),
          inArray(appointments.status, [...HOLDING_STATUSES]),
          lt(appointments.startsAt, rangeEnd),
          gt(appointments.endsAt, rangeStart),
        ),
      ),
    tx
      .select({ settings: schema.institutions.settings })
      .from(schema.institutions)
      .where(eq(schema.institutions.id, institutionId)),
  ]);
  const holidays = readHolidaysClosed(institution[0]?.settings)
    ? new Set(holidaysBetween(fromDay, addDays(fromDay, days - 1)).map((h) => h.day))
    : undefined;
  const busy = [
    ...blocks,
    ...taken.filter(
      (a) => !(a.status === 'pending_confirm' && a.holdExpiresAt && a.holdExpiresAt <= now),
    ),
  ];
  return computeSlots({
    durationMinutes: service.durationMinutes,
    deskIds,
    hours,
    exceptions,
    busy,
    fromDay,
    days,
    now,
    holidays,
    leadMinutes,
  });
}
