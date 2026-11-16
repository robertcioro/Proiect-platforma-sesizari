import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, count, eq, gt, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import type { PublicInstitution } from '../public/public.service.js';
import { CONFIG, DB } from '../tokens.js';
import { fail } from './appointment-booking.js';
import { parseWaitlistToken } from './appointment-link.js';
import { AppointmentMailer, type InstitutionRef } from './appointment-mailer.js';
import { availability, MAX_DAYS_AHEAD } from './availability.js';
import { toLocal } from './slots.js';

const { appointmentWaitlist: waitlist, appointmentServices } = schema;

/** Cât ține o înscriere și câte poate avea același email (pe toate serviciile). */
export const WAITLIST_DAYS = 30;
export const MAX_WAITLIST_PER_EMAIL = 5;
/** Înscrierea neconfirmată se șterge după o zi (cât e valabil linkul). */
const PENDING_MS = 24 * 3_600_000;
/** Aceeași înscriere neconfirmată: emailul nu se retrimite mai des (anti-spam). */
const RESEND_MS = 10 * 60_000;

const LINK_INVALID = () =>
  fail(404, 'link_invalid', 'Linkul nu mai este valabil. Te poți înscrie din nou.');

/** Prima oră liberă a serviciului, pe toată perioada în care se poate programa (sau null). */
export async function firstFreeSlot(
  tx: Tx,
  institutionId: string,
  serviceId: string,
  now: Date,
): Promise<Date | null> {
  const days = await availability(
    tx,
    institutionId,
    serviceId,
    toLocal(now).day,
    MAX_DAYS_AHEAD + 1,
    now,
  );
  for (const d of days ?? []) if (d.slots[0]) return d.slots[0].startsAt;
  return null;
}

/**
 * Lista de așteptare: „Anunță-mă dacă se eliberează o oră mai devreme”. Înscrierea se confirmă din
 * email; lucrarea automată trimite un singur email când apare o oră liberă mai devreme decât prima
 * oră liberă din momentul înscrierii, apoi înscrierea se șterge. Răspunsul la înscriere e mereu
 * același (nu dezvăluie dacă adresa era deja înscrisă).
 */
@Injectable()
export class AppointmentWaitlistService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly mailer: AppointmentMailer,
  ) {}

  async join(inst: PublicInstitution, serviceId: string, rawEmail: string, ip: string | null) {
    const email = rawEmail.trim().toLowerCase();
    const now = new Date();
    const result = await withTenant(this.db, inst.institutionId, async (tx) => {
      const [service] = await tx
        .select({ name: appointmentServices.name })
        .from(appointmentServices)
        .where(
          and(
            eq(appointmentServices.institutionId, inst.institutionId),
            eq(appointmentServices.id, serviceId),
            eq(appointmentServices.isActive, true),
          ),
        );
      if (!service) throw fail(404, 'service_not_found', 'Serviciul nu există.');
      const mine = and(
        eq(waitlist.institutionId, inst.institutionId),
        sql`lower(${waitlist.email}) = ${email}`,
        gt(waitlist.expiresAt, now),
      );
      const [existing] = await tx
        .select()
        .from(waitlist)
        .where(and(mine, eq(waitlist.serviceId, serviceId)))
        .for('update');
      // Deja confirmat sau email trimis de curând: nimic de făcut.
      if (existing?.confirmedAt) return null;
      if (existing && now.getTime() - existing.createdAt.getTime() < RESEND_MS) return null;
      if (!existing) {
        const [{ n }] = (await tx.select({ n: count() }).from(waitlist).where(mine)) as [
          { n: number },
        ];
        if (n >= MAX_WAITLIST_PER_EMAIL) return null;
      }
      const values = {
        firstFreeAt: await firstFreeSlot(tx, inst.institutionId, serviceId, now),
        confirmedAt: null,
        expiresAt: new Date(now.getTime() + WAITLIST_DAYS * 86_400_000),
        createdAt: now,
      };
      // O înscriere expirată a aceleiași adrese (încă neștearsă de lucrarea automată) se refolosește.
      const [stale] = existing
        ? [existing]
        : await tx
            .select({ id: waitlist.id })
            .from(waitlist)
            .where(
              and(
                eq(waitlist.institutionId, inst.institutionId),
                eq(waitlist.serviceId, serviceId),
                sql`lower(${waitlist.email}) = ${email}`,
              ),
            );
      const [entry] = stale
        ? await tx.update(waitlist).set(values).where(eq(waitlist.id, stale.id)).returning()
        : await tx
            .insert(waitlist)
            .values({ institutionId: inst.institutionId, serviceId, email, ...values })
            .returning();
      await writeAudit(tx, {
        institutionId: inst.institutionId,
        action: 'appointment_waitlist.joined',
        entityType: 'appointment_waitlist',
        entityId: entry!.id,
        metadata: { serviceId },
        ipAddress: ip,
      });
      return { entry: entry!, service: service.name };
    });
    if (result) {
      await this.mailer.sendWaitlistConfirm(inst, result.entry, result.service, WAITLIST_DAYS);
    }
    return { ok: true, days: WAITLIST_DAYS };
  }

  /** Clicul pe „Confirmă” (un buton pe pagină, apoi POST). Repetarea nu schimbă nimic. */
  async confirm(inst: PublicInstitution, token: string, ip: string | null) {
    const link = parseWaitlistToken(token, 'confirm', this.config.appointmentKey);
    if (!link || link.institutionId !== inst.institutionId) throw LINK_INVALID();
    const now = new Date();
    return withTenant(this.db, inst.institutionId, async (tx) => {
      const [row] = await tx
        .select({ entry: waitlist, service: appointmentServices.name })
        .from(waitlist)
        .innerJoin(appointmentServices, eq(appointmentServices.id, waitlist.serviceId))
        .where(and(eq(waitlist.institutionId, inst.institutionId), eq(waitlist.id, link.entryId)))
        .for('update', { of: waitlist });
      if (!row || row.entry.expiresAt <= now) throw LINK_INVALID();
      if (!row.entry.confirmedAt) {
        await tx.update(waitlist).set({ confirmedAt: now }).where(eq(waitlist.id, row.entry.id));
        await writeAudit(tx, {
          institutionId: inst.institutionId,
          action: 'appointment_waitlist.confirmed',
          entityType: 'appointment_waitlist',
          entityId: row.entry.id,
          ipAddress: ip,
        });
      }
      return {
        service: row.service,
        serviceId: row.entry.serviceId,
        firstFreeAt: row.entry.firstFreeAt,
        expiresAt: row.entry.expiresAt,
      };
    });
  }

  /** „Nu mai vreau să fiu anunțat”: înscrierea se șterge. Repetarea nu schimbă nimic. */
  async leave(inst: PublicInstitution, token: string, ip: string | null) {
    const link = parseWaitlistToken(token, 'leave', this.config.appointmentKey);
    if (!link || link.institutionId !== inst.institutionId) throw LINK_INVALID();
    await withTenant(this.db, inst.institutionId, async (tx) => {
      const deleted = await tx
        .delete(waitlist)
        .where(and(eq(waitlist.institutionId, inst.institutionId), eq(waitlist.id, link.entryId)))
        .returning({ id: waitlist.id });
      if (deleted.length) {
        await writeAudit(tx, {
          institutionId: inst.institutionId,
          action: 'appointment_waitlist.left',
          entityType: 'appointment_waitlist',
          entityId: link.entryId,
          ipAddress: ip,
        });
      }
    });
    return { ok: true };
  }

  /**
   * Lucrarea automată (în tranzacția ei): șterge înscrierile expirate sau neconfirmate la timp și
   * „rezervă” (șterge) înscrierile care trebuie anunțate, ca să nu primească nimeni de două ori.
   * Emailurile pleacă după tranzacție, cu `sendDue`.
   */
  async claimDue(tx: Tx, institutionId: string, now: Date) {
    await tx
      .delete(waitlist)
      .where(
        and(
          eq(waitlist.institutionId, institutionId),
          or(
            lte(waitlist.expiresAt, now),
            and(
              isNull(waitlist.confirmedAt),
              lt(waitlist.createdAt, new Date(now.getTime() - PENDING_MS)),
            ),
          ),
        ),
      );
    const services = await tx
      .selectDistinct({ id: appointmentServices.id, name: appointmentServices.name })
      .from(waitlist)
      .innerJoin(appointmentServices, eq(appointmentServices.id, waitlist.serviceId))
      .where(
        and(
          eq(waitlist.institutionId, institutionId),
          isNotNull(waitlist.confirmedAt),
          eq(appointmentServices.isActive, true),
        ),
      );
    const due: Array<{
      entry: { id: string; email: string };
      service: { id: string; name: string };
      startsAt: Date;
    }> = [];
    for (const service of services) {
      const first = await firstFreeSlot(tx, institutionId, service.id, now);
      if (!first) continue;
      const claimed = await tx
        .delete(waitlist)
        .where(
          and(
            eq(waitlist.institutionId, institutionId),
            eq(waitlist.serviceId, service.id),
            isNotNull(waitlist.confirmedAt),
            or(isNull(waitlist.firstFreeAt), gt(waitlist.firstFreeAt, first)),
          ),
        )
        .returning({ id: waitlist.id, email: waitlist.email });
      if (!claimed.length) continue;
      await writeAudit(tx, {
        institutionId,
        action: 'appointment_waitlist.notified',
        entityType: 'appointment_service',
        entityId: service.id,
        metadata: { count: claimed.length, startsAt: first.toISOString() },
      });
      for (const entry of claimed) due.push({ entry, service, startsAt: first });
    }
    return due;
  }

  async sendDue(inst: InstitutionRef, due: Awaited<ReturnType<typeof this.claimDue>>) {
    let sent = 0;
    for (const d of due) {
      if (await this.mailer.sendWaitlistOpen(inst, d.entry, d.service, d.startsAt)) sent++;
    }
    return sent;
  }
}
