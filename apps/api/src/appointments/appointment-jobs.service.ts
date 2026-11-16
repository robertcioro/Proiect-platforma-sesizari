import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import { readFeatures } from '../features/features.service.js';
import { DB } from '../tokens.js';
import { expireHolds, type AppointmentRow } from './appointment-booking.js';
import { AppointmentMailer } from './appointment-mailer.js';
import { anonymizeOldAppointments } from './appointment-privacy.js';
import { loadRetentionDays } from './appointment-settings.js';
import { AppointmentWaitlistService } from './appointment-waitlist.js';

const { appointments } = schema;
const HOUR = 3_600_000;

/**
 * Lucrările automate ale programărilor (la câteva minute, pentru fiecare instituție):
 * rezervările neconfirmate la timp devin „expirate”, iar programările confirmate primesc
 * reamintirile cu 24 și cu 2 ore înainte, fiecare o singură dată. Datele personale se șterg după
 * perioada aleasă de primărie (și când funcția e oprită: datele vechi nu rămân uitate). Cei de pe
 * lista de așteptare sunt anunțați când apare o oră mai devreme.
 */
@Injectable()
export class AppointmentJobsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly mailer: AppointmentMailer,
    private readonly waitlist: AppointmentWaitlistService,
  ) {}

  async run(
    institutionId: string,
    now = new Date(),
  ): Promise<{ expired: number; reminders: number; anonymized: number; waitlist: number }> {
    let anonymized = 0;
    const due = await withTenant(this.db, institutionId, async (tx) => {
      const days = await loadRetentionDays(tx, institutionId);
      anonymized = await anonymizeOldAppointments(tx, institutionId, days, now);
      if (!(await readFeatures(tx, institutionId)).appointments) return null;
      const expired = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(appointments)
        .where(
          and(
            eq(appointments.institutionId, institutionId),
            eq(appointments.status, 'pending_confirm'),
            lte(appointments.holdExpiresAt, now),
          ),
        );
      await expireHolds(tx, institutionId, now);
      const [inst] = await tx
        .select({ slug: schema.institutions.slug, name: schema.institutions.name })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, institutionId));
      // Reamintirea e „rezervată” (marcată trimisă) în aceeași tranzacție: două servere sau două
      // rulări suprapuse nu o pot trimite de două ori. Dacă emailul eșuează, Notifier îl retrimite.
      const claim = (hours: 24 | 2) =>
        tx
          .update(appointments)
          .set(hours === 24 ? { reminder24SentAt: now } : { reminder2SentAt: now })
          .where(
            and(
              eq(appointments.institutionId, institutionId),
              eq(appointments.status, 'confirmed'),
              isNull(appointments.personalDataRemovedAt),
              isNull(hours === 24 ? appointments.reminder24SentAt : appointments.reminder2SentAt),
              // În fereastra reamintirii (24 h: până cu 2 ore înainte; 2 h: până la început).
              gt(appointments.startsAt, new Date(now.getTime() + (hours === 24 ? 2 * HOUR : 0))),
              lte(appointments.startsAt, new Date(now.getTime() + hours * HOUR)),
              // Fără reamintire dacă tocmai a primit confirmarea (sau mutarea) pentru aceeași oră:
              // programarea a fost făcută sau schimbată deja în fereastra reamintirii.
              sql`greatest(${appointments.confirmedAt}, ${appointments.updatedAt}) <= ${appointments.startsAt} - make_interval(hours => ${hours})`,
            ),
          )
          .returning();
      return {
        inst: { institutionId, slug: inst!.slug, name: inst!.name },
        expired: expired[0]?.n ?? 0,
        day: await claim(24),
        soon: await claim(2),
        // Lista de așteptare: după expirări, ca orele eliberate de ele să conteze.
        waitlist: await this.waitlist.claimDue(tx, institutionId, now),
      };
    });
    if (!due) return { expired: 0, reminders: 0, anonymized, waitlist: 0 };

    let reminders = 0;
    const send = async (rows: AppointmentRow[], hours: 24 | 2) => {
      for (const row of rows) if (await this.mailer.sendReminder(due.inst, row, hours)) reminders++;
    };
    await send(due.day, 24);
    await send(due.soon, 2);
    const waitlist = await this.waitlist.sendDue(due.inst, due.waitlist);
    return { expired: due.expired, reminders, anonymized, waitlist };
  }
}
