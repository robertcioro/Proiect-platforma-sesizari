import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, asc, count, eq, gt, inArray, sql } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import type { PublicInstitution } from '../public/public.service.js';
import { CONFIG, DB } from '../tokens.js';
import {
  expireHolds,
  fail,
  freeDesks,
  moveAppointment,
  placeOnDesk,
  type AppointmentRow as Row,
} from './appointment-booking.js';
import { parseAppointmentToken } from './appointment-link.js';
import { AppointmentMailer, deskLocation, deskOf, HOLD_MINUTES } from './appointment-mailer.js';
import { loadAppointmentSettings, loadRetentionDays } from './appointment-settings.js';
import { availability, HOLDING_STATUSES, MAX_DAYS_AHEAD } from './availability.js';
import { addDays, toLocal } from './slots.js';

const { appointments, appointmentServices, appointmentDesks, appointmentCounters } = schema;

export { HOLD_MINUTES };
/** Limitele pe email (specificația, secțiunea 4). */
export const MAX_ACTIVE_PER_EMAIL = 3;

export interface BookingInput {
  serviceId: string;
  startsAt: Date;
  name: string;
  email: string;
  phone?: string | null;
  note?: string | null;
}

const LINK_INVALID = () =>
  fail(404, 'link_invalid', 'Linkul nu mai este valabil. Verifică ultimul email primit.');

/**
 * Programările făcute de cetățeni, fără cont: rezervare (ora ținută 30 de minute), confirmare din
 * email, anulare și mutare prin linkul din email. Linkurile sunt criptate; starea din bază decide.
 */
@Injectable()
export class AppointmentsPublicService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly mailer: AppointmentMailer,
  ) {}

  /** Serviciile active care au cel puțin un ghișeu activ, plus cât păstrăm datele (informare). */
  services(inst: PublicInstitution) {
    return withTenant(this.db, inst.institutionId, async (tx) => {
      const rows = await tx
        .selectDistinct({
          id: appointmentServices.id,
          name: appointmentServices.name,
          description: appointmentServices.description,
          durationMinutes: appointmentServices.durationMinutes,
          bring: appointmentServices.bring,
          requiresApproval: appointmentServices.requiresApproval,
          position: appointmentServices.position,
        })
        .from(appointmentServices)
        .innerJoin(
          schema.appointmentServiceDesks,
          eq(schema.appointmentServiceDesks.serviceId, appointmentServices.id),
        )
        .innerJoin(appointmentDesks, eq(appointmentDesks.id, schema.appointmentServiceDesks.deskId))
        .where(
          and(
            eq(appointmentServices.institutionId, inst.institutionId),
            eq(appointmentServices.isActive, true),
            eq(appointmentDesks.isActive, true),
          ),
        )
        .orderBy(asc(appointmentServices.position), asc(appointmentServices.name));
      // „position” e doar pentru ordine (Postgres o cere în listă la DISTINCT).
      const services = rows.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        durationMinutes: s.durationMinutes,
        bring: s.bring,
        requiresApproval: s.requiresApproval,
      }));
      return { services, retentionDays: await loadRetentionDays(tx, inst.institutionId) };
    });
  }

  /** Orele libere (fără ghișee: cetățeanul vede doar ora). */
  async slots(inst: PublicInstitution, serviceId: string, from: string | undefined, days: number) {
    const today = toLocal(new Date()).day;
    const fromDay = from && from > today ? from : today;
    if (fromDay > addDays(today, MAX_DAYS_AHEAD)) return [];
    const span = Math.min(days, MAX_DAYS_AHEAD - dayDiff(today, fromDay) + 1);
    const week = await withTenant(this.db, inst.institutionId, async (tx) => {
      await this.requireActiveService(tx, inst.institutionId, serviceId);
      return availability(tx, inst.institutionId, serviceId, fromDay, span);
    });
    return (week ?? []).map((d) => ({
      day: d.day,
      slots: d.slots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt })),
    }));
  }

  /** Rezervarea: ora e ținută 30 de minute; cetățeanul primește linkul de confirmare. */
  async book(inst: PublicInstitution, input: BookingInput, ip: string | null) {
    const email = input.email.trim().toLowerCase();
    const now = new Date();
    const row = await withTenant(this.db, inst.institutionId, async (tx) => {
      const service = await this.requireActiveService(tx, inst.institutionId, input.serviceId);
      const settings = await loadAppointmentSettings(tx, inst.institutionId);
      await expireHolds(tx, inst.institutionId, now);
      await this.checkLimits(tx, inst.institutionId, email, input.serviceId, settings.contact);

      const deskIds = await freeDesks(tx, inst.institutionId, input.serviceId, input.startsAt, now);
      const code = await this.nextCode(tx, inst.institutionId, now);
      const endsAt = new Date(input.startsAt.getTime() + service.durationMinutes * 60_000);
      const row = await placeOnDesk(tx, deskIds, (deskId) => ({
        institutionId: inst.institutionId,
        code,
        serviceId: service.id,
        deskId,
        startsAt: input.startsAt,
        endsAt,
        status: 'pending_confirm' as const,
        holdExpiresAt: new Date(now.getTime() + HOLD_MINUTES * 60_000),
        name: input.name.trim(),
        email,
        phone: input.phone?.trim() || null,
        note: input.note?.trim() || null,
      }));
      await writeAudit(tx, {
        institutionId: inst.institutionId,
        action: 'appointment.booked',
        entityType: 'appointment',
        entityId: row.id,
        metadata: { code, serviceId: service.id },
        ipAddress: ip,
      });
      return row;
    });
    await this.mailer.sendConfirm(inst, row);
    return { code: row.code, startsAt: row.startsAt, holdMinutes: HOLD_MINUTES };
  }

  /** Clicul pe „Confirmă programarea” (un buton pe pagină, apoi POST). Repetarea nu schimbă nimic. */
  async confirm(inst: PublicInstitution, token: string, ip: string | null) {
    const link = parseAppointmentToken(token, 'confirm', this.config.appointmentKey);
    if (!link || link.institutionId !== inst.institutionId) throw LINK_INVALID();
    const now = new Date();
    const result = await withTenant(this.db, inst.institutionId, async (tx) => {
      const row = await this.lockRow(tx, inst.institutionId, link.appointmentId);
      if (row.status === 'confirmed' || row.status === 'awaiting_approval') {
        return { row, changed: false };
      }
      if (row.status !== 'pending_confirm') {
        throw fail(409, 'appointment_closed', 'Programarea nu mai este activă.');
      }
      if (!row.holdExpiresAt || row.holdExpiresAt <= now) {
        await tx
          .update(appointments)
          .set({ status: 'expired', updatedAt: now })
          .where(eq(appointments.id, row.id));
        return { row: { ...row, status: 'expired' as const }, changed: true };
      }
      const [service] = await tx
        .select({ requiresApproval: appointmentServices.requiresApproval })
        .from(appointmentServices)
        .where(eq(appointmentServices.id, row.serviceId));
      const status = service?.requiresApproval ? 'awaiting_approval' : 'confirmed';
      const [updated] = await tx
        .update(appointments)
        .set({ status, confirmedAt: now, holdExpiresAt: null, updatedAt: now })
        .where(eq(appointments.id, row.id))
        .returning();
      await writeAudit(tx, {
        institutionId: inst.institutionId,
        action: 'appointment.confirmed',
        entityType: 'appointment',
        entityId: row.id,
        metadata: { code: row.code, status },
        ipAddress: ip,
      });
      return { row: updated!, changed: true };
    });

    if (result.row.status === 'expired') {
      throw fail(409, 'appointment_expired', 'Ora nu a mai fost ținută: confirmarea a întârziat.');
    }
    const manageToken = this.mailer.manageToken(inst, result.row.id);
    if (result.changed) await this.mailer.sendConfirmed(inst, result.row);
    return {
      ...(await this.view(inst, result.row)),
      manageToken,
      alreadyConfirmed: !result.changed,
    };
  }

  /** Pagina „Programarea mea” (din linkul „Mută sau anulează”). */
  async details(inst: PublicInstitution, token: string) {
    const id = this.manageLink(inst, token);
    const row = await withTenant(this.db, inst.institutionId, (tx) =>
      this.lockRow(tx, inst.institutionId, id, false),
    );
    return this.view(inst, row);
  }

  async cancel(inst: PublicInstitution, token: string, ip: string | null) {
    const id = this.manageLink(inst, token);
    const now = new Date();
    const row = await withTenant(this.db, inst.institutionId, async (tx) => {
      const row = await this.lockRow(tx, inst.institutionId, id);
      this.requireChangeable(row, now);
      const [updated] = await tx
        .update(appointments)
        .set({ status: 'cancelled_by_citizen', holdExpiresAt: null, updatedAt: now })
        .where(eq(appointments.id, row.id))
        .returning();
      await writeAudit(tx, {
        institutionId: inst.institutionId,
        action: 'appointment.cancelled_by_citizen',
        entityType: 'appointment',
        entityId: row.id,
        metadata: { code: row.code },
        ipAddress: ip,
      });
      return updated!;
    });
    await this.mailer.sendChanged(inst, row, 'cancelled_by_citizen');
    return this.view(inst, row);
  }

  async reschedule(inst: PublicInstitution, token: string, startsAt: Date, ip: string | null) {
    const id = this.manageLink(inst, token);
    const now = new Date();
    const row = await withTenant(this.db, inst.institutionId, async (tx) => {
      const row = await this.lockRow(tx, inst.institutionId, id);
      this.requireChangeable(row, now);
      if (row.startsAt.getTime() === startsAt.getTime()) return row;
      const updated = await moveAppointment(tx, row, startsAt, now);
      await writeAudit(tx, {
        institutionId: inst.institutionId,
        action: 'appointment.rescheduled_by_citizen',
        entityType: 'appointment',
        entityId: row.id,
        metadata: { code: row.code, from: row.startsAt.toISOString(), to: startsAt.toISOString() },
        ipAddress: ip,
      });
      return updated;
    });
    await this.mailer.sendChanged(inst, row, 'rescheduled');
    return this.view(inst, row);
  }

  // ---------- Ajutoare ----------

  private manageLink(inst: PublicInstitution, token: string): string {
    const link = parseAppointmentToken(token, 'manage', this.config.appointmentKey);
    if (!link || link.institutionId !== inst.institutionId) throw LINK_INVALID();
    return link.appointmentId;
  }

  /** Se poate muta sau anula: programare activă, care n-a început încă. */
  private requireChangeable(row: Row, now: Date) {
    const active = row.status === 'confirmed' || row.status === 'awaiting_approval';
    if (!active || row.startsAt <= now) {
      throw fail(409, 'appointment_closed', 'Programarea nu mai poate fi schimbată.');
    }
  }

  private async lockRow(tx: Tx, institutionId: string, id: string, forUpdate = true) {
    const q = tx
      .select()
      .from(appointments)
      .where(and(eq(appointments.institutionId, institutionId), eq(appointments.id, id)));
    const [row] = forUpdate ? await q.for('update') : await q;
    // Datele personale șterse (retenție): linkul nu mai arată nimic.
    if (!row || row.personalDataRemovedAt) throw LINK_INVALID();
    return row;
  }

  private async requireActiveService(tx: Tx, institutionId: string, serviceId: string) {
    const [service] = await tx
      .select()
      .from(appointmentServices)
      .where(
        and(
          eq(appointmentServices.institutionId, institutionId),
          eq(appointmentServices.id, serviceId),
          eq(appointmentServices.isActive, true),
        ),
      );
    if (!service) throw fail(404, 'service_not_found', 'Serviciul nu există sau nu mai e activ.');
    return service;
  }

  private async checkLimits(
    tx: Tx,
    institutionId: string,
    email: string,
    serviceId: string,
    contact: string | null,
  ) {
    const active = await tx
      .select({ serviceId: appointments.serviceId, n: count() })
      .from(appointments)
      .where(
        and(
          eq(appointments.institutionId, institutionId),
          sql`lower(${appointments.email}) = ${email}`,
          inArray(appointments.status, [...HOLDING_STATUSES]),
          gt(appointments.endsAt, sql`now()`),
        ),
      )
      .groupBy(appointments.serviceId);
    if (active.some((a) => a.serviceId === serviceId)) {
      throw fail(
        409,
        'already_booked',
        'Ai deja o programare activă pentru acest serviciu. O poți muta din emailul primit.',
        { contact },
      );
    }
    if (active.reduce((sum, a) => sum + a.n, 0) >= MAX_ACTIVE_PER_EMAIL) {
      throw fail(409, 'too_many_active', 'Ai deja prea multe programări active.', { contact });
    }
  }

  private async nextCode(tx: Tx, institutionId: string, now: Date): Promise<string> {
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

  /** Ce vede cetățeanul despre programare (fără ghișeul intern, doar numele și locul lui). */
  private async view(inst: PublicInstitution, row: Row) {
    const { service, desk, contact } = await withTenant(this.db, inst.institutionId, async (tx) => {
      const [service] = await tx
        .select()
        .from(appointmentServices)
        .where(eq(appointmentServices.id, row.serviceId));
      return {
        service: service!,
        desk: await deskOf(tx, row.deskId),
        contact: (await loadAppointmentSettings(tx, inst.institutionId)).contact,
      };
    });
    return {
      code: row.code,
      status: row.status,
      serviceId: row.serviceId,
      service: service.name,
      bring: service.bring,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      location: deskLocation(desk),
      staffMessage: row.staffMessage,
      contact,
      canChange:
        (row.status === 'confirmed' || row.status === 'awaiting_approval') &&
        row.startsAt > new Date(),
    };
  }
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
