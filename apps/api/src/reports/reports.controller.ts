import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { alias } from 'drizzle-orm/pg-core';
import { formatRegistration } from '@sesizo/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  gt,
  inArray,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { FileStorage } from '../storage/storage.js';
import { DB, STORAGE } from '../tokens.js';
import { CitizenUpdatesService } from './citizen-updates.service.js';
import { isPendingConfirmation, notPendingConfirmation } from './unconfirmed.js';
import { findPossibleDuplicates, MergeBody, mergeReports, type MergeInput } from './merge.js';
import { applyReportAction, ReportActionBody, type ReportAction } from './report-actions.js';
import { canBePublic, setVisibility, VisibilityBody } from './visibility.js';
import { legalDeadline } from '../public/tracking.js';

const {
  reports,
  categories,
  attachments,
  departments,
  users,
  reportStatusHistory,
  reportSupporters,
} = schema;

// Funcționarul care a introdus sesizarea (alt rol decât responsabilul, același tabel).
const creator = alias(users, 'creator');

// Statusuri după care termenul nu mai contează.
const CLOSED_STATUSES = ['resolved', 'rejected', 'redirected', 'closed'] as const;
// „În lucru” în sensul panoului: preluate, dar nerezolvate.
const IN_PROGRESS_STATUSES = ['validated', 'assigned', 'in_progress'] as const;

const ListQuery = z.object({
  filter: z.enum(['all', 'new', 'overdue', 'mine']).default('all'),
  // „1” = ascunde sesizările cu emailul încă neconfirmat.
  confirmed: z.enum(['1']).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const MapQuery = ListQuery.pick({ filter: true, confirmed: true, q: true }).extend({
  // „1” = și sesizările rezolvate în ultimele 30 de zile (altfel doar cele deschise).
  resolved: z.enum(['1']).optional(),
});
/** Cele mai multe puncte pe hartă (peste, harta arată cele mai noi și spune că sunt mai multe). */
const MAP_LIMIT = 2000;

const Id = z.uuid();

function isOverdue(status: string, dueAt: Date, emailConfirmedAt: Date | null) {
  // Neconfirmată: încă neînregistrată, termenul nu curge.
  if (isPendingConfirmation(status, emailConfirmedAt)) return false;
  return !(CLOSED_STATUSES as readonly string[]).includes(status) && dueAt.getTime() < Date.now();
}

/** Text de căutat în siguranță: % și _ nu mai au sens special în LIKE. */
function likePattern(q: string) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Sesizările pentru personal (operator și admin). Executantul își va vedea lucrările la Pasul 3. */
@Roles('operator', 'admin')
@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
    private readonly citizenUpdates: CitizenUpdatesService,
  ) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: ListQuery }) q: z.infer<typeof ListQuery>,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const conditions = this.listConditions(auth, q);

      const photoCount = tx
        .select({ reportId: attachments.reportId, n: count().as('n') })
        .from(attachments)
        .groupBy(attachments.reportId)
        .as('photo_count');
      const supporterCount = tx
        .select({ reportId: reportSupporters.reportId, n: count().as('sn') })
        .from(reportSupporters)
        .groupBy(reportSupporters.reportId)
        .as('supporter_count');

      const rows = await tx
        .select({
          id: reports.id,
          code: reports.code,
          status: reports.status,
          categoryId: categories.id,
          categoryName: categories.name,
          title: reports.title,
          description: reports.description,
          address: reports.addressText,
          location: reports.location,
          createdAt: reports.createdAt,
          dueAt: reports.dueAt,
          assigneeId: reports.assigneeId,
          emailConfirmedAt: reports.emailConfirmedAt,
          channel: reports.channel,
          photoCount: photoCount.n,
          supporters: supporterCount.n,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .leftJoin(photoCount, eq(photoCount.reportId, reports.id))
        .leftJoin(supporterCount, eq(supporterCount.reportId, reports.id))
        .where(and(...conditions))
        .orderBy(desc(reports.createdAt))
        .limit(q.limit)
        .offset(q.offset);

      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        category: { id: r.categoryId, name: r.categoryName },
        title: r.title,
        description: r.description,
        address: r.address,
        location: { lat: r.location.y, lng: r.location.x },
        createdAt: r.createdAt,
        dueAt: r.dueAt,
        isOverdue: isOverdue(r.status, r.dueAt, r.emailConfirmedAt),
        unconfirmed: isPendingConfirmation(r.status, r.emailConfirmedAt),
        isMine: r.assigneeId === auth.userId,
        channel: r.channel,
        photoCount: Number(r.photoCount ?? 0),
        supporters: Number(r.supporters ?? 0),
      }));
    });
  }

  /**
   * Harta din panou: aceleași filtre ca lista, doar ce trebuie pentru puncte. Implicit doar
   * sesizările deschise; cu „resolved=1”, și cele rezolvate în ultimele 30 de zile. Declarată
   * înainte de „:id”, ca „map” să nu fie luat drept ID.
   */
  @Get('map')
  map(@CurrentAuth() auth: AuthContext, @Query({ schema: MapQuery }) q: z.infer<typeof MapQuery>) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const conditions = this.listConditions(auth, q);
      const open = notInArray(reports.status, [...CLOSED_STATUSES]);
      conditions.push(
        q.resolved
          ? or(
              open,
              and(
                eq(reports.status, 'resolved'),
                gt(reports.updatedAt, sql`now() - interval '30 days'`),
              ),
            )!
          : open,
      );
      const rows = await tx
        .select({
          id: reports.id,
          code: reports.code,
          status: reports.status,
          categoryName: categories.name,
          title: reports.title,
          address: reports.addressText,
          location: reports.location,
          dueAt: reports.dueAt,
          emailConfirmedAt: reports.emailConfirmedAt,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .where(and(...conditions))
        .orderBy(desc(reports.createdAt))
        .limit(MAP_LIMIT + 1);
      return {
        truncated: rows.length > MAP_LIMIT,
        points: rows.slice(0, MAP_LIMIT).map((r) => ({
          id: r.id,
          code: r.code,
          status: r.status,
          category: r.categoryName,
          title: r.title,
          address: r.address,
          location: { lat: r.location.y, lng: r.location.x },
          dueAt: r.dueAt,
          isOverdue: isOverdue(r.status, r.dueAt, r.emailConfirmedAt),
        })),
      };
    });
  }

  /** Cifrele din capul panoului. Declarată înainte de „:id”, ca „stats” să nu fie luat drept ID. */
  @Get('stats')
  stats(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      // „Azi” = ziua calendaristică din România.
      const startOfToday = sql`(date_trunc('day', now() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest')`;
      const [row] = await tx
        .select({
          newToday: sql<number>`count(*) filter (where ${reports.createdAt} >= ${startOfToday})::int`,
          toValidate: sql<number>`count(*) filter (where ${reports.status} = 'new')::int`,
          inProgress: sql<number>`count(*) filter (where ${inArray(reports.status, [...IN_PROGRESS_STATUSES])})::int`,
          overdue: sql<number>`count(*) filter (where ${notInArray(reports.status, [...CLOSED_STATUSES])} and ${notPendingConfirmation} and ${reports.dueAt} < now())::int`,
        })
        .from(reports)
        .where(eq(reports.institutionId, auth.institutionId));

      // Timpul mediu de rezolvare (zile), pentru sesizările rezolvate în ultimele 90 de zile:
      // de la primire până la PRIMA marcare ca rezolvată.
      const [avg] = await tx.execute<{ days: number | null }>(sql`
        SELECT round(avg(extract(epoch FROM (h.resolved_at - r.created_at)) / 86400)::numeric, 1)::float AS days
        FROM ${reports} r
        JOIN (
          SELECT report_id, min(created_at) AS resolved_at
          FROM ${reportStatusHistory}
          WHERE to_status = 'resolved' AND institution_id = ${auth.institutionId}
          GROUP BY report_id
        ) h ON h.report_id = r.id
        WHERE r.institution_id = ${auth.institutionId}
          AND h.resolved_at > now() - interval '90 days'
      `);
      // Ultimele 7 zile (ziua României), pentru mini-graficele din capul panoului: câte au venit și
      // câte s-au rezolvat (prima marcare ca rezolvată) în fiecare zi; ultima valoare = azi.
      const days = await tx.execute<{ day: string; received: number; resolved: number }>(sql`
        WITH d AS (
          SELECT generate_series(
            date_trunc('day', now() AT TIME ZONE 'Europe/Bucharest') - interval '6 days',
            date_trunc('day', now() AT TIME ZONE 'Europe/Bucharest'),
            interval '1 day'
          ) AS day
        )
        SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
          (SELECT count(*)::int FROM ${reports} r
            WHERE r.institution_id = ${auth.institutionId}
              AND (r.created_at AT TIME ZONE 'Europe/Bucharest') >= d.day
              AND (r.created_at AT TIME ZONE 'Europe/Bucharest') < d.day + interval '1 day') AS received,
          (SELECT count(DISTINCT h.report_id)::int FROM ${reportStatusHistory} h
            WHERE h.institution_id = ${auth.institutionId} AND h.to_status = 'resolved'
              AND (h.created_at AT TIME ZONE 'Europe/Bucharest') >= d.day
              AND (h.created_at AT TIME ZONE 'Europe/Bucharest') < d.day + interval '1 day') AS resolved
        FROM d ORDER BY d.day
      `);
      return {
        ...row!,
        avgResolutionDays: avg?.days ?? null,
        last7: {
          received: days.map((d) => d.received),
          resolved: days.map((d) => d.resolved),
        },
      };
    });
  }

  @Get(':id')
  detail(@CurrentAuth() auth: AuthContext, @Param('id', { schema: Id }) id: string) {
    return withTenant(this.db, auth.institutionId, (tx) => this.loadDetail(tx, auth, id));
  }

  /** Acțiunile operatorului: validare, alocare, rezolvare, respingere etc. Întoarce sesizarea actualizată. */
  @Post(':id/actions')
  @HttpCode(200)
  async act(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: ReportActionBody }) body: ReportAction,
    @Req() req: AuthedRequest,
  ) {
    const { detail, from } = await withTenant(this.db, auth.institutionId, async (tx) => {
      const { from } = await applyReportAction(tx, auth, id, body, req.ip ?? null);
      return { detail: await this.loadDetail(tx, auth, id), from };
    });
    // După salvare: anunțăm cetățeanul (o problemă la email nu anulează acțiunea).
    await this.citizenUpdates.afterAction(auth.institutionId, id, body.type, from);
    return detail;
  }

  /**
   * „Îmbină sesizările”: sesizarea din adresă (duplicatul) se închide și trimite la `intoId`.
   * Întoarce sesizarea principală (operatorul continuă lucrul pe ea).
   */
  @Post(':id/merge')
  @HttpCode(200)
  async merge(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: MergeBody }) body: MergeInput,
    @Req() req: AuthedRequest,
  ) {
    const detail = await withTenant(this.db, auth.institutionId, async (tx) => {
      await mergeReports(tx, auth, id, body, req.ip ?? null);
      return this.loadDetail(tx, auth, body.intoId);
    });
    await this.citizenUpdates.afterMerge(auth.institutionId, id, body.intoId);
    return detail;
  }

  /** Ascunde sau arată sesizarea pe harta publică. Întoarce sesizarea actualizată. */
  @Post(':id/visibility')
  @HttpCode(200)
  visibility(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: VisibilityBody }) body: z.infer<typeof VisibilityBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await setVisibility(tx, auth, id, body.isPublic, req.ip ?? null);
      return this.loadDetail(tx, auth, id);
    });
  }

  private async loadDetail(tx: Tx, auth: AuthContext, id: string) {
    const [r] = await tx
      .select({
        id: reports.id,
        code: reports.code,
        status: reports.status,
        categoryId: categories.id,
        categoryName: categories.name,
        suggestedDepartmentId: categories.defaultDepartmentId,
        title: reports.title,
        description: reports.description,
        address: reports.addressText,
        location: reports.location,
        reporterEmail: reports.reporterEmail,
        reporterName: reports.reporterName,
        reporterPhone: reports.reporterPhone,
        channel: reports.channel,
        createdByName: creator.name,
        emailConfirmedAt: reports.emailConfirmedAt,
        departmentId: reports.departmentId,
        departmentName: departments.name,
        assigneeId: reports.assigneeId,
        assigneeName: users.name,
        redirectedTo: reports.redirectedTo,
        duplicateOf: reports.duplicateOf,
        isPublic: reports.isPublic,
        registrationNumber: reports.registrationNumber,
        registrationDate: reports.registrationDate,
        citizenFeedback: reports.citizenFeedback,
        createdAt: reports.createdAt,
        dueAt: reports.dueAt,
      })
      .from(reports)
      .innerJoin(categories, eq(categories.id, reports.categoryId))
      .leftJoin(departments, eq(departments.id, reports.departmentId))
      .leftJoin(users, eq(users.id, reports.assigneeId))
      .leftJoin(creator, eq(creator.id, reports.createdByUserId))
      .where(and(eq(reports.id, id), eq(reports.institutionId, auth.institutionId)));
    if (!r) throw new NotFoundException({ code: 'not_found', message: 'Sesizarea nu există.' });

    const files = await tx
      .select({
        id: attachments.id,
        kind: attachments.kind,
        width: attachments.width,
        height: attachments.height,
      })
      .from(attachments)
      .where(and(eq(attachments.reportId, id), eq(attachments.institutionId, auth.institutionId)))
      .orderBy(asc(attachments.createdAt));

    const history = await tx
      .select({
        fromStatus: reportStatusHistory.fromStatus,
        toStatus: reportStatusHistory.toStatus,
        actorName: users.name,
        note: reportStatusHistory.note,
        publicNote: reportStatusHistory.publicNote,
        createdAt: reportStatusHistory.createdAt,
      })
      .from(reportStatusHistory)
      .leftJoin(users, eq(users.id, reportStatusHistory.actorUserId))
      .where(
        and(
          eq(reportStatusHistory.reportId, id),
          eq(reportStatusHistory.institutionId, auth.institutionId),
        ),
      )
      .orderBy(asc(reportStatusHistory.createdAt), asc(reportStatusHistory.id));

    // Doar numărul susținătorilor: emailurile lor nu sunt necesare personalului.
    const [support] = await tx
      .select({ n: count() })
      .from(reportSupporters)
      .where(
        and(
          eq(reportSupporters.reportId, id),
          eq(reportSupporters.institutionId, auth.institutionId),
        ),
      );

    const notes = await tx
      .select({
        text: schema.reportNotes.text,
        author: users.name,
        createdAt: schema.reportNotes.createdAt,
      })
      .from(schema.reportNotes)
      .leftJoin(users, eq(users.id, schema.reportNotes.authorUserId))
      .where(
        and(
          eq(schema.reportNotes.reportId, id),
          eq(schema.reportNotes.institutionId, auth.institutionId),
        ),
      )
      .orderBy(desc(schema.reportNotes.createdAt));

    const possibleDuplicates = await findPossibleDuplicates(tx, auth.institutionId, id);
    const [mergedInto] = r.duplicateOf
      ? await tx
          .select({ id: reports.id, code: reports.code })
          .from(reports)
          .where(and(eq(reports.id, r.duplicateOf), eq(reports.institutionId, auth.institutionId)))
      : [];

    return {
      id: r.id,
      code: r.code,
      status: r.status,
      category: { id: r.categoryId, name: r.categoryName },
      possibleDuplicates,
      mergedInto: mergedInto ?? null,
      registration:
        r.registrationNumber && r.registrationDate
          ? formatRegistration(r.registrationNumber, r.registrationDate)
          : null,
      // Harta publică: e afișată acum? Poate fi afișată (a fost validată)?
      isPublic: r.isPublic,
      canBePublic: await canBePublic(tx, auth.institutionId, id),
      suggestedDepartmentId: r.suggestedDepartmentId,
      title: r.title,
      description: r.description,
      address: r.address,
      location: { lat: r.location.y, lng: r.location.x },
      // Date personale: vizibile doar personalului instituției, niciodată public.
      reporterEmail: r.reporterEmail,
      reporterName: r.reporterName,
      reporterPhone: r.reporterPhone,
      // Primită de funcționar: pe ce cale și cine a introdus-o.
      channel: r.channel,
      createdBy: r.createdByName ? { name: r.createdByName } : null,
      department: r.departmentId ? { id: r.departmentId, name: r.departmentName } : null,
      assignee: r.assigneeId ? { id: r.assigneeId, name: r.assigneeName } : null,
      redirectedTo: r.redirectedTo,
      createdAt: r.createdAt,
      dueAt: r.dueAt,
      // Termenul legal (OG 27/2002, 30 de zile), calculat ca pe pagina de urmărire a cetățeanului;
      // nul cât sesizarea așteaptă confirmarea emailului.
      legalDueAt: isPendingConfirmation(r.status, r.emailConfirmedAt)
        ? null
        : legalDeadline(r.emailConfirmedAt ?? r.createdAt),
      isOverdue: isOverdue(r.status, r.dueAt, r.emailConfirmedAt),
      unconfirmed: isPendingConfirmation(r.status, r.emailConfirmedAt),
      citizenFeedback: r.citizenFeedback,
      supporters: support?.n ?? 0,
      attachments: files,
      history,
      notes,
    };
  }

  @Get(':id/attachments/:attachmentId')
  async file(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Param('attachmentId', { schema: Id }) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const [a] = await withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({ storageKey: attachments.storageKey, contentType: attachments.contentType })
        .from(attachments)
        .where(
          and(
            eq(attachments.id, attachmentId),
            eq(attachments.reportId, id),
            eq(attachments.institutionId, auth.institutionId),
          ),
        ),
    );
    if (!a) throw new NotFoundException({ code: 'not_found', message: 'Fișierul nu există.' });

    const data = await this.storage.get(a.storageKey);
    // Pozele pot conține date personale: nu se păstrează în cache-uri intermediare.
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(data, { type: a.contentType, disposition: 'inline' });
  }

  /** Filtrele comune listei și hărții (instituția, filtrul rapid, neconfirmatele, căutarea). */
  private listConditions(
    auth: AuthContext,
    q: { filter: string; confirmed?: string | undefined; q?: string | undefined },
  ): SQL[] {
    const conditions: SQL[] = [eq(reports.institutionId, auth.institutionId)];
    if (q.filter === 'new') conditions.push(eq(reports.status, 'new'));
    if (q.filter === 'mine') conditions.push(eq(reports.assigneeId, auth.userId));
    if (q.confirmed) conditions.push(notPendingConfirmation);
    if (q.filter === 'overdue') {
      conditions.push(
        notInArray(reports.status, [...CLOSED_STATUSES]),
        notPendingConfirmation,
        lt(reports.dueAt, sql`now()`),
      );
    }
    if (q.q) {
      const pattern = likePattern(q.q);
      conditions.push(
        or(
          ilike(reports.code, pattern),
          ilike(reports.title, pattern),
          ilike(reports.addressText, pattern),
          ilike(reports.description, pattern),
        )!,
      );
    }
    return conditions;
  }
}
