import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import {
  appointmentAwaitingApprovalMessage,
  appointmentChangedMessage,
  appointmentConfirmedMessage,
  appointmentConfirmMessage,
  appointmentReminderMessage,
  waitlistConfirmMessage,
  waitlistOpenMessage,
  type AppointmentEmailBase,
} from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import type { AppointmentRow } from './appointment-booking.js';
import { loadAppointmentSettings } from './appointment-settings.js';
import {
  appointmentConfirmUrl,
  appointmentManageUrl,
  makeAppointmentToken,
  makeWaitlistToken,
  waitlistUrl,
} from './appointment-link.js';
import { buildIcs } from './ics.js';

/** Ce trebuie știut despre instituție pentru emailuri și linkuri. */
export interface InstitutionRef {
  institutionId: string;
  slug: string;
  name: string;
}

export type AppointmentChange =
  'cancelled_by_citizen' | 'cancelled_by_staff' | 'rejected' | 'rescheduled';

export const HOLD_MINUTES = 30;

export const deskLocation = (desk: { name: string; location: string | null }) =>
  desk.location ? `${desk.name}, ${desk.location}` : desk.name;

export async function deskOf(tx: Tx, deskId: string) {
  const [desk] = await tx
    .select({ name: schema.appointmentDesks.name, location: schema.appointmentDesks.location })
    .from(schema.appointmentDesks)
    .where(eq(schema.appointmentDesks.id, deskId));
  return desk!;
}

/**
 * Emailurile programărilor (doar tranzacționale), cu linkurile criptate și fișierul de calendar.
 * Aceleași pentru acțiunile cetățeanului și ale personalului.
 */
@Injectable()
export class AppointmentMailer {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  manageToken(inst: InstitutionRef, appointmentId: string) {
    return makeAppointmentToken(
      { kind: 'manage', institutionId: inst.institutionId, appointmentId },
      this.config.appointmentKey,
    );
  }

  async sendConfirm(inst: InstitutionRef, row: AppointmentRow) {
    if (!row.email) return;
    const { service, base } = await this.context(inst, row);
    const token = makeAppointmentToken(
      { kind: 'confirm', institutionId: inst.institutionId, appointmentId: row.id },
      this.config.appointmentKey,
    );
    await this.send(
      inst,
      'appointment_confirm',
      `appointment:${row.id}:confirm`,
      appointmentConfirmMessage({
        ...base,
        service: service.name,
        confirmUrl: appointmentConfirmUrl(this.config.publicBaseUrl, inst.slug, token),
        minutes: HOLD_MINUTES,
      }),
    );
  }

  /** După confirmarea emailului (sau după aprobarea primăriei). */
  async sendConfirmed(inst: InstitutionRef, row: AppointmentRow) {
    if (!row.email) return;
    const { service, base } = await this.context(inst, row);
    const manageUrl = appointmentManageUrl(
      this.config.publicBaseUrl,
      inst.slug,
      this.manageToken(inst, row.id),
    );
    const awaiting = row.status === 'awaiting_approval';
    await this.send(
      inst,
      awaiting ? 'appointment_awaiting' : 'appointment_confirmed',
      `appointment:${row.id}:${row.status}`,
      awaiting
        ? appointmentAwaitingApprovalMessage({ ...base, manageUrl })
        : appointmentConfirmedMessage({
            ...base,
            bring: service.bring,
            manageUrl,
            ics: this.ics(inst, row, service.name, base.location),
          }),
    );
  }

  async sendChanged(
    inst: InstitutionRef,
    row: AppointmentRow,
    change: AppointmentChange,
    message: string | null = null,
  ) {
    if (!row.email) return;
    const { service, base } = await this.context(inst, row);
    const cancelled = change !== 'rescheduled';
    const newUrl = cancelled
      ? `${this.config.publicBaseUrl}/${inst.slug}/programari`
      : appointmentManageUrl(this.config.publicBaseUrl, inst.slug, this.manageToken(inst, row.id));
    await this.send(
      inst,
      `appointment_${change}`,
      `appointment:${row.id}:${change}:${Date.now()}`,
      appointmentChangedMessage({
        ...base,
        change,
        message,
        newUrl,
        // La respingere nu exista încă în calendar (aștepta aprobarea): fără fișier.
        ...(change === 'rejected'
          ? {}
          : { ics: this.ics(inst, row, service.name, base.location, cancelled) }),
      }),
    );
  }

  /**
   * Reamintirea cu 24 sau 2 ore înainte. Cheia de unicitate conține și ora programării: după o
   * mutare, reamintirile pleacă din nou (pentru noua oră), dar niciodată de două ori.
   */
  async sendReminder(inst: InstitutionRef, row: AppointmentRow, hoursBefore: 24 | 2) {
    if (!row.email) return false;
    const { service, base } = await this.context(inst, row);
    return this.notifier.send(
      {
        institutionId: inst.institutionId,
        reportId: null,
        kind: `appointment_reminder${hoursBefore}`,
        dedupeKey: `appointment:${row.id}:reminder${hoursBefore}:${row.startsAt.toISOString()}`,
      },
      appointmentReminderMessage({
        ...base,
        hoursBefore,
        bring: service.bring,
        manageUrl: appointmentManageUrl(
          this.config.publicBaseUrl,
          inst.slug,
          this.manageToken(inst, row.id),
        ),
      }),
    );
  }

  /** Lista de așteptare: confirmarea înscrierii (cu linkul de renunțare). */
  async sendWaitlistConfirm(
    inst: InstitutionRef,
    entry: { id: string; email: string; firstFreeAt: Date | null; createdAt: Date },
    service: string,
    days: number,
  ) {
    const url = (kind: 'confirm' | 'leave') =>
      waitlistUrl(
        this.config.publicBaseUrl,
        inst.slug,
        kind,
        makeWaitlistToken(kind, inst.institutionId, entry.id, this.config.appointmentKey),
      );
    await this.send(
      inst,
      'appointment_waitlist_confirm',
      `waitlist:${entry.id}:confirm:${entry.createdAt.getTime()}`,
      waitlistConfirmMessage({
        to: entry.email,
        institution: inst.name,
        product: this.config.productName,
        service,
        confirmUrl: url('confirm'),
        leaveUrl: url('leave'),
        firstFreeAt: entry.firstFreeAt,
        days,
      }),
    );
  }

  /** Lista de așteptare: s-a eliberat o oră mai devreme (o singură dată pe înscriere). */
  async sendWaitlistOpen(
    inst: InstitutionRef,
    entry: { id: string; email: string },
    service: { id: string; name: string },
    startsAt: Date,
  ) {
    return this.notifier.send(
      {
        institutionId: inst.institutionId,
        reportId: null,
        kind: 'appointment_waitlist_open',
        dedupeKey: `waitlist:${entry.id}:open`,
      },
      waitlistOpenMessage({
        to: entry.email,
        institution: inst.name,
        product: this.config.productName,
        service: service.name,
        startsAt,
        bookUrl: `${this.config.publicBaseUrl}/${inst.slug}/programari?serviciu=${service.id}`,
      }),
    );
  }

  private async send(
    inst: InstitutionRef,
    kind: string,
    dedupeKey: string,
    message: ReturnType<typeof appointmentConfirmMessage>,
  ) {
    await this.notifier.send(
      { institutionId: inst.institutionId, reportId: null, kind, dedupeKey },
      message,
    );
  }

  private async context(inst: InstitutionRef, row: AppointmentRow) {
    const { service, desk, settings } = await withTenant(
      this.db,
      inst.institutionId,
      async (tx) => {
        const [service] = await tx
          .select()
          .from(schema.appointmentServices)
          .where(eq(schema.appointmentServices.id, row.serviceId));
        return {
          service: service!,
          desk: await deskOf(tx, row.deskId),
          settings: await loadAppointmentSettings(tx, inst.institutionId),
        };
      },
    );
    const base: AppointmentEmailBase = {
      to: row.email!,
      name: row.name ?? '',
      institution: inst.name,
      product: this.config.productName,
      code: row.code,
      service: service.name,
      startsAt: row.startsAt,
      location: deskLocation(desk),
      greeting: settings.greeting,
      contact: settings.contact,
    };
    return { service, base };
  }

  private ics(
    inst: InstitutionRef,
    row: AppointmentRow,
    service: string,
    where: string,
    cancelled = false,
  ) {
    return buildIcs({
      uid: `${row.id}@${new URL(this.config.publicBaseUrl).hostname}`,
      // Crește la fiecare schimbare (secunde de la 1970: mereu mai mare decât înainte).
      sequence: Math.floor(Date.now() / 1000),
      start: row.startsAt,
      end: row.endsAt,
      summary: `${service} – ${inst.name}`,
      location: where,
      description: `Programarea ${row.code}`,
      cancelled,
      product: this.config.productName,
    });
  }
}
