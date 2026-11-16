import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, asc, eq, gt, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { RequiresFeature } from '../features/feature.guard.js';
import { DB } from '../tokens.js';
import {
  expireHolds,
  fail,
  freeDesks,
  moveAppointment,
  nextAppointmentCode,
  placeOnDesk,
  type AppointmentRow,
} from './appointment-booking.js';
import {
  AppointmentMailer,
  type AppointmentChange,
  type InstitutionRef,
} from './appointment-mailer.js';
import { availability, MAX_DAYS_AHEAD } from './availability.js';
import { addDays, localToUtc, toLocal } from './slots.js';

const { appointments, appointmentServices, appointmentDesks, appointmentServiceDesks } = schema;
const { appointmentBlocks } = schema;

const RangeQuery = z.object({
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(7).default(1),
  deskId: z.uuid().optional(),
  serviceId: z.uuid().optional(),
});
const SlotsQuery = z.object({
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(14).default(7),
});
const ReportQuery = z
  .object({ from: z.iso.date().optional(), to: z.iso.date().optional() })
  .refine(
    (q) => !q.from || !q.to || (q.from <= q.to && addDays(q.from, 366) > q.to),
    'Perioada trebuie să aibă între 1 și 366 de zile.',
  );
const Message = z.string().trim().min(3).max(500);
const MessageBody = z.object({ message: Message });
const RescheduleBody = z.object({
  startsAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
  message: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    Message.optional(),
  ),
});
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(max).optional(),
  );
// Programarea făcută de funcționar (la telefon sau la ghișeu): emailul nu e obligatoriu, dar
// trebuie un mod de a da de cetățean (telefon sau email).
const CreateBody = z
  .object({
    serviceId: z.uuid(),
    startsAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
    name: z.string().trim().min(2).max(120),
    phone: optionalText(30),
    email: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.email().max(254).optional(),
    ),
    note: optionalText(500),
  })
  .refine((b) => b.phone || b.email, {
    message: 'Scrie telefonul sau emailul cetățeanului.',
    path: ['phone'],
  });
// Personalul poate programa și pe o oră apropiată (cetățenii: cel puțin o oră de acum).
const STAFF_LEAD_MINUTES = 0;
const Minute = z.number().int().min(0).max(1440);
const BlockBody = z
  .object({
    deskId: z.uuid(),
    day: z.iso.date(),
    startMinute: Minute,
    endMinute: Minute,
    reason: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().trim().max(160).optional(),
    ),
  })
  .refine((b) => b.startMinute < b.endMinute, 'Începutul trebuie să fie înainte de sfârșit.');

const SIMPLE_ACTIONS = ['check-in', 'complete', 'no-show', 'approve'] as const;
type SimpleAction = (typeof SIMPLE_ACTIONS)[number];

const NOT_FOUND = () => fail(404, 'appointment_not_found', 'Programarea nu a fost găsită.');
const BAD_STATE = () =>
  fail(409, 'invalid_transition', 'Acțiunea nu se potrivește cu starea programării.');

/** Ce servicii vede utilizatorul: adminul pe toate, operatorul doar pe ale departamentului lui. */
type Scope = { kind: 'all' } | { kind: 'department'; serviceIds: string[] } | { kind: 'none' };

/**
 * Programările pentru personal: calendarul pe zi sau pe săptămână, acțiunile (a venit, finalizat,
 * nu s-a prezentat, aprobă, respinge, anulează, mută) și intervalele blocate. Programările nu se
 * șterg. Fiecare acțiune intră în jurnal, în aceeași tranzacție.
 */
@Roles('operator', 'admin')
@RequiresFeature('appointments')
@Controller('staff/appointments')
export class AppointmentsStaffController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly mailer: AppointmentMailer,
  ) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: RangeQuery }) q: z.infer<typeof RangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Date personale: nu se păstrează în cache.
    res.setHeader('Cache-Control', 'private, no-store');
    const inst = auth.institutionId;
    const from = q.from ?? toLocal(new Date()).day;
    const start = localToUtc(from, 0) ?? new Date(`${from}T00:00:00Z`);
    const end =
      localToUtc(addDays(from, q.days), 0) ?? new Date(`${addDays(from, q.days)}T00:00:00Z`);
    return withTenant(this.db, inst, async (tx) => {
      const scope = await this.scope(tx, auth);
      const services = await tx
        .select({
          id: appointmentServices.id,
          name: appointmentServices.name,
          requiresApproval: appointmentServices.requiresApproval,
          durationMinutes: appointmentServices.durationMinutes,
          isActive: appointmentServices.isActive,
        })
        .from(appointmentServices)
        .where(and(eq(appointmentServices.institutionId, inst), this.serviceFilter(scope)))
        .orderBy(asc(appointmentServices.position), asc(appointmentServices.name));
      const serviceIds = services.map((s) => s.id);
      const desks = serviceIds.length
        ? await tx
            .selectDistinct({ id: appointmentDesks.id, name: appointmentDesks.name })
            .from(appointmentDesks)
            .innerJoin(
              appointmentServiceDesks,
              eq(appointmentServiceDesks.deskId, appointmentDesks.id),
            )
            .where(
              and(
                eq(appointmentDesks.institutionId, inst),
                inArray(appointmentServiceDesks.serviceId, serviceIds),
              ),
            )
            .orderBy(asc(appointmentDesks.name))
        : [];
      const visibleServices = q.serviceId
        ? serviceIds.filter((id) => id === q.serviceId)
        : serviceIds;
      const rows = visibleServices.length
        ? await tx
            .select()
            .from(appointments)
            .where(
              and(
                eq(appointments.institutionId, inst),
                inArray(appointments.serviceId, visibleServices),
                ne(appointments.status, 'expired'),
                lt(appointments.startsAt, end),
                gt(appointments.endsAt, start),
                ...(q.deskId ? [eq(appointments.deskId, q.deskId)] : []),
              ),
            )
            .orderBy(asc(appointments.startsAt))
        : [];
      const deskIds = desks.map((d) => d.id).filter((id) => !q.deskId || id === q.deskId);
      const blocks = deskIds.length
        ? await tx
            .select({
              id: appointmentBlocks.id,
              deskId: appointmentBlocks.deskId,
              startsAt: appointmentBlocks.startsAt,
              endsAt: appointmentBlocks.endsAt,
              reason: appointmentBlocks.reason,
            })
            .from(appointmentBlocks)
            .where(
              and(
                eq(appointmentBlocks.institutionId, inst),
                inArray(appointmentBlocks.deskId, deskIds),
                lt(appointmentBlocks.startsAt, end),
                gt(appointmentBlocks.endsAt, start),
              ),
            )
            .orderBy(asc(appointmentBlocks.startsAt))
        : [];
      const now = new Date();
      return {
        from,
        days: q.days,
        scope: scope.kind,
        services,
        desks,
        blocks,
        appointments: rows
          // Rezervările neconfirmate la timp nu mai contează (lucrarea automată le marchează).
          .filter(
            (r) => !(r.status === 'pending_confirm' && r.holdExpiresAt && r.holdExpiresAt <= now),
          )
          .map((r) => ({
            id: r.id,
            code: r.code,
            status: r.status,
            serviceId: r.serviceId,
            deskId: r.deskId,
            startsAt: r.startsAt,
            endsAt: r.endsAt,
            name: r.personalDataRemovedAt ? null : r.name,
            email: r.personalDataRemovedAt ? null : r.email,
            phone: r.personalDataRemovedAt ? null : r.phone,
            note: r.personalDataRemovedAt ? null : r.note,
            staffMessage: r.staffMessage,
            checkedInAt: r.checkedInAt,
          })),
      };
    });
  }

  /**
   * Statisticile programărilor pe o perioadă (implicit ultimele 30 de zile): pe zi și pe serviciu,
   * rata de neprezentare și, acum, cât trebuie așteptat până la prima oră liberă.
   */
  @Get('report')
  report(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: ReportQuery }) q: z.infer<typeof ReportQuery>,
  ) {
    const today = toLocal(new Date()).day;
    const to = q.to ?? (q.from && addDays(q.from, 29) < today ? addDays(q.from, 29) : today);
    const from = q.from ?? addDays(to, -29);
    const inst = auth.institutionId;
    return withTenant(this.db, inst, async (tx) => {
      const scope = await this.scope(tx, auth);
      const services = await tx
        .select({
          id: appointmentServices.id,
          name: appointmentServices.name,
          isActive: appointmentServices.isActive,
        })
        .from(appointmentServices)
        .where(and(eq(appointmentServices.institutionId, inst), this.serviceFilter(scope)))
        .orderBy(asc(appointmentServices.position), asc(appointmentServices.name));
      const ids = services.map((s) => s.id);
      const localDay = sql<string>`to_char(${appointments.startsAt} at time zone 'Europe/Bucharest', 'YYYY-MM-DD')`;
      const rows = ids.length
        ? await tx
            .select({
              serviceId: appointments.serviceId,
              day: localDay,
              status: appointments.status,
              n: sql<number>`count(*)::int`,
            })
            .from(appointments)
            .where(
              and(
                eq(appointments.institutionId, inst),
                inArray(appointments.serviceId, ids),
                // Rezervările neconfirmate (expirate sau în așteptare) nu sunt programări.
                ne(appointments.status, 'expired'),
                ne(appointments.status, 'pending_confirm'),
                sql`${localDay} between ${from} and ${to}`,
              ),
            )
            .groupBy(appointments.serviceId, localDay, appointments.status)
        : [];

      const empty = () => ({
        total: 0,
        completed: 0,
        noShow: 0,
        cancelledByCitizen: 0,
        cancelledByStaff: 0,
        upcoming: 0,
      });
      type Counts = ReturnType<typeof empty>;
      const add = (c: Counts, status: string, n: number) => {
        if (status === 'completed') c.completed += n;
        else if (status === 'no_show') c.noShow += n;
        else if (status === 'cancelled_by_citizen') c.cancelledByCitizen += n;
        else if (status === 'cancelled_by_staff') c.cancelledByStaff += n;
        else c.upcoming += n; // confirmate sau în așteptarea aprobării, încă nemarcate
        c.total += n;
      };
      // Rata de neprezentare: din programările încheiate (a venit sau nu s-a prezentat).
      const rate = (c: Counts) =>
        c.completed + c.noShow === 0
          ? null
          : Math.round((c.noShow / (c.completed + c.noShow)) * 1000) / 10;

      const totals = empty();
      const byService = new Map(services.map((s) => [s.id, empty()]));
      const byDay = new Map<string, number>();
      for (const r of rows) {
        add(totals, r.status, r.n);
        add(byService.get(r.serviceId)!, r.status, r.n);
        if (!r.status.startsWith('cancelled')) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.n);
      }
      const days: Array<{ day: string; count: number }> = [];
      for (let d = from; d <= to; d = addDays(d, 1))
        days.push({ day: d, count: byDay.get(d) ?? 0 });

      // Prima oră liberă, acum, pentru fiecare serviciu activ (în cel mult MAX_DAYS_AHEAD zile).
      const now = new Date();
      const firstFree = new Map<string, Date | null>();
      for (const s of services.filter((x) => x.isActive)) {
        let found: Date | null = null;
        for (let start = today; !found && start <= addDays(today, MAX_DAYS_AHEAD);) {
          const span = 14;
          const week = await availability(tx, inst, s.id, start, span, now);
          found = week?.flatMap((d) => d.slots)[0]?.startsAt ?? null;
          if (!week || week.length === 0) break;
          start = addDays(start, span);
        }
        firstFree.set(s.id, found);
      }
      const waits = [...firstFree.values()]
        .filter((d): d is Date => d !== null)
        .map((d) => (d.getTime() - now.getTime()) / 86_400_000);

      return {
        from,
        to,
        scope: scope.kind,
        totals: { ...totals, noShowRate: rate(totals) },
        days,
        services: services.map((s) => {
          const c = byService.get(s.id)!;
          const free = firstFree.get(s.id) ?? null;
          return {
            id: s.id,
            name: s.name,
            ...c,
            noShowRate: rate(c),
            firstFreeAt: free,
            waitDays: free
              ? Math.round(((free.getTime() - now.getTime()) / 86_400_000) * 10) / 10
              : null,
          };
        }),
        avgWaitDays: waits.length
          ? Math.round((waits.reduce((a, b) => a + b, 0) / waits.length) * 10) / 10
          : null,
      };
    });
  }

  /** Orele libere pentru mutarea unei programări (cu ghișeele, pentru personal). */
  @Get('services/:id/slots')
  slots(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: SlotsQuery }) q: z.infer<typeof SlotsQuery>,
  ) {
    const today = toLocal(new Date()).day;
    const from = q.from && q.from > today ? q.from : today;
    if (from > addDays(today, MAX_DAYS_AHEAD)) return [];
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await this.requireService(tx, auth, id);
      const week = await availability(
        tx,
        auth.institutionId,
        id,
        from,
        q.days,
        new Date(),
        STAFF_LEAD_MINUTES,
      );
      return (week ?? []).map((d) => ({
        day: d.day,
        slots: d.slots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt })),
      }));
    });
  }

  /**
   * Programarea făcută de funcționar pentru un cetățean care sună sau vine la ghișeu: confirmată
   * direct (și la serviciile cu aprobare: o face chiar primăria). Cu email: primește confirmarea
   * cu fișierul de calendar și linkul de mutare; fără email: doar telefonul, fără mesaje.
   */
  @Post()
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CreateBody }) body: z.infer<typeof CreateBody>,
    @Req() req: AuthedRequest,
  ) {
    const now = new Date();
    const inst = auth.institutionId;
    const row = await withTenant(this.db, inst, async (tx) => {
      await this.requireService(tx, auth, body.serviceId);
      const [service] = await tx
        .select({
          durationMinutes: appointmentServices.durationMinutes,
          isActive: appointmentServices.isActive,
        })
        .from(appointmentServices)
        .where(
          and(
            eq(appointmentServices.institutionId, inst),
            eq(appointmentServices.id, body.serviceId),
          ),
        );
      if (!service?.isActive) throw fail(404, 'service_not_found', 'Serviciul nu a fost găsit.');
      await expireHolds(tx, inst, now);
      const deskIds = await freeDesks(
        tx,
        inst,
        body.serviceId,
        body.startsAt,
        now,
        STAFF_LEAD_MINUTES,
      );
      const code = await nextAppointmentCode(tx, inst, now);
      const row = await placeOnDesk(tx, deskIds, (deskId) => ({
        institutionId: inst,
        code,
        serviceId: body.serviceId,
        deskId,
        startsAt: body.startsAt,
        endsAt: new Date(body.startsAt.getTime() + service.durationMinutes * 60_000),
        status: 'confirmed' as const,
        confirmedAt: now,
        name: body.name,
        email: body.email?.trim().toLowerCase() ?? null,
        phone: body.phone ?? null,
        note: body.note ?? null,
      }));
      await writeAudit(tx, {
        institutionId: inst,
        actorUserId: auth.userId,
        action: 'appointment.booked_by_staff',
        entityType: 'appointment',
        entityId: row.id,
        metadata: { code, serviceId: body.serviceId, withEmail: Boolean(row.email) },
        ipAddress: req.ip ?? null,
      });
      return row;
    });
    if (row.email) await this.mailer.sendConfirmed(await this.inst(auth), row);
    return this.out(row);
  }

  /** Anularea de către primărie: cu mesaj pentru cetățean (îl primește pe email). */
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: MessageBody }) body: z.infer<typeof MessageBody>,
    @Req() req: AuthedRequest,
  ) {
    return this.close(auth, id, body.message, req, 'cancelled_by_staff');
  }

  /** Respingerea unei cereri care așteaptă aprobarea (ex. audiențe), cu motiv. */
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: MessageBody }) body: z.infer<typeof MessageBody>,
    @Req() req: AuthedRequest,
  ) {
    return this.close(auth, id, body.message, req, 'rejected');
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  async reschedule(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: RescheduleBody }) body: z.infer<typeof RescheduleBody>,
    @Req() req: AuthedRequest,
  ) {
    const now = new Date();
    const row = await withTenant(this.db, auth.institutionId, async (tx) => {
      const row = await this.lockRow(tx, auth, id);
      const active = row.status === 'confirmed' || row.status === 'awaiting_approval';
      if (!active || row.checkedInAt) throw BAD_STATE();
      const moved = await moveAppointment(tx, row, body.startsAt, now, STAFF_LEAD_MINUTES);
      return this.update(
        tx,
        auth,
        req,
        moved,
        { staffMessage: body.message ?? null, updatedAt: now },
        'appointment.rescheduled_by_staff',
        { from: row.startsAt.toISOString(), to: body.startsAt.toISOString() },
      );
    });
    await this.mailer.sendChanged(await this.inst(auth), row, 'rescheduled', body.message ?? null);
    return this.out(row);
  }

  // Ultima: „:id/:action” s-ar potrivi și cu rutele de mai sus (Express ia prima potrivire).
  @Post(':id/:action')
  @HttpCode(200)
  async simple(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('action', { schema: z.enum(SIMPLE_ACTIONS) }) action: SimpleAction,
    @Req() req: AuthedRequest,
  ) {
    const now = new Date();
    const row = await withTenant(this.db, auth.institutionId, async (tx) => {
      const row = await this.lockRow(tx, auth, id);
      let set: Partial<typeof appointments.$inferInsert>;
      if (action === 'check-in') {
        if (row.status !== 'confirmed' || row.checkedInAt) throw BAD_STATE();
        set = { checkedInAt: now };
      } else if (action === 'complete') {
        if (row.status !== 'confirmed') throw BAD_STATE();
        set = { status: 'completed', checkedInAt: row.checkedInAt ?? now };
      } else if (action === 'no-show') {
        // Doar după ora programării și dacă nu a fost marcat că a venit.
        if (row.status !== 'confirmed' || row.checkedInAt || row.startsAt > now) throw BAD_STATE();
        set = { status: 'no_show' };
      } else {
        if (row.status !== 'awaiting_approval') throw BAD_STATE();
        set = { status: 'confirmed' };
      }
      return this.update(tx, auth, req, row, { ...set, updatedAt: now }, `appointment.${action}`);
    });
    if (action === 'approve') await this.mailer.sendConfirmed(await this.inst(auth), row);
    return this.out(row);
  }

  // ---------- Intervale blocate ----------

  /** Blochează un interval pe un ghișeu (sau ziua întreagă: 0–1440). Programările existente rămân. */
  @Post('blocks')
  @HttpCode(201)
  block(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: BlockBody }) body: z.infer<typeof BlockBody>,
    @Req() req: AuthedRequest,
  ) {
    const startsAt = localToUtc(body.day, body.startMinute);
    const endsAt =
      body.endMinute === 1440
        ? localToUtc(addDays(body.day, 1), 0)
        : localToUtc(body.day, body.endMinute);
    if (!startsAt || !endsAt) throw fail(400, 'invalid', 'Ora aleasă nu există în acea zi.');
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await this.requireDesk(tx, auth, body.deskId);
      const [row] = await tx
        .insert(appointmentBlocks)
        .values({
          institutionId: auth.institutionId,
          deskId: body.deskId,
          startsAt,
          endsAt,
          reason: body.reason ?? null,
          createdBy: auth.userId,
        })
        .returning();
      const overlapping = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.institutionId, auth.institutionId),
            eq(appointments.deskId, body.deskId),
            inArray(appointments.status, ['pending_confirm', 'awaiting_approval', 'confirmed']),
            lt(appointments.startsAt, endsAt),
            gt(appointments.endsAt, startsAt),
          ),
        );
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'appointment_block.created',
        entityType: 'appointment_config',
        entityId: row!.id,
        metadata: { deskId: body.deskId, startsAt, endsAt },
        ipAddress: req.ip ?? null,
      });
      // Programările deja făcute nu se anulează singure: personalul decide (le vede în listă).
      return { id: row!.id, startsAt, endsAt, overlapping: overlapping.length };
    });
  }

  @Delete('blocks/:id')
  @HttpCode(204)
  async unblock(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Req() req: AuthedRequest,
  ) {
    await withTenant(this.db, auth.institutionId, async (tx) => {
      const [block] = await tx
        .select()
        .from(appointmentBlocks)
        .where(
          and(
            eq(appointmentBlocks.institutionId, auth.institutionId),
            eq(appointmentBlocks.id, id),
          ),
        );
      if (!block) throw fail(404, 'block_not_found', 'Intervalul nu a fost găsit.');
      await this.requireDesk(tx, auth, block.deskId);
      await tx.delete(appointmentBlocks).where(eq(appointmentBlocks.id, id));
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'appointment_block.deleted',
        entityType: 'appointment_config',
        entityId: id,
        metadata: { deskId: block.deskId },
        ipAddress: req.ip ?? null,
      });
    });
  }

  // ---------- Ajutoare ----------

  private async close(
    auth: AuthContext,
    id: string,
    message: string,
    req: AuthedRequest,
    change: Extract<AppointmentChange, 'cancelled_by_staff' | 'rejected'>,
  ) {
    const now = new Date();
    const row = await withTenant(this.db, auth.institutionId, async (tx) => {
      const row = await this.lockRow(tx, auth, id);
      const allowed =
        change === 'rejected'
          ? row.status === 'awaiting_approval'
          : ['pending_confirm', 'awaiting_approval', 'confirmed'].includes(row.status) &&
            !row.checkedInAt;
      if (!allowed) throw BAD_STATE();
      return this.update(
        tx,
        auth,
        req,
        row,
        {
          status: 'cancelled_by_staff',
          staffMessage: message,
          holdExpiresAt: null,
          updatedAt: now,
        },
        change === 'rejected' ? 'appointment.rejected' : 'appointment.cancelled_by_staff',
      );
    });
    await this.mailer.sendChanged(await this.inst(auth), row, change, message);
    return this.out(row);
  }

  private async update(
    tx: Tx,
    auth: AuthContext,
    req: AuthedRequest,
    row: AppointmentRow,
    set: Partial<typeof appointments.$inferInsert>,
    action: string,
    metadata: Record<string, unknown> = {},
  ): Promise<AppointmentRow> {
    const [updated] = await tx
      .update(appointments)
      .set(set)
      .where(and(eq(appointments.institutionId, auth.institutionId), eq(appointments.id, row.id)))
      .returning();
    await writeAudit(tx, {
      institutionId: auth.institutionId,
      actorUserId: auth.userId,
      action,
      entityType: 'appointment',
      entityId: row.id,
      metadata: { code: row.code, ...metadata },
      ipAddress: req.ip ?? null,
    });
    return updated!;
  }

  private async scope(tx: Tx, auth: AuthContext): Promise<Scope> {
    if (auth.role === 'admin') return { kind: 'all' };
    const [user] = await tx
      .select({ departmentId: schema.users.departmentId })
      .from(schema.users)
      .where(
        and(eq(schema.users.institutionId, auth.institutionId), eq(schema.users.id, auth.userId)),
      );
    if (!user?.departmentId) return { kind: 'none' };
    const services = await tx
      .select({ id: appointmentServices.id })
      .from(appointmentServices)
      .where(
        and(
          eq(appointmentServices.institutionId, auth.institutionId),
          eq(appointmentServices.departmentId, user.departmentId),
        ),
      );
    return { kind: 'department', serviceIds: services.map((s) => s.id) };
  }

  private serviceFilter(scope: Scope): SQL | undefined {
    if (scope.kind === 'all') return undefined;
    const ids = scope.kind === 'department' ? scope.serviceIds : [];
    // Fără servicii: nicio potrivire (id-ul gol nu există).
    return inArray(
      appointmentServices.id,
      ids.length ? ids : ['00000000-0000-0000-0000-000000000000'],
    );
  }

  private async requireService(tx: Tx, auth: AuthContext, serviceId: string) {
    const scope = await this.scope(tx, auth);
    const [service] = await tx
      .select({ id: appointmentServices.id })
      .from(appointmentServices)
      .where(
        and(
          eq(appointmentServices.institutionId, auth.institutionId),
          eq(appointmentServices.id, serviceId),
          this.serviceFilter(scope),
        ),
      );
    if (!service) throw fail(404, 'service_not_found', 'Serviciul nu a fost găsit.');
  }

  /** Ghișeul trebuie să servească cel puțin un serviciu din departamentul operatorului. */
  private async requireDesk(tx: Tx, auth: AuthContext, deskId: string) {
    const scope = await this.scope(tx, auth);
    const [desk] = await tx
      .select({ id: appointmentDesks.id })
      .from(appointmentDesks)
      .leftJoin(appointmentServiceDesks, eq(appointmentServiceDesks.deskId, appointmentDesks.id))
      .leftJoin(appointmentServices, eq(appointmentServices.id, appointmentServiceDesks.serviceId))
      .where(
        and(
          eq(appointmentDesks.institutionId, auth.institutionId),
          eq(appointmentDesks.id, deskId),
          ...(scope.kind === 'all' ? [] : [this.serviceFilter(scope)!]),
        ),
      )
      .limit(1);
    if (!desk) throw fail(404, 'desk_not_found', 'Ghișeul nu a fost găsit.');
  }

  /** Programarea, blocată pentru modificare; a altui departament = „nu există” (404). */
  private async lockRow(tx: Tx, auth: AuthContext, id: string): Promise<AppointmentRow> {
    const [row] = await tx
      .select()
      .from(appointments)
      .where(and(eq(appointments.institutionId, auth.institutionId), eq(appointments.id, id)))
      .for('update');
    if (!row) throw NOT_FOUND();
    const scope = await this.scope(tx, auth);
    if (scope.kind === 'none') throw NOT_FOUND();
    if (scope.kind === 'department' && !scope.serviceIds.includes(row.serviceId)) throw NOT_FOUND();
    return row;
  }

  private async inst(auth: AuthContext): Promise<InstitutionRef> {
    const [row] = await withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({ slug: schema.institutions.slug, name: schema.institutions.name })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, auth.institutionId)),
    );
    return { institutionId: auth.institutionId, slug: row!.slug, name: row!.name };
  }

  private out(r: AppointmentRow) {
    return {
      id: r.id,
      code: r.code,
      status: r.status,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      deskId: r.deskId,
      staffMessage: r.staffMessage,
      checkedInAt: r.checkedInAt,
    };
  }
}
