import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { RequiresFeature } from '../features/feature.guard.js';
import { DB } from '../tokens.js';
import {
  readAppointmentSettings,
  readHolidaysClosed,
  readRetentionDays,
  RETENTION_DAYS_MAX,
  RETENTION_DAYS_MIN,
} from './appointment-settings.js';
import { availability, MAX_DAYS_AHEAD } from './availability.js';
import { holidaysBetween } from './holidays.js';
import { addDays, toLocal } from './slots.js';

const {
  appointmentServices,
  appointmentDesks,
  appointmentServiceDesks,
  appointmentHours,
  appointmentExceptions,
  departments,
} = schema;

const Id = z.uuid();
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );
const Minute = z.number().int().min(0).max(1440);

// Câmpurile fără valori implicite: la modificare (PATCH), ce lipsește rămâne cum era.
const ServiceFields = z.object({
  name: z.string().trim().min(2).max(120),
  description: optionalText(200),
  durationMinutes: z.number().int().min(5).max(240).multipleOf(5),
  bring: z.array(z.string().trim().min(1).max(120)).max(10),
  departmentId: z.uuid(),
  requiresApproval: z.boolean(),
  isActive: z.boolean(),
  deskIds: z.array(z.uuid()).max(50),
});
const ServiceBody = ServiceFields.extend({
  bring: ServiceFields.shape.bring.default([]),
  requiresApproval: z.boolean().default(false),
  isActive: z.boolean().default(true),
  deskIds: ServiceFields.shape.deskIds.default([]),
});
const ServicePatch = ServiceFields.partial();

const DeskFields = z.object({
  name: z.string().trim().min(2).max(80),
  location: optionalText(160),
  isActive: z.boolean(),
});
const DeskBody = DeskFields.extend({ isActive: z.boolean().default(true) });
const DeskPatch = DeskFields.partial();

const HoursBody = z.object({
  intervals: z
    .array(
      z
        .object({ weekday: z.number().int().min(1).max(7), startMinute: Minute, endMinute: Minute })
        .refine((i) => i.startMinute < i.endMinute, 'Începutul trebuie să fie înainte de sfârșit.'),
    )
    .max(50),
});

const ExceptionBody = z
  .object({
    deskId: z.uuid().nullable().default(null),
    day: z.iso.date(),
    kind: z.enum(['closed', 'hours']),
    startMinute: Minute.nullable().default(null),
    endMinute: Minute.nullable().default(null),
    note: optionalText(120),
  })
  .refine(
    (e) =>
      e.kind === 'closed'
        ? e.startMinute === null && e.endMinute === null
        : e.startMinute !== null && e.endMinute !== null && e.startMinute < e.endMinute,
    'Pentru „program diferit” alege ora de început și de sfârșit.',
  );

const SlotsQuery = z.object({
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(31).default(7),
});

// Ce poate schimba primăria în emailurile către cetățeni (fără linkuri: textul e doar text).
const MessagesBody = z.object({
  greeting: optionalText(120),
  contact: optionalText(200),
});

const RetentionBody = z.object({
  retentionDays: z.number().int().min(RETENTION_DAYS_MIN).max(RETENTION_DAYS_MAX),
});

const HolidaysBody = z.object({ holidaysClosed: z.boolean() });

const INVALID = (message: string, code = 'invalid') => new BadRequestException({ code, message });

/**
 * Setările programărilor (doar adminul): servicii, ghișee, program săptămânal, excepții pe dată.
 * Funcția trebuie pornită de proprietarul platformei; altfel rutele nu există (404).
 */
@Roles('admin')
@RequiresFeature('appointments')
@Controller('admin/appointments')
export class AppointmentsAdminController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Tot ce trebuie pentru pagina de setări, dintr-o dată. */
  @Get('setup')
  setup(@CurrentAuth() auth: AuthContext) {
    const inst = auth.institutionId;
    return withTenant(this.db, inst, async (tx) => {
      const [services, links, desks, hours, exceptions, depts, institution] = await Promise.all([
        tx
          .select()
          .from(appointmentServices)
          .where(eq(appointmentServices.institutionId, inst))
          .orderBy(asc(appointmentServices.position), asc(appointmentServices.name)),
        tx
          .select()
          .from(appointmentServiceDesks)
          .where(eq(appointmentServiceDesks.institutionId, inst)),
        tx
          .select()
          .from(appointmentDesks)
          .where(eq(appointmentDesks.institutionId, inst))
          .orderBy(asc(appointmentDesks.name)),
        tx
          .select()
          .from(appointmentHours)
          .where(eq(appointmentHours.institutionId, inst))
          .orderBy(asc(appointmentHours.weekday), asc(appointmentHours.startMinute)),
        tx
          .select()
          .from(appointmentExceptions)
          .where(eq(appointmentExceptions.institutionId, inst))
          .orderBy(asc(appointmentExceptions.day)),
        tx
          .select({ id: departments.id, name: departments.name })
          .from(departments)
          .where(eq(departments.institutionId, inst))
          .orderBy(asc(departments.name)),
        tx
          .select({ settings: schema.institutions.settings })
          .from(schema.institutions)
          .where(eq(schema.institutions.id, inst)),
      ]);
      return {
        services: services.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          durationMinutes: s.durationMinutes,
          bring: s.bring,
          departmentId: s.departmentId,
          requiresApproval: s.requiresApproval,
          isActive: s.isActive,
          deskIds: links.filter((l) => l.serviceId === s.id).map((l) => l.deskId),
        })),
        desks: desks.map((d) => ({
          id: d.id,
          name: d.name,
          location: d.location,
          isActive: d.isActive,
        })),
        hours: hours.map((h) => ({
          deskId: h.deskId,
          weekday: h.weekday,
          startMinute: h.startMinute,
          endMinute: h.endMinute,
        })),
        exceptions: exceptions.map((e) => ({
          id: e.id,
          deskId: e.deskId,
          day: e.day,
          kind: e.kind,
          startMinute: e.startMinute,
          endMinute: e.endMinute,
          note: e.note,
        })),
        departments: depts,
        messages: readAppointmentSettings(institution[0]?.settings),
        retentionDays: readRetentionDays(institution[0]?.settings),
        holidaysClosed: readHolidaysClosed(institution[0]?.settings),
        // Sărbătorile din următorul an, ca adminul să vadă ce zile se închid singure.
        holidays: holidaysBetween(toLocal(new Date()).day, addDays(toLocal(new Date()).day, 365)),
      };
    });
  }

  /** Formula de adresare și datele de contact din emailurile către cetățeni. */
  @Put('messages')
  async updateMessages(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: MessagesBody }) body: z.infer<typeof MessagesBody>,
    @Req() req: AuthedRequest,
  ) {
    const settings = await this.saveSettings(
      auth,
      req,
      { greeting: body.greeting ?? null, contact: body.contact ?? null },
      'appointment_messages.updated',
    );
    return readAppointmentSettings(settings);
  }

  /** După câte zile de la data programării se șterg datele personale ale cetățeanului. */
  @Put('retention')
  async updateRetention(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: RetentionBody }) body: z.infer<typeof RetentionBody>,
    @Req() req: AuthedRequest,
  ) {
    const settings = await this.saveSettings(
      auth,
      req,
      { retentionDays: body.retentionDays },
      'appointment_retention.updated',
      { retentionDays: body.retentionDays },
    );
    return { retentionDays: readRetentionDays(settings) };
  }

  /** Ghișeele se închid singure în sărbătorile legale (sau nu). */
  @Put('holidays')
  async updateHolidays(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: HolidaysBody }) body: z.infer<typeof HolidaysBody>,
    @Req() req: AuthedRequest,
  ) {
    const settings = await this.saveSettings(
      auth,
      req,
      { holidaysClosed: body.holidaysClosed },
      'appointment_holidays.updated',
      { holidaysClosed: body.holidaysClosed },
    );
    return { holidaysClosed: readHolidaysClosed(settings) };
  }

  /** Salvează în institutions.settings.appointments (celelalte setări rămân neatinse). */
  private saveSettings(
    auth: AuthContext,
    req: AuthedRequest,
    values: Record<string, unknown>,
    action: string,
    metadata: Record<string, unknown> = {},
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [row] = await tx
        .select({ settings: schema.institutions.settings })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, auth.institutionId));
      const current = (row?.settings ?? {}) as Record<string, unknown>;
      const settings = {
        ...current,
        appointments: { ...((current.appointments ?? {}) as Record<string, unknown>), ...values },
      };
      await tx
        .update(schema.institutions)
        .set({ settings, updatedAt: new Date() })
        .where(eq(schema.institutions.id, auth.institutionId));
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action,
        entityType: 'appointment_config',
        entityId: auth.institutionId,
        metadata,
        ipAddress: req.ip ?? null,
      });
      return settings;
    });
  }

  // ---------- Servicii ----------

  @Post('services')
  @HttpCode(201)
  createService(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: ServiceBody }) body: z.infer<typeof ServiceBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await this.requireDepartment(tx, auth, body.departmentId);
      await this.requireDesks(tx, auth, body.deskIds);
      const [s] = await tx
        .insert(appointmentServices)
        .values({
          institutionId: auth.institutionId,
          departmentId: body.departmentId,
          name: body.name,
          description: body.description ?? null,
          durationMinutes: body.durationMinutes,
          bring: body.bring,
          requiresApproval: body.requiresApproval,
          isActive: body.isActive,
        })
        .returning({ id: appointmentServices.id });
      await this.setDesks(tx, auth, s!.id, body.deskIds);
      await this.audit(tx, auth, req, 'appointment_service.created', s!.id, { name: body.name });
      return { id: s!.id };
    });
  }

  @Patch('services/:id')
  updateService(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: ServicePatch }) body: z.infer<typeof ServicePatch>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      if (body.departmentId) await this.requireDepartment(tx, auth, body.departmentId);
      if (body.deskIds) await this.requireDesks(tx, auth, body.deskIds);
      const { deskIds, ...fields } = body;
      const updated = await tx
        .update(appointmentServices)
        .set({ ...fields, updatedAt: new Date() })
        .where(
          and(
            eq(appointmentServices.id, id),
            eq(appointmentServices.institutionId, auth.institutionId),
          ),
        )
        .returning({ id: appointmentServices.id });
      if (updated.length === 0)
        throw new NotFoundException({ code: 'not_found', message: 'Serviciul nu există.' });
      if (deskIds) await this.setDesks(tx, auth, id, deskIds);
      await this.audit(tx, auth, req, 'appointment_service.updated', id, {
        changes: Object.keys(body),
      });
      return { status: 'ok' };
    });
  }

  /** Previzualizarea orelor libere ale unui serviciu (ce vede cetățeanul). */
  @Get('services/:id/slots')
  slots(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Query({ schema: SlotsQuery }) q: z.infer<typeof SlotsQuery>,
  ) {
    const from = q.from ?? toLocal(new Date()).day;
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const days = await availability(
        tx,
        auth.institutionId,
        id,
        from,
        Math.min(q.days, MAX_DAYS_AHEAD),
      );
      if (!days)
        throw new NotFoundException({ code: 'not_found', message: 'Serviciul nu există.' });
      return days.map((d) => ({
        day: d.day,
        slots: d.slots.map((s) => ({ startsAt: s.startsAt.toISOString(), free: s.deskIds.length })),
      }));
    });
  }

  // ---------- Ghișee ----------

  @Post('desks')
  @HttpCode(201)
  createDesk(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: DeskBody }) body: z.infer<typeof DeskBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [d] = await tx
        .insert(appointmentDesks)
        .values({
          institutionId: auth.institutionId,
          name: body.name,
          location: body.location ?? null,
          isActive: body.isActive,
        })
        .returning({ id: appointmentDesks.id });
      await this.audit(tx, auth, req, 'appointment_desk.created', d!.id, { name: body.name });
      return { id: d!.id };
    });
  }

  @Patch('desks/:id')
  updateDesk(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: DeskPatch }) body: z.infer<typeof DeskPatch>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const updated = await tx
        .update(appointmentDesks)
        .set({ ...body, updatedAt: new Date() })
        .where(
          and(eq(appointmentDesks.id, id), eq(appointmentDesks.institutionId, auth.institutionId)),
        )
        .returning({ id: appointmentDesks.id });
      if (updated.length === 0)
        throw new NotFoundException({ code: 'not_found', message: 'Ghișeul nu există.' });
      await this.audit(tx, auth, req, 'appointment_desk.updated', id, {
        changes: Object.keys(body),
      });
      return { status: 'ok' };
    });
  }

  /** Programul săptămânal al unui ghișeu (înlocuiește tot programul lui). */
  @Put('desks/:id/hours')
  setHours(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: HoursBody }) body: z.infer<typeof HoursBody>,
    @Req() req: AuthedRequest,
  ) {
    // Intervalele aceleiași zile nu se pot suprapune.
    for (let w = 1; w <= 7; w++) {
      const day = body.intervals
        .filter((i) => i.weekday === w)
        .sort((a, b) => a.startMinute - b.startMinute);
      for (let i = 1; i < day.length; i++) {
        if (day[i]!.startMinute < day[i - 1]!.endMinute) {
          throw INVALID('Intervalele din aceeași zi nu se pot suprapune.', 'overlapping_hours');
        }
      }
    }
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await this.requireDesks(tx, auth, [id]);
      await tx
        .delete(appointmentHours)
        .where(
          and(
            eq(appointmentHours.institutionId, auth.institutionId),
            eq(appointmentHours.deskId, id),
          ),
        );
      if (body.intervals.length) {
        await tx
          .insert(appointmentHours)
          .values(
            body.intervals.map((i) => ({ institutionId: auth.institutionId, deskId: id, ...i })),
          );
      }
      await this.audit(tx, auth, req, 'appointment_desk.hours_set', id, {
        intervals: body.intervals.length,
      });
      return { status: 'ok' };
    });
  }

  // ---------- Excepții pe dată ----------

  @Post('exceptions')
  @HttpCode(201)
  addException(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: ExceptionBody }) body: z.infer<typeof ExceptionBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      if (body.deskId) await this.requireDesks(tx, auth, [body.deskId]);
      const [e] = await tx
        .insert(appointmentExceptions)
        .values({
          institutionId: auth.institutionId,
          deskId: body.deskId,
          day: body.day,
          kind: body.kind,
          startMinute: body.startMinute,
          endMinute: body.endMinute,
          note: body.note ?? null,
        })
        .returning({ id: appointmentExceptions.id });
      await this.audit(tx, auth, req, 'appointment_exception.created', e!.id, {
        day: body.day,
        kind: body.kind,
      });
      return { id: e!.id };
    });
  }

  @Delete('exceptions/:id')
  @HttpCode(204)
  async deleteException(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Req() req: AuthedRequest,
  ) {
    await withTenant(this.db, auth.institutionId, async (tx) => {
      const deleted = await tx
        .delete(appointmentExceptions)
        .where(
          and(
            eq(appointmentExceptions.id, id),
            eq(appointmentExceptions.institutionId, auth.institutionId),
          ),
        )
        .returning({ id: appointmentExceptions.id });
      if (deleted.length === 0)
        throw new NotFoundException({ code: 'not_found', message: 'Excepția nu există.' });
      await this.audit(tx, auth, req, 'appointment_exception.deleted', id);
    });
  }

  // ---------- Ajutătoare ----------

  private async requireDepartment(tx: Tx, auth: AuthContext, departmentId: string) {
    const [d] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(
        and(eq(departments.id, departmentId), eq(departments.institutionId, auth.institutionId)),
      );
    if (!d) throw INVALID('Departamentul nu există.', 'invalid_department');
  }

  private async requireDesks(tx: Tx, auth: AuthContext, deskIds: string[]) {
    for (const id of new Set(deskIds)) {
      const [d] = await tx
        .select({ id: appointmentDesks.id })
        .from(appointmentDesks)
        .where(
          and(eq(appointmentDesks.id, id), eq(appointmentDesks.institutionId, auth.institutionId)),
        );
      if (!d) throw INVALID('Ghișeul nu există.', 'invalid_desk');
    }
  }

  private async setDesks(tx: Tx, auth: AuthContext, serviceId: string, deskIds: string[]) {
    await tx
      .delete(appointmentServiceDesks)
      .where(
        and(
          eq(appointmentServiceDesks.institutionId, auth.institutionId),
          eq(appointmentServiceDesks.serviceId, serviceId),
        ),
      );
    const unique = [...new Set(deskIds)];
    if (unique.length) {
      await tx
        .insert(appointmentServiceDesks)
        .values(unique.map((deskId) => ({ institutionId: auth.institutionId, serviceId, deskId })));
    }
  }

  private audit(
    tx: Tx,
    auth: AuthContext,
    req: AuthedRequest,
    action: string,
    entityId: string,
    metadata: Record<string, unknown> = {},
  ) {
    return writeAudit(tx, {
      institutionId: auth.institutionId,
      actorUserId: auth.userId,
      action,
      entityType: 'appointment_config',
      entityId,
      metadata,
      ipAddress: req.ip ?? null,
    });
  }
}
